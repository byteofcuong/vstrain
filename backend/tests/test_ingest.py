import csv
import datetime as dt
import json
import random
import threading
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path

import pytest
from sqlalchemy import delete, func, select

from app.accounts import passwords
from app.accounts import service as accounts
from app.build.selection import select_samples
from app.config import settings
from app.geo.seed import seed_geo
from app.jobs import queue
from app.jobs.steps import JobContext
from app.models import (
    Build,
    BuildSample,
    DatasetDef,
    Job,
    JobStep,
    Sample,
    SampleAlignment,
    SamplePlacement,
    Submission,
)
from app.pathogens import get_lineage
from app.samples.importer import import_genbank, read_fasta
from app.scheduling.handlers import HANDLERS
from app.scheduling.schedule import enqueue_due_builds
from app.scheduling.worker import Worker
from app.submissions import service
from app.submissions.align import raw_sequences
from app.submissions.ingest import GENE_COVERAGE_JOB, ingest_sample, queue_gene_coverage
from app.submissions.placement import node_names, place_on_build, place_pending
from tests.support import add_sample, with_root_gap

FIXTURES = Path(__file__).parent / "fixtures"
TODAY = dt.date(2026, 10, 13)
HOSTILE_NAME = "Hà_Nội/01/2024; touch pwned"
# Một genome DENV1 gần trọn vẹn của Việt Nam (lấy mẫu ngày 2012-12-19) và genome DENV2 duy nhất của bộ thử.
VIETNAM_DENV1 = "PP269639"
DENV2 = "PP564622"
# Chuỗi thật cho Phase 54 (`fixtures/dengue_e_gene.*`, từ GenBank qua ingest của Nextstrain): mỗi serotype một chuỗi
# chỉ có gen E, một chuỗi gen E phủ thiếu, một genome khuyết gen E; cột `E_coverage` là giá trị của ingest.
with (FIXTURES / "dengue_e_gene.tsv").open(encoding="utf-8", newline="") as _handle:
    E_GENE = list(csv.DictReader(_handle, delimiter="\t"))
with (FIXTURES / "dengue_e_gene.fasta").open() as _handle:
    E_GENE_SEQUENCES = dict(read_fasta(_handle))
# `genotype_nextclade` mà ingest của Nextstrain gán cho các bản ghi gen E ở trên (đọc từ dữ liệu đã nạp, 2026-12-12).
E_GENE_GENOTYPES = {"OP090342": "1I_E.1", "PP434971": "2II_F.1.1", "MH594462": "3I_A.1.2", "OP503410": "4I_A.1.1"}


@pytest.fixture
def lab(session, monkeypatch):
    monkeypatch.setattr(passwords, "N", 2**10)
    seed_geo(session)
    return accounts.create_user(session, email="lab@example.org", display_name="Phòng A", password="mật khẩu đủ dài")


def genome(accession: str) -> str:
    with (FIXTURES / "dengue_small.fasta").open() as handle:
        return dict(read_fasta(handle))[accession]


def submit(session, lab, sequence: str, **fields) -> Sample:
    values = {
        "display_name": HOSTILE_NAME,
        "collection_date": "2012-12-19",
        "unit_code": "vn63:ha-noi",
        "host": "Homo sapiens",
    }
    values["publish"] = True  # luồng trọn vẹn tới cây chính thức nói về mẫu đã công bố (Phase 38)
    return service.submit(session, lab, fasta=f">ten trong file\n{sequence}\n", today=TODAY, **(values | fields))


def claimed(session, work_dir: Path) -> JobContext:
    """Lấy job đứng đầu hàng đợi như worker làm, với một thư mục làm việc riêng."""
    work_dir.mkdir(parents=True, exist_ok=True)
    return JobContext(session=session, job=queue.claim(session, "w1"), work_dir=work_dir)


def run_job(session, work_dir: Path, kind: str, params: dict):
    queue.enqueue(session, kind, params, priority=100)
    context = claimed(session, work_dir)
    result = HANDLERS[kind](context)
    # Worker ghi kết cục sau khi handler trả về; lịch build xét cả việc dataset còn job dựng cây chưa xong hay không.
    assert queue.finish(session, context.job, result)
    return result


def check(session, lab, tmp_path, sequence: str, **fields) -> tuple[Sample, dict]:
    sample = submit(session, lab, sequence, **fields)
    context = claimed(session, tmp_path / f"ingest-{sample.id}")
    result = ingest_sample(context)
    # Worker ghi kết cục của job sau khi handler trả về; trạng thái mẫu hiện cho người nộp dựa cả vào đó.
    assert queue.finish(session, context.job, result)
    session.expire_all()
    return sample, result


def test_the_check_of_a_sample_refuses_what_is_not_a_submission(session, lab, tmp_path):
    imported = add_sample(session)
    for params, error in (
        ({"sample_id": 999_999}, LookupError),
        ({"sample_id": imported.id}, LookupError),  # bản ghi GenBank, không phải mẫu nộp
        ({"sample_id": "1; touch pwned"}, LookupError),
        ({"sample_id": 1, "tree_builder_args": "--seed 1; touch pwned"}, ValueError),
    ):
        queue.enqueue(session, "ingest_sample", params)
        with pytest.raises(error):
            ingest_sample(claimed(session, tmp_path))
    assert not list(tmp_path.rglob("*.fasta")) and not list(tmp_path.rglob("pwned"))


@pytest.mark.tools
def test_the_serotype_is_found_without_the_lab_naming_it(session, lab, tmp_path):
    sample, result = check(session, lab, tmp_path, genome(DENV2), collection_date="2023")

    alignment = session.get(SampleAlignment, sample.id)
    assert result == {
        "sample": sample.internal_id,
        "lineage": "denv2",
        "kind": "genome",
        "reject_code": None,
        "genotype_error": None,
        "status": "accepted",
        "placed_on": [],  # chưa có dataset DENV2 nào để đặt lên
        "full": [],
    }
    assert (sample.status, alignment.lineage, alignment.status) == ("accepted", "denv2", "aligned")
    assert float(sample.meta["E_coverage"]) >= 0.9
    # Genotype như ingest của Nextstrain đã gán cho chính bản ghi GenBank này (Phase 72).
    assert (sample.meta["genotype_nextclade"], sample.meta["major_lineage"]) == ("2II_A.2.2", "2II_A")
    # Mỗi reference được thử một lần, mỗi lần là một bước có số đo; genotype chạy một lần, theo lineage đã tìm.
    steps = session.scalars(select(JobStep.name).order_by(JobStep.position)).all()
    assert steps == ["nextclade-version", "align-denv1", "align-denv2", "align-denv3", "align-denv4", "genotype-denv2"]
    assert service.describe(session, [sample.id])[0]["stage"] == "accepted"


@pytest.mark.tools
def test_a_sequence_that_is_not_dengue_is_rejected_with_the_reason(session, lab, tmp_path):
    junk = "".join(random.Random(1).choices("ACGT", k=10_700))

    sample, result = check(session, lab, tmp_path, junk)

    submission = session.get(Submission, sample.id)
    assert (result["status"], result["reject_code"], result["lineage"], result["placed_on"]) == (
        "rejected",
        "NOT_THIS_PATHOGEN",
        None,
        [],
    )
    assert (sample.status, submission.reject_code) == ("rejected", "NOT_THIS_PATHOGEN")
    assert submission.reject_message
    # Mẫu bị từ chối không chạy genotype (Phase 72).
    assert "genotype_error" not in result
    assert not [step for step in session.scalars(select(JobStep.name)) if step.startswith("genotype")]
    assert session.get(SampleAlignment, sample.id).status == "failed"
    described = service.describe(session, [sample.id])[0]
    assert (described["stage"], described["lineage"]) == ("rejected", None)


def masked_outside_e(sequence: str, letters: int) -> str:
    """Genome thật với vùng gen E (khoảng 935..2419; chuỗi nộp lệch reference vài vị trí) và phần đuôi đổi thành N,
    còn đúng `letters` chữ A, C, G, T."""
    masked = list(sequence[:934] + "N" * (2419 - 934) + sequence[2419:])
    known = [index for index, base in enumerate(masked) if base in "ACGT"]
    for index in known[letters:]:
        masked[index] = "N"
    return "".join(masked)


@pytest.mark.tools
@pytest.mark.parametrize(("letters", "code"), [(4999, "NOT_GENOME_OR_E"), (5000, None)])
def test_a_sequence_without_the_e_gene_needs_the_letters_of_a_genome(session, lab, tmp_path, letters, code):
    # Phase 54: ngưỡng genome là `filter.min_length.genome` (5.000) của workflow, đếm A, C, G, T như `augur filter`.
    sequence = masked_outside_e(genome(VIETNAM_DENV1), letters)
    assert sum(sequence.count(base) for base in "ACGT") == letters

    sample, result = check(session, lab, tmp_path, sequence)

    submission = session.get(Submission, sample.id)
    assert (result["status"], result["reject_code"], result["lineage"]) == (
        "accepted" if code is None else "rejected",
        code,
        "denv1",
    )
    assert result["kind"] == (None if code else "genome")
    assert float(sample.meta["E_coverage"]) < 0.1  # gen E gần như toàn N: bản dịch gần như chỉ có X
    if code:
        assert f"{letters} A, C, G or T" in submission.reject_message and "covered: E " in submission.reject_message


@pytest.mark.tools
@pytest.mark.parametrize("row", [row for row in E_GENE if row["role"] == "e"], ids=lambda row: row["serotype_genbank"])
def test_a_sequence_of_only_the_e_gene_is_taken_for_its_serotype_with_the_coverage_of_the_ingest(
    session, lab, tmp_path, row
):
    sample, result = check(session, lab, tmp_path, E_GENE_SEQUENCES[row["accession"]])

    assert (result["status"], result["lineage"], result["kind"], result["reject_code"]) == (
        "accepted",
        row["serotype_genbank"],
        "E",
        None,
    )
    # Cùng số với cột `E_coverage` mà ingest của Nextstrain tính cho đúng bản ghi GenBank ấy.
    assert float(sample.meta["E_coverage"]) == float(row["E_coverage"]) == 1.0
    # Phase 72, G1: chuỗi chỉ có gen E cũng được gán genotype, như ingest gán cho bản ghi ấy.
    assert sample.meta["genotype_nextclade"] == E_GENE_GENOTYPES[row["accession"]]
    assert result["genotype_error"] is None


@pytest.mark.tools
def test_a_changed_genotype_dataset_does_not_stop_the_sample_from_being_accepted(session, lab, tmp_path, monkeypatch):
    # Phase 72, G3: dataset genotype bị sửa thì không chạy Nextclade với nó; mẫu vẫn được nhận và gắn tạm.
    from app.submissions import genotype

    monkeypatch.setattr(genotype, "verify_vendored", lambda root: ["changed: denv2/tree.json"])
    sample, result = check(session, lab, tmp_path, genome(DENV2), collection_date="2023")

    assert (result["status"], result["kind"]) == ("accepted", "genome")
    assert result["genotype_error"].startswith("GenotypeDatasetChanged")
    assert "genotype_nextclade" not in sample.meta


@pytest.mark.tools
def test_a_partial_e_gene_is_refused_and_a_genome_missing_the_e_gene_is_a_genome(session, lab, tmp_path):
    rows = {row["role"]: row for row in E_GENE}
    partial, refused = check(session, lab, tmp_path / "e", E_GENE_SEQUENCES[rows["e_partial"]["accession"]])
    whole, taken = check(session, lab, tmp_path / "g", E_GENE_SEQUENCES[rows["genome_without_e"]["accession"]])

    assert (refused["status"], refused["reject_code"], refused["lineage"]) == ("rejected", "NOT_GENOME_OR_E", "denv1")
    assert float(partial.meta["E_coverage"]) == float(rows["e_partial"]["E_coverage"])
    assert (taken["status"], taken["kind"]) == ("accepted", "genome")
    assert float(whole.meta["E_coverage"]) == float(rows["genome_without_e"]["E_coverage"])


@pytest.mark.tools
def test_a_submitted_genome_becomes_a_provisional_tip_and_then_a_tip_of_the_next_build(
    session, client, lab, tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "tool_threads", 2)
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    import_genbank(session, FIXTURES / "dengue_small.tsv", FIXTURES / "dengue_small.fasta")
    # Genome sẽ được nộp không nằm trong dữ liệu có sẵn, nên cây đầu tiên không có nó.
    sequence = genome(VIETNAM_DENV1)
    session.execute(delete(Sample).where(Sample.accession == VIETNAM_DENV1))
    probe = DatasetDef(
        slug="probe", title="x", pathogen="dengue", serotype="denv1", gene="genome", min_length=5000, max_samples=10_000
    )
    session.add(probe)
    session.flush()
    eligible = len(select_samples(session, probe))
    dataset = DatasetDef(
        slug="dengue-denv1",
        title="DENV1 Việt Nam",
        pathogen="dengue",
        lineage="denv1",
        serotype="denv1",
        gene="genome",
        min_length=5000,
        # Thấp hơn số genome đủ điều kiện một đơn vị: luôn có một bản ghi GenBank đứng ngoài build.
        max_samples=eligible - 1,
        min_context_share=0.0,
    )
    session.add(dataset)
    session.flush()
    run_job(session, tmp_path / "build-1", "build_dataset", {"dataset": "dengue-denv1"})
    first_build = session.scalars(select(Build).where(Build.is_current)).one()
    # Việc gắn lại mẫu đã nộp được xếp ngay sau build; lúc này chưa có mẫu nào.
    assert place_pending(claimed(session, tmp_path / "place-0")) == {
        "dataset": "dengue-denv1",
        "build_id": first_build.id,
        "placed": 0,
        "unplaced": 0,
        "skipped": 0,
        "gone": 0,
    }

    # --- Nộp và kiểm tra ---
    sample = submit(session, lab, sequence)
    ingest_work = tmp_path / "ingest"
    result = ingest_sample(claimed(session, ingest_work))

    session.expire_all()
    assert result == {
        "sample": sample.internal_id,
        "lineage": "denv1",
        "kind": "genome",
        "reject_code": None,
        "genotype_error": None,
        "status": "accepted",
        "placed_on": ["dengue-denv1"],
        "full": [],
    }
    placement = session.scalars(select(SamplePlacement)).one()
    tree_path = tmp_path / "data" / "builds" / "dengue-denv1" / f"b{first_build.id:06d}" / "auspice.json"
    base_names = node_names(json.loads(tree_path.read_text()))
    assert (placement.sample_id, placement.build_id) == (sample.id, first_build.id)
    assert placement.parent_node in base_names
    assert placement.branch_node is None or placement.branch_node in base_names
    assert 0 <= placement.attach_div <= placement.div
    assert placement.private_mutations >= 0 and placement.clade
    assert sample.internal_id not in base_names
    ingest_job = session.get(Submission, sample.id).job_id
    steps = session.scalars(select(JobStep.name).filter_by(job_id=ingest_job).order_by(JobStep.position)).all()
    assert steps[-1] == "place-dengue-denv1"

    # Công cụ chỉ thấy mã nội bộ: tên do người nộp gõ không nằm trong file nào của job, không lệnh nào bị chèn.
    for path in ingest_work.rglob("*"):
        if path.is_file():
            text = path.read_text(errors="replace")
            assert "Hà_Nội" not in text and "pwned" not in text and "ten trong file" not in text, path.name
    assert not list(tmp_path.rglob("pwned"))

    # Người xem thấy tip tạm; người nộp thấy mẫu của mình đã được đặt.
    tips = client.get("/api/datasets/dengue-denv1/placements").json()
    assert tips["buildId"] == first_build.id
    assert [(tip["internalId"], tip["displayName"]) for tip in tips["items"]] == [(sample.internal_id, HOSTILE_NAME)]
    assert service.describe(session, [sample.id])[0]["stage"] == "placed"

    # Job chạy lại (sau một sự cố) không kiểm tra lần hai và không tạo chỗ đặt thứ hai.
    queue.enqueue(session, "ingest_sample", {"sample_id": sample.id}, priority=100)
    again = ingest_sample(claimed(session, tmp_path / "ingest-again"))
    assert again == {"sample": sample.internal_id, "status": "accepted", "placed_on": ["dengue-denv1"], "full": []}
    assert session.scalar(select(func.count()).select_from(SamplePlacement)) == 1

    # Mất chỗ đặt (chẳng hạn build đổi) thì job gắn lại tìm ra đúng mẫu đã nộp, không đụng tới bản ghi GenBank
    # đứng ngoài build. Mẫu đang bị ẩn thì không được gắn.
    session.execute(delete(SamplePlacement))
    sample.status = "hidden"
    session.flush()
    assert run_job(session, tmp_path / "place-hidden", "place_pending", {"dataset": "dengue-denv1"})["placed"] == 0
    sample.status = "accepted"
    session.flush()
    assert run_job(session, tmp_path / "place-1", "place_pending", {"dataset": "dengue-denv1"}) == {
        "dataset": "dengue-denv1",
        "build_id": first_build.id,
        "placed": 1,
        "unplaced": 0,
        "skipped": 0,
        "gone": 0,
    }
    # Mẫu đã có chỗ trên build này thì lần chạy sau không gắn lại.
    assert run_job(session, tmp_path / "place-again", "place_pending", {"dataset": "dengue-denv1"})["placed"] == 0

    # --- Build kế tiếp, do lịch xếp: không ai gõ lệnh nào ---
    dataset.build_interval_hours = 24
    session.flush()
    now = dt.datetime.now(dt.UTC)
    # Lần build đầu vừa chạy xong: chưa tới hạn.
    assert enqueue_due_builds(session, now) == []
    tomorrow = now + dt.timedelta(hours=25)
    stop = threading.Event()
    placed_after_build = []

    def place_then_stop(context: JobContext) -> dict:
        placed_after_build.append(place_pending(context))
        stop.set()
        return placed_after_build[-1]

    @contextmanager
    def same_session():
        yield session

    worker = Worker(
        same_session,
        HANDLERS | {"place_pending": place_then_stop},
        name="w1",
        work_root=tmp_path / "scheduled",
        heartbeat_seconds=None,
        # Lịch được xét trước mỗi job, nên nó cũng được xét lại ngay sau khi build xong.
        schedule=lambda session: enqueue_due_builds(session, tomorrow),
        schedule_seconds=0,
    )
    # Lịch không xếp build thì vòng lặp không bao giờ tự dừng: giới hạn thời gian để test hỏng chứ không treo.
    limit = threading.Timer(600, stop.set)
    limit.daemon = True
    limit.start()
    worker.run_forever(poll_seconds=0.01, stop=stop)
    limit.cancel()

    session.expire_all()
    second_build = session.scalars(select(Build).where(Build.is_current)).one()
    build_jobs = session.scalars(select(Job).where(Job.kind == "build_dataset").order_by(Job.id)).all()
    # Đúng một build do lịch xếp: lần xét ngay sau đó thấy tập mẫu không đổi.
    assert [job.status for job in build_jobs] == ["succeeded", "succeeded"]
    assert (second_build.job_id, second_build.id != first_build.id) == (build_jobs[-1].id, True)
    assert second_build.inputs_hash and second_build.inputs_hash != first_build.inputs_hash
    assert session.get(BuildSample, (second_build.id, sample.id)).role == "home"

    # Trong bản publish, tip mang mã nội bộ còn tên hiển thị là đúng tên người nộp đã gõ.
    published = tmp_path / "data" / "builds" / second_build.path
    tree = json.loads((published / "tree.json").read_text())
    names = json.loads((published / "tips.json").read_text())["displayName"]
    tip_names = [tree["name"][index] for index in tree["tipNode"]]
    assert names[tip_names.index(sample.internal_id)] == HOSTILE_NAME

    # Build xong thì việc gắn lại được xếp hàng và chạy; mẫu đã là tip chính thức nên không còn là tip tạm.
    replaced = session.scalars(select(Job).where(Job.kind == "place_pending").order_by(Job.id.desc())).first()
    assert (replaced.params, replaced.priority, replaced.status) == (
        {"dataset": "dengue-denv1"},
        queue.INTERACTIVE,
        "succeeded",
    )
    assert placed_after_build == [
        {"dataset": "dengue-denv1", "build_id": second_build.id, "placed": 0, "unplaced": 0, "skipped": 0, "gone": 0}
    ]
    # Một tuần sau vẫn không có gì để dựng lại: cây sẽ được dựng từ đúng những mẫu đó.
    assert enqueue_due_builds(session, tomorrow + dt.timedelta(days=7)) == []
    # Job kiểm tra của mẫu có chạy lại cũng không gắn tạm một mẫu đã là tip chính thức.
    queue.enqueue(session, "ingest_sample", {"sample_id": sample.id}, priority=100)
    assert ingest_sample(claimed(session, tmp_path / "ingest-member"))["placed_on"] == []
    assert (
        session.scalar(
            select(func.count()).select_from(SamplePlacement).where(SamplePlacement.build_id == second_build.id)
        )
        == 0
    )
    assert client.get("/api/datasets/dengue-denv1/placements").json() == {
        "buildId": second_build.id,
        "items": [],
        "total": 0,
        "limit": 500,
        "offset": 0,
    }
    described = service.describe(session, [sample.id])[0]
    assert (described["stage"], described["in_datasets"]) == (
        "in_tree",
        [{"dataset": "dengue-denv1", "title": "DENV1 Việt Nam"}],
    )


@pytest.mark.tools
def test_a_sequence_of_only_the_e_gene_becomes_a_provisional_tip_of_the_e_tree_of_its_serotype(
    session, client, lab, tmp_path, monkeypatch
):
    # Phase 54, E7: cây gen E thật dựng bằng workflow; mẫu được gắn bằng reference gen E, theo toạ độ của gen.
    monkeypatch.setattr(settings, "tool_threads", 2)
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    import_genbank(session, FIXTURES / "dengue_small.tsv", FIXTURES / "dengue_small.fasta")
    whole = genome(VIETNAM_DENV1)
    session.execute(delete(Sample).where(Sample.accession == VIETNAM_DENV1))
    e_tree = DatasetDef(
        slug="dengue-denv1-e",
        title="DENV1 gen E",
        pathogen="dengue",
        serotype="denv1",
        gene="E",
        min_length=1000,
        max_samples=10_000,
        min_context_share=0.0,
    )
    session.add(e_tree)
    session.flush()
    run_job(session, tmp_path / "build", "build_dataset", {"dataset": "dengue-denv1-e"})
    build = session.scalars(select(Build).where(Build.is_current)).one()
    # Job gắn lại được xếp ngay sau build (E8: cả cây gen E); lúc này chưa có mẫu nào.
    assert place_pending(claimed(session, tmp_path / "place-0")) == {
        "dataset": "dengue-denv1-e",
        "build_id": build.id,
        "placed": 0,
        "unplaced": 0,
        "skipped": 0,
        "gone": 0,
    }
    tree_path = tmp_path / "data" / "builds" / "dengue-denv1-e" / f"b{build.id:06d}" / "auspice.json"
    tree = json.loads(tree_path.read_text())
    assert len(tree["root_sequence"]["nuc"]) == 1485

    e_row = next(row for row in E_GENE if row["role"] == "e" and row["serotype_genbank"] == "denv1")
    e_only, result = check(session, lab, tmp_path / "e", E_GENE_SEQUENCES[e_row["accession"]])
    assert (result["kind"], result["placed_on"]) == ("E", ["dengue-denv1-e"])
    whole_sample, result = check(session, lab, tmp_path / "g", whole)
    assert (result["kind"], result["placed_on"]) == ("genome", ["dengue-denv1-e"])

    base_names = node_names(tree)
    for sample in (e_only, whole_sample):
        placed = session.scalars(select(SamplePlacement).filter_by(sample_id=sample.id)).one()
        assert placed.build_id == build.id and placed.parent_node in base_names
        # Đột biến riêng tính trên 1.485 nt của gen E: vài chục là nhiều; toạ độ genome sẽ cho hàng nghìn.
        assert 0 <= placed.private_mutations < 60, placed.private_mutations
    tips = client.get("/api/datasets/dengue-denv1-e/placements").json()["items"]
    assert sorted(tip["internalId"] for tip in tips) == sorted([e_only.internal_id, whole_sample.internal_id])
    # Phase 72, G2: tip tạm trên cây gen E mang genotype ở cột clade của cây (`major_lineage`), như tip GenBank.
    genotypes = {tip["internalId"]: tip["attributes"]["major_lineage"] for tip in tips}
    assert genotypes == {e_only.internal_id: "1I_E", whole_sample.internal_id: "1I_E"}

    # Phase 55, C1: gắn với QC của dataset Nextclade; chuỗi thật không lệch khung là "good".
    for sample in (e_only, whole_sample):
        assert session.scalars(select(SamplePlacement).filter_by(sample_id=sample.id)).one().qc_status == "good"
    # Bỏ một nucleotide gần cuối gen E: lệch khung đọc, QC không tốt, tip là "vị trí không chắc". (Bỏ ở giữa gen thì
    # nửa bản dịch hỏng, độ phủ dưới 0,9, và mẫu bị từ chối ngay khi nhận.)
    clean = E_GENE_SEQUENCES[e_row["accession"]]
    shifted, result = check(session, lab, tmp_path / "shift", clean[:1430] + clean[1431:])
    assert (result["kind"], result["placed_on"]) == ("E", ["dengue-denv1-e"]), result
    assert session.scalars(select(SamplePlacement).filter_by(sample_id=shifted.id)).one().qc_status in (
        "mediocre",
        "bad",
    )
    tip = next(
        one
        for one in client.get("/api/datasets/dengue-denv1-e/placements").json()["items"]
        if one["internalId"] == shifted.internal_id
    )
    assert tip["uncertain"] is True
    # C2: QC không đổi chỗ gắn. Gắn lại mẫu gen E không truyền QC: cùng chỗ, chỉ trạng thái QC để trống.
    where = ("parent_node", "branch_node", "attach_div", "div", "private_mutations", "clade")
    row = session.scalars(select(SamplePlacement).filter_by(sample_id=e_only.id)).one()
    with_qc = {name: getattr(row, name) for name in where}
    lineage = get_lineage("dengue", "denv1")
    without_qc = replace(lineage, genes={"E": replace(lineage.genes["E"], qc_json=None)})
    queue.enqueue(session, "measure_place", {}, priority=100)
    context = claimed(session, tmp_path / "no-qc")
    place_on_build(context, without_qc, e_tree, build, raw_sequences(session, [e_only.id])[0], name="no-qc")
    session.expire_all()
    row = session.scalars(select(SamplePlacement).filter_by(sample_id=e_only.id)).one()
    assert {name: getattr(row, name) for name in where} == with_qc
    assert row.qc_status is None
    assert queue.finish(session, context.job, {})

    # R3, G4: workflow có thể suy ra gốc có `-`, mà Nextclade bỏ dấu `-` của reference (cây gen E: annotation vượt biên,
    # Nextclade sập). Trên cây có gốc như vậy mẫu vẫn gắn được, đúng chỗ như trên cây không có `-`. Phần tính bù dưới
    # đây cũng chạy trên cây này.
    tree_path.write_text(json.dumps(with_root_gap(json.loads(tree_path.read_text()), 700, "E")), encoding="utf-8")
    queue.enqueue(session, "measure_place", {}, priority=100)
    context = claimed(session, tmp_path / "root-gap")
    sequence = raw_sequences(session, [e_only.id])[0]
    assert place_on_build(context, lineage, e_tree, build, sequence, name="root-gap") is not None
    session.expire_all()
    row = session.scalars(select(SamplePlacement).filter_by(sample_id=e_only.id)).one()
    assert {name: getattr(row, name) for name in where} == with_qc
    assert queue.finish(session, context.job, {})

    # Job tính bù (mẫu nộp trước Phase 54 không có độ phủ): bỏ độ phủ và chỗ gắn, rồi chạy job.
    for sample in (e_only, whole_sample):
        sample.meta = {key: value for key, value in sample.meta.items() if key != "E_coverage"}
    session.execute(delete(SamplePlacement))
    session.flush()
    assert queue_gene_coverage(session) is True
    assert queue_gene_coverage(session) is False  # đã có một job đang chờ
    context = claimed(session, tmp_path / "backfill")
    assert context.job.kind == GENE_COVERAGE_JOB
    assert HANDLERS[GENE_COVERAGE_JOB](context) == {"filled": 2, "placed": 2}
    assert queue.finish(session, context.job, {})
    session.expire_all()
    assert e_only.meta["E_coverage"] == "1.0" and float(whole_sample.meta["E_coverage"]) >= 0.9
    assert session.scalar(select(func.count()).select_from(SamplePlacement)) == 2
    # Không còn gì để tính: không xếp job, và job chạy lại không làm gì.
    assert queue_gene_coverage(session) is False
    assert run_job(session, tmp_path / "again", GENE_COVERAGE_JOB, {}) == {"filled": 0, "placed": 0}


def test_the_backfill_is_queued_only_for_kept_submitted_samples_without_a_coverage(session, lab):
    gen_bank = add_sample(session)  # bản ghi GenBank không có độ phủ: không phải việc của job
    submitted = submit(session, lab, "ACGT" * 2650)
    session.add(
        SampleAlignment(
            sample_id=submitted.id,
            lineage="denv1",
            status="aligned",
            aligned_sequence="ACGT",
            valid_nt=10_600,
            sequence_sha256="0" * 64,
            tool="nextclade 3.24.0",
        )
    )
    session.flush()
    assert gen_bank.meta.get("E_coverage") is None

    for status, queued in (("received", False), ("rejected", False), ("hidden", True), ("accepted", True)):
        session.execute(delete(Job).where(Job.kind == GENE_COVERAGE_JOB))
        submitted.status = status
        session.flush()
        assert queue_gene_coverage(session) is queued, status
        if queued:
            assert queue_gene_coverage(session) is False  # đã có job đang chờ: không xếp thêm
            # Chạy trước mọi job dựng cây đang chờ (review P54 pha 2, phát hiện 2).
            job = session.scalars(select(Job).where(Job.kind == GENE_COVERAGE_JOB)).one()
            assert job.priority == queue.INTERACTIVE
    session.execute(delete(Job).where(Job.kind == GENE_COVERAGE_JOB))
    submitted.meta = {**(submitted.meta or {}), "E_coverage": "1.0"}
    session.flush()
    assert queue_gene_coverage(session) is False


def kept_submission(session, lab, lineage: str) -> Sample:
    """Mẫu nộp đã nhận trước Phase 54: gióng được, chưa có độ phủ gen."""
    sample = submit(session, lab, "ACGT" * 2650, allow_identical=True)
    session.add(
        SampleAlignment(
            sample_id=sample.id,
            lineage=lineage,
            status="aligned",
            aligned_sequence="ACGT",
            valid_nt=10_600,
            sequence_sha256="0" * 64,
            tool="nextclade 3.24.0",
        )
    )
    sample.status = "accepted"
    session.flush()
    return sample


def test_the_backfill_goes_on_past_a_sample_it_cannot_place_or_align_again(session, lab, tmp_path, monkeypatch):
    # Review P54 pha 2, phát hiện 1 và 3: một lần gắn hỏng không chặn nhóm sau và không bỏ mất mẫu đã tính độ phủ; lần
    # gióng lại hỏng thì không ghi độ phủ giả, mẫu còn chờ lần chạy sau.
    from app.submissions import ingest as module
    from app.submissions.placement import PlacedOn, PlacementFailed

    unplaceable, realign_fails, fine = (kept_submission(session, lab, key) for key in ("denv1", "denv2", "denv3"))

    def align(context, lineage, samples, *, name, translations):
        assert translations
        return [
            {"sample_id": one.id, "status": "failed" if one.id == realign_fails.id else "aligned"} for one in samples
        ]

    placed: list[int] = []

    def place(context, sample_id):
        if sample_id == unplaceable.id:
            raise RuntimeError("nextclade broke")
        placed.append(sample_id)
        return PlacedOn(placed=["x"], full=[])

    monkeypatch.setattr(module, "align_sequences", align)
    monkeypatch.setattr(module, "read_translations", lambda context, name, gene: {})
    monkeypatch.setattr(module, "place_sample", place)
    queue.enqueue(session, GENE_COVERAGE_JOB, {}, priority=100)

    with pytest.raises(PlacementFailed, match="1 of 2 placements failed"):
        HANDLERS[GENE_COVERAGE_JOB](claimed(session, tmp_path))

    session.expire_all()
    assert placed == [fine.id]
    assert unplaceable.meta["E_coverage"] == "0.0" and fine.meta["E_coverage"] == "0.0"
    assert "E_coverage" not in (realign_fails.meta or {})


def test_the_backfill_skips_a_sample_deleted_while_it_runs(session, lab, tmp_path, monkeypatch):
    # Review P59 pha 2, phát hiện 4: job tính bù không nói tới mẫu nào trong `params`, nên lần xoá mẫu không chờ nó. Mẫu
    # bị xoá lúc đang gióng lại hay lúc sắp gắn tạm thì bỏ qua; job không hỏng và các mẫu khác vẫn được tính.
    from app.submissions import ingest as module
    from app.submissions.placement import PlacedOn

    early, late, fine = (kept_submission(session, lab, key) for key in ("denv1", "denv2", "denv3"))
    early_id, late_id = early.id, late.id

    def align(context, lineage, samples, *, name, translations):
        if any(one.id == early_id for one in samples):
            session.execute(delete(Sample).where(Sample.id == early_id))
        return [{"sample_id": one.id, "status": "aligned"} for one in samples]

    placed: list[int] = []

    def place(context, sample_id):
        if sample_id == late_id:
            session.execute(delete(Sample).where(Sample.id == late_id))
            session.commit()  # xoá bởi một request khác, đã commit
            raise ValueError("not enough values to unpack (expected 1, got 0)")  # như `raw_sequences` của mẫu đã xoá
        placed.append(sample_id)
        return PlacedOn(placed=["x"], full=[])

    monkeypatch.setattr(module, "align_sequences", align)
    monkeypatch.setattr(module, "read_translations", lambda context, name, gene: {})
    monkeypatch.setattr(module, "place_sample", place)
    queue.enqueue(session, GENE_COVERAGE_JOB, {}, priority=100)

    assert HANDLERS[GENE_COVERAGE_JOB](claimed(session, tmp_path)) == {"filled": 2, "placed": 1}
    assert placed == [fine.id]
