"""Job kiểm tra một mẫu vừa nộp: tìm serotype, gióng, quyết định nhận hay không, rồi gắn tạm lên cây.

Người nộp không phải khai serotype: mẫu được gióng thử theo reference của từng lineage, và chỉ lineage đủ gần
mới cho kết quả gióng hợp lệ (genome của serotype khác lệch khoảng 31%, ngưỡng là 25%). Mẫu được nhận khi là một
genome hoặc đủ phủ một gen mà workflow dựng cây (dengue: E), theo ngưỡng của workflow (`app/submissions/kinds.py`).
"""

from collections import defaultdict
from typing import Any

from sqlalchemy import false, or_, select

from app.jobs import queue
from app.jobs.steps import JobContext
from app.models import Job, JobStatus, Sample, SampleAlignment, SampleSequence, SampleStatus, Submission
from app.pathogens import Lineage, Pathogen, get_lineage, get_pathogen
from app.pathogens.registry import PATHOGENS
from app.submissions.align import align_sequences, nextclade_version, raw_sequences, read_translations, store_alignments
from app.submissions.genotype import record_genotype
from app.submissions.kinds import (
    coverage_key,
    gene_coverage,
    genome_min_length,
    kind_of,
    single_genes,
    translation_coverage,
)
from app.submissions.placement import PlacementFailed, place_sample

# Mã lý do từ chối, để giao diện dịch. `TOO_FEW_VALID_SITES` (ngưỡng 10.000 nt trước Phase 54) không còn được tạo,
# giao diện vẫn dịch nó cho mẫu đã bị từ chối trước đó.
NOT_THIS_PATHOGEN = "NOT_THIS_PATHOGEN"  # không reference nào đủ gần
NOT_GENOME_OR_E = "NOT_GENOME_OR_E"  # gióng được, nhưng không đủ một genome và không phủ đủ gen nào


def _lineages(pathogen: str) -> list[Lineage]:
    try:
        return list(get_pathogen(pathogen).lineages.values())
    except KeyError:
        raise LookupError(f"No lineages configured for pathogen {pathogen!r}") from None


def _closest(results: list[dict[str, Any]]) -> dict[str, Any]:
    """Kết quả gióng tốt nhất: lineage gióng được và ít thay thế nhất.

    Không lineage nào gióng được thì lấy kết quả ít thay thế nhất, để lý do từ chối nói về reference gần nhất.
    """

    def rank(row: dict[str, Any]) -> tuple[bool, bool, int]:
        substitutions = row["substitutions"]
        return (row["status"] != "aligned", substitutions is None, substitutions or 0)

    return min(results, key=rank)


def _coverages(context: JobContext, pathogen: Pathogen, name: str, internal_id: str) -> dict[str, str]:
    """Độ phủ từng gen của một mẫu từ bản dịch của lần gióng `name`, dạng chuỗi như cột của ingest."""
    return {
        coverage_key(gene): str(translation_coverage(read_translations(context, name, gene).get(internal_id)))
        for gene in single_genes(pathogen)
    }


def _acgt_count(context: JobContext, sample_id: int) -> int:
    return context.session.scalar(select(SampleSequence.acgt_count).where(SampleSequence.sample_id == sample_id)) or 0


def check_sample(context: JobContext, sample: Sample, submission: Submission) -> dict[str, Any]:
    """Gióng mẫu theo từng lineage, ghi kết quả tốt nhất và kết luận: `accepted` hoặc `rejected` kèm lý do."""
    session = context.session
    (raw,) = raw_sequences(session, [sample.id])
    pathogen = get_pathogen(sample.pathogen)
    lineages = _lineages(sample.pathogen)
    version = nextclade_version(context)
    results = [
        align_sequences(context, lineage, [raw], name=f"align-{lineage.key}", tool_version=version, translations=True)[
            0
        ]
        for lineage in lineages
    ]
    best = _closest(results)
    store_alignments(session, [best])

    kind = None
    if best["status"] != "aligned":
        code, message = NOT_THIS_PATHOGEN, best["error"]
    else:
        # Độ phủ chỉ ghi khi mẫu gióng được: nó nói về đúng lineage của mẫu (Phase 54).
        sample.meta = {
            **(sample.meta or {}),
            **_coverages(context, pathogen, f"align-{best['lineage']}", raw.internal_id),
        }
        acgt = _acgt_count(context, sample.id)
        kind = kind_of(pathogen, acgt, sample.meta)
        if kind is None:
            code = NOT_GENOME_OR_E
            covered = ", ".join(
                f"{gene} {gene_coverage(sample.meta, gene) or 0:.0%}" for gene in single_genes(pathogen)
            )
            message = (
                f"The sequence has {acgt} A, C, G or T; a genome needs at least {genome_min_length(pathogen)}, "
                f"or a gene must be covered at least {pathogen.min_gene_coverage or 0:.0%} (covered: {covered})"
            )
        else:
            code = message = None
    sample.status = (SampleStatus.ACCEPTED if code is None else SampleStatus.REJECTED).value
    submission.reject_code, submission.reject_message = code, message
    session.commit()
    result = {"lineage": best["lineage"] if best["status"] == "aligned" else None, "kind": kind, "reject_code": code}
    if code is None and pathogen.genotype is not None:
        # Sau khi kết luận đã commit: genotype không quyết định nhận hay từ chối (Phase 72).
        result["genotype_error"] = record_genotype(context, pathogen, best["lineage"], sample, raw)
    return result


def ingest_sample(context: JobContext) -> dict[str, Any]:
    """Job cho một mẫu vừa nộp (tham số `sample_id`).

    Chạy lại được: mẫu đã có kết luận thì không kiểm tra lần hai, chỉ đặt lại lên cây nếu nó đã được nhận.
    """
    context.check_params("sample_id")
    session = context.session
    sample_id = context.params.get("sample_id")
    found = (
        session.execute(
            select(Sample, Submission).join(Submission, Submission.sample_id == Sample.id).where(Sample.id == sample_id)
        ).one_or_none()
        if isinstance(sample_id, int)
        else None
    )
    if found is None:
        raise LookupError(f"No submitted sample with id {sample_id!r}")
    sample, submission = found

    result: dict[str, Any] = {"sample": sample.internal_id}
    if sample.status == SampleStatus.RECEIVED.value:
        result.update(check_sample(context, sample, submission))
    result["status"] = sample.status
    placed = place_sample(context, sample.id)
    result["placed_on"] = placed.placed
    # Dataset mà build hiện hành đã đủ trần mẫu tạm: mẫu chờ lần dựng kế tiếp ở đó.
    result["full"] = placed.full
    return result


def missing_coverage(pathogen: Pathogen) -> Any:
    """Điều kiện SQL: mẫu nộp đã nhận (hay bị ẩn) của `pathogen`, gióng được, mà thiếu độ phủ của một gen."""
    keys = [coverage_key(gene) for gene in single_genes(pathogen)]
    return (
        Sample.source == "submission",
        Sample.pathogen == pathogen.id,
        Sample.status.in_([SampleStatus.ACCEPTED.value, SampleStatus.HIDDEN.value]),
        SampleAlignment.status == "aligned",
        or_(*[~Sample.meta.has_key(key) for key in keys]) if keys else false(),
    )


def gene_coverage_backfill(context: JobContext) -> dict[str, Any]:
    """Job `gene_coverage`: tính độ phủ gen cho mẫu nộp đã nhận trước Phase 54, rồi gắn tạm mẫu đang nhận.

    Mẫu được gióng lại theo lineage đã lưu, chỉ để đọc bản dịch; kết quả gióng đã lưu giữ nguyên. Mẫu mà lần gióng lại
    hỏng thì không được ghi độ phủ (còn chờ lần chạy sau). Một mẫu gắn hỏng không chặn các mẫu sau nó, kể cả nhóm
    lineage sau; `PlacementFailed` được ném khi đã thử hết, như `place_pending`. Chạy lại không làm gì thêm: mẫu đã có
    độ phủ không còn khớp điều kiện.
    """
    context.check_params()
    session = context.session
    by_lineage: dict[tuple[str, str], list[int]] = defaultdict(list)
    for pathogen in (one for one in PATHOGENS.values() if one.lineages):
        for sample_id, lineage in session.execute(
            select(Sample.id, SampleAlignment.lineage)
            .join(SampleAlignment, SampleAlignment.sample_id == Sample.id)
            .where(*missing_coverage(pathogen))
            .order_by(Sample.id)
        ):
            by_lineage[(pathogen.id, lineage)].append(sample_id)

    filled: list[int] = []
    for (pathogen_id, key), sample_ids in sorted(by_lineage.items()):
        pathogen = get_pathogen(pathogen_id)
        name = f"coverage-{pathogen_id}-{key}"
        raws = raw_sequences(session, sample_ids)
        rows = align_sequences(context, get_lineage(pathogen_id, key), raws, name=name, translations=True)
        aligned = {row["sample_id"] for row in rows if row["status"] == "aligned"}
        for raw in raws:
            if raw.id not in aligned:
                continue
            sample = session.get(Sample, raw.id)
            if sample is None:  # bị xoá trong lúc gióng lại (Phase 59): lần xoá không chờ job này
                continue
            sample.meta = {**(sample.meta or {}), **_coverages(context, pathogen, name, raw.internal_id)}
            filled.append(raw.id)
        session.commit()

    placed = 0
    failures: list[str] = []
    for sample_id in filled:
        try:
            placed += len(place_sample(context, sample_id).placed)
        except Exception as error:
            session.rollback()
            if session.scalar(select(Sample.id).where(Sample.id == sample_id)) is None:
                continue  # bị xoá trước lần gắn tạm (Phase 59): không phải lỗi của job
            failures.append(f"sample {sample_id}: {type(error).__name__}: {str(error)[:200]}")
    if failures:
        raise PlacementFailed(len(filled), failures)
    return {"filled": len(filled), "placed": placed}


GENE_COVERAGE_JOB = "gene_coverage"


def queue_gene_coverage(session: Any) -> bool:
    """Xếp job `gene_coverage` khi có mẫu nộp thiếu độ phủ gen và chưa có job đó đang chờ hay chạy (`init-db` gọi)."""
    waiting = session.scalar(
        select(Job.id).where(
            Job.kind == GENE_COVERAGE_JOB, Job.status.in_([JobStatus.QUEUED.value, JobStatus.RUNNING.value])
        )
    )
    if waiting is not None:
        return False
    for pathogen in (one for one in PATHOGENS.values() if one.lineages):
        needed = session.scalar(
            select(Sample.id)
            .join(SampleAlignment, SampleAlignment.sample_id == Sample.id)
            .where(*missing_coverage(pathogen))
            .limit(1)
        )
        if needed is not None:
            # Ưu tiên như việc người dùng chờ: một lần dựng cây gen E chạy trước nó sẽ thiếu các mẫu chưa có độ phủ.
            queue.enqueue(session, GENE_COVERAGE_JOB, priority=queue.INTERACTIVE)
            return True
    return False
