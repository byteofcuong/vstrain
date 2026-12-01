"""Genotype của mẫu nộp (Phase 72): Nextclade với dataset genotype mà ingest của Nextstrain dùng cho bản ghi GenBank.

Cây gen E tô clade theo cột metadata `major_lineage` (workflow dengue, `prepare_auspice_config`); bản ghi GenBank có
cột đó từ ingest, mẫu nộp thì chưa. Ở đây mẫu nộp được gán các cột đó theo đúng cách của ingest (`[alignment.genotype]`
của `pathogen.toml`), rồi `app/build/metadata.py` ghi chúng vào file metadata của workflow.

Genotype không quyết định nhận hay từ chối mẫu: lần gán hỏng (Nextclade lỗi, dataset bị sửa) thì mẫu vẫn được nhận và
chưa có genotype, job `genotype` tính bù sau. Nextclade chạy được mà không gán được clade thì các ô là chuỗi rỗng: mẫu
đã được xét, không chạy lại.
"""

import csv
from collections import defaultdict
from collections.abc import Sequence
from typing import Any

from sqlalchemy import cast, func, literal, select, update
from sqlalchemy.dialects.postgresql import JSONB

from app.config import settings
from app.jobs import queue
from app.jobs.steps import JobContext
from app.jobs.tools import ToolFailed, ToolTimeout
from app.models import Job, JobStatus, Sample, SampleAlignment, SampleStatus
from app.pathogens import Pathogen, get_pathogen
from app.pathogens.registry import PATHOGENS
from app.pathogens.vendor import verify_vendored
from app.submissions.align import RawSequence, is_nucleotide_text, raw_sequences

_TIMEOUT_SECONDS = 1800
GENOTYPE_JOB = "genotype"


class GenotypeDatasetChanged(RuntimeError):
    """Dataset genotype đã chép không còn khớp `SHA256SUMS` của nó."""


class GenotypeOutputUnreadable(RuntimeError):
    """Nextclade chạy xong mà bảng kết quả thiếu cột cần đọc: không được coi là "không có clade"."""


def genotype_columns(pathogen: Pathogen) -> tuple[str, ...]:
    return tuple(name for name, _ in pathogen.genotype.columns) if pathogen.genotype else ()


def assign_genotypes(
    context: JobContext, pathogen: Pathogen, lineage: str, samples: Sequence[RawSequence], *, name: str
) -> dict[int, dict[str, str]]:
    """Các cột genotype của từng mẫu (theo id) mà Nextclade xét được; mẫu không có trong kết quả thì chưa xét được.

    Kiểm dataset với `SHA256SUMS` ngay trước khi chạy. Lỗi của Nextclade được ném lên cho bên gọi.
    """
    genotype = pathogen.genotype
    if genotype is None:
        return {}
    problems = verify_vendored(genotype.root)
    if problems:
        raise GenotypeDatasetChanged(f"The genotype datasets differ from their checksums: {'; '.join(problems[:10])}")
    usable = [sample for sample in samples if is_nucleotide_text(sample.sequence)]
    if not usable:
        return {}
    folder = context.work_dir / name
    folder.mkdir(parents=True, exist_ok=True)
    # Công cụ chỉ thấy mã nội bộ, như lần gióng.
    with (folder / "input.fasta").open("w", encoding="ascii", newline="\n") as handle:
        for sample in usable:
            handle.write(f">{sample.internal_id}\n{sample.sequence}\n")
    context.run_tool(
        name,
        [
            "nextclade",
            "run",
            f"--input-dataset={genotype.dataset(lineage)}",
            f"--output-tsv={folder / 'nextclade.tsv'}",
            f"--jobs={settings.tool_threads}",
            folder / "input.fasta",
        ],
        timeout=_TIMEOUT_SECONDS,
    )
    by_name = {sample.internal_id: sample.id for sample in usable}
    values: dict[int, dict[str, str]] = {}
    with (folder / "nextclade.tsv").open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle, delimiter="\t")
        missing = [column for column in ("seqName", "clade") if column not in (reader.fieldnames or ())]
        if missing:
            raise GenotypeOutputUnreadable(f"nextclade.tsv has no column {', '.join(missing)}")
        for row in reader:
            sample_id = by_name.get(row.get("seqName") or "")
            if sample_id is not None:
                values[sample_id] = genotype.values(row.get("clade") or "")
    return values


def record_genotype(
    context: JobContext, pathogen: Pathogen, lineage: str, sample: Sample, raw: RawSequence
) -> str | None:
    """Gán genotype cho một mẫu vừa được nhận và commit; trả về lý do khi không gán được (mẫu vẫn được nhận)."""
    try:
        values = assign_genotypes(context, pathogen, lineage, [raw], name=f"genotype-{lineage}")
    except (ToolFailed, ToolTimeout, GenotypeDatasetChanged, GenotypeOutputUnreadable) as error:
        context.session.rollback()
        return f"{type(error).__name__}: {str(error).splitlines()[0][:200]}"
    if sample.id not in values:
        return "Nextclade returned no genotype row for this sequence"
    sample.meta = {**(sample.meta or {}), **values[sample.id]}
    context.session.commit()
    return None


def missing_genotype(pathogen: Pathogen) -> Any:
    """Điều kiện SQL: mẫu nộp đã nhận (hay bị ẩn) của `pathogen`, gióng được, mà chưa được xét genotype."""
    columns = genotype_columns(pathogen)
    return (
        Sample.source == "submission",
        Sample.pathogen == pathogen.id,
        Sample.status.in_([SampleStatus.ACCEPTED.value, SampleStatus.HIDDEN.value]),
        SampleAlignment.status == "aligned",
        ~Sample.meta.has_key(columns[0]),
    )


def _with_genotype() -> list[Pathogen]:
    return [one for one in PATHOGENS.values() if one.lineages and one.genotype]


def genotype_backfill(context: JobContext) -> dict[str, Any]:
    """Job `genotype`: gán genotype cho mẫu nộp đã nhận mà chưa có (nhận trước Phase 72, hay lần gán trước hỏng).

    Theo lineage đã lưu lúc gióng. Chạy lại không ghi đè: mẫu đã được xét không còn khớp điều kiện. Mẫu bị xoá trong lúc
    chạy thì bỏ qua (Phase 59: lần xoá không chờ job này). Gắn tạm không đổi: cột genotype đọc lúc lấy thuộc tính.
    """
    context.check_params()
    session = context.session
    by_lineage: dict[tuple[str, str], list[int]] = defaultdict(list)
    for pathogen in _with_genotype():
        for sample_id, lineage in session.execute(
            select(Sample.id, SampleAlignment.lineage)
            .join(SampleAlignment, SampleAlignment.sample_id == Sample.id)
            .where(*missing_genotype(pathogen))
            .order_by(Sample.id)
        ):
            by_lineage[(pathogen.id, lineage)].append(sample_id)

    filled = 0
    for (pathogen_id, key), sample_ids in sorted(by_lineage.items()):
        pathogen = get_pathogen(pathogen_id)
        values = assign_genotypes(
            context, pathogen, key, raw_sequences(session, sample_ids), name=f"genotype-{pathogen_id}-{key}"
        )
        columns = genotype_columns(pathogen)
        for sample_id, row in values.items():
            # Gộp ở tầng SQL: giữ khoá mà lần ghi khác vừa thêm (độ phủ gen...). Mẫu bị xoá trong lúc chạy, hay đã được
            # lần nhận mẫu chạy song song xét, thì không có dòng nào khớp.
            merged = func.coalesce(Sample.meta, literal({}, JSONB)).op("||")(cast(row, JSONB))
            filled += session.execute(
                update(Sample)
                .where(Sample.id == sample_id, ~Sample.meta.has_key(columns[0]))
                .values(meta=merged)
                .execution_options(synchronize_session=False)
            ).rowcount
        session.commit()
    return {"filled": filled}


def queue_genotype(session: Any) -> bool:
    """Xếp job `genotype` khi có mẫu nộp chưa được xét genotype và chưa có job đó đang chờ hay chạy (`init-db` gọi)."""
    running = [JobStatus.QUEUED.value, JobStatus.RUNNING.value]
    waiting = session.scalar(select(Job.id).where(Job.kind == GENOTYPE_JOB, Job.status.in_(running)))
    if waiting is not None:
        return False
    for pathogen in _with_genotype():
        needed = session.scalar(
            select(Sample.id)
            .join(SampleAlignment, SampleAlignment.sample_id == Sample.id)
            .where(*missing_genotype(pathogen))
            .limit(1)
        )
        if needed is not None:
            # Như job độ phủ gen: một lần dựng cây gen E chạy trước nó sẽ thiếu genotype của các mẫu đó.
            queue.enqueue(session, GENOTYPE_JOB, priority=queue.INTERACTIVE)
            return True
    return False
