"""Genotype của mẫu nộp (Phase 72, specs/SPEC-gen-e.md, mục Phase 72): Nextclade với dataset genotype đã chép."""

import csv
from pathlib import Path

import pytest
from sqlalchemy import delete, select, update

from app.accounts import passwords
from app.accounts import service as accounts
from app.build.metadata import METADATA_COLUMNS, input_rows, metadata_row
from app.geo.seed import seed_geo
from app.jobs import queue
from app.jobs.tools import ToolFailed
from app.models import DatasetDef, Job, Sample
from app.pathogens import get_pathogen
from app.samples.importer import read_fasta
from app.scheduling.handlers import HANDLERS
from app.submissions import genotype as module
from app.submissions.align import raw_sequences
from app.submissions.attributes import provisional_attributes
from app.submissions.genotype import GENOTYPE_JOB, queue_genotype, record_genotype
from tests.support import add_sample
from tests.test_ingest import HOSTILE_NAME, claimed, kept_submission

DENGUE = get_pathogen("dengue")
GENOTYPE = ("genotype_nextclade", "genotype", "major_lineage", "minor_lineage")


@pytest.fixture
def lab(session, monkeypatch):
    monkeypatch.setattr(passwords, "N", 2**10)
    seed_geo(session)
    return accounts.create_user(session, email="lab@example.org", display_name="Phòng A", password="mật khẩu đủ dài")


class FakeNextclade:
    """Nextclade giả: ghi `nextclade.tsv` với clade theo mã nội bộ, và nhớ các lần gọi."""

    def __init__(self, clades: dict[str, str], *, fail: bool = False, before=None):
        self.clades, self.fail, self.before = clades, fail, before
        self.calls: list[dict] = []

    def __call__(self, name, argv, *, timeout, **options):
        if self.before is not None:
            self.before()
        options = dict(item.split("=", 1) for item in map(str, argv) if item.startswith("--"))
        fasta = Path(str(argv[-1]))
        with fasta.open() as handle:
            records = dict(read_fasta(handle))
        self.calls.append({"name": name, "dataset": options["--input-dataset"], "fasta": fasta.read_text()})
        if self.fail:
            raise ToolFailed("nextclade", 1, "Error: dataset broke")
        with open(options["--output-tsv"], "w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle, delimiter="\t")
            writer.writerow(["index", "seqName", "clade", "errors"])
            for index, internal_id in enumerate(records):
                writer.writerow([index, internal_id, self.clades.get(internal_id, ""), ""])


def context_with(session, tmp_path, fake):
    queue.enqueue(session, "tool_versions", {}, priority=100)
    context = claimed(session, tmp_path)
    context.run_tool = fake
    return context


def cells(session, sample: Sample) -> dict[str, str]:
    row = session.execute(input_rows().where(Sample.id == sample.id)).one()
    return dict(zip(METADATA_COLUMNS, metadata_row(row, "serotype_genbank"), strict=True))


def test_an_accepted_sample_gets_the_columns_of_the_ingest_and_its_metadata_row_carries_them(session, lab, tmp_path):
    # G1, G2: như bản ghi GenBank cùng cây; `major_lineage` là cột clade của cây gen E.
    sample = kept_submission(session, lab, "denv1")
    plain = kept_submission(session, lab, "denv1")
    assert cells(session, sample)["major_lineage"] == ""
    fake = FakeNextclade({sample.internal_id: "1I_E.4"})
    (raw,) = raw_sequences(session, [sample.id])

    assert record_genotype(context_with(session, tmp_path, fake), DENGUE, "denv1", sample, raw) is None

    session.expire_all()
    assert {key: sample.meta[key] for key in GENOTYPE} == {
        "genotype_nextclade": "1I_E.4",
        "genotype": "1I",
        "major_lineage": "1I_E",
        "minor_lineage": "1I_E.4",
    }
    # Đúng dataset của lineage đã chép, chỉ mã nội bộ trong file đưa công cụ.
    assert [call["dataset"] for call in fake.calls] == [str(DENGUE.genotype.root / "denv1")]
    assert sample.internal_id in fake.calls[0]["fasta"] and HOSTILE_NAME not in fake.calls[0]["fasta"]
    written = cells(session, sample)
    assert (written["serotype_genbank"], written["major_lineage"], written["minor_lineage"]) == (
        "denv1",
        "1I_E",
        "1I_E.4",
    )
    # Chưa được gán thì ô trống, như trước Phase 72.
    assert (cells(session, plain)["major_lineage"], cells(session, plain)["minor_lineage"]) == ("", "")
    # Tip tạm mang đúng giá trị mà tip chính thức của lần dựng sau sẽ mang.
    dataset = DatasetDef(slug="dengue-denv1-e", pathogen="dengue", serotype="denv1", gene="E", home_country="Vietnam")
    attributes = provisional_attributes(session, dataset, DENGUE, [(sample, "1I_E"), (plain, None)])
    assert (attributes[sample.id]["major_lineage"], attributes[sample.id]["minor_lineage"]) == ("1I_E", "1I_E.4")
    assert attributes[plain.id]["major_lineage"] is None


def test_a_sequence_without_a_clade_is_marked_as_seen_with_empty_cells(session, lab, tmp_path):
    sample = kept_submission(session, lab, "denv2")
    (raw,) = raw_sequences(session, [sample.id])

    assert record_genotype(context_with(session, tmp_path, FakeNextclade({})), DENGUE, "denv2", sample, raw) is None

    session.expire_all()
    assert {key: sample.meta[key] for key in GENOTYPE} == dict.fromkeys(GENOTYPE, "")
    assert queue_genotype(session) is False  # đã được xét: job tính bù không chạy lại nó


def test_a_failing_nextclade_leaves_the_sample_accepted_without_a_genotype_and_says_why(session, lab, tmp_path):
    # G3: genotype không quyết định nhận hay từ chối mẫu.
    sample = kept_submission(session, lab, "denv1")
    session.commit()
    (raw,) = raw_sequences(session, [sample.id])

    reason = record_genotype(
        context_with(session, tmp_path, FakeNextclade({}, fail=True)), DENGUE, "denv1", sample, raw
    )

    assert reason.startswith("ToolFailed: nextclade exited with code 1")
    session.expire_all()
    assert sample.status == "accepted" and "genotype_nextclade" not in (sample.meta or {})
    assert queue_genotype(session) is True  # còn chờ job tính bù


def test_a_changed_genotype_dataset_is_not_run_and_the_sample_stays_accepted(session, lab, tmp_path, monkeypatch):
    sample = kept_submission(session, lab, "denv1")
    (raw,) = raw_sequences(session, [sample.id])
    fake = FakeNextclade({sample.internal_id: "1I_E.4"})
    monkeypatch.setattr(module, "verify_vendored", lambda root: ["changed: denv1/tree.json"])

    reason = record_genotype(context_with(session, tmp_path, fake), DENGUE, "denv1", sample, raw)

    assert reason == (
        "GenotypeDatasetChanged: The genotype datasets differ from their checksums: changed: denv1/tree.json"
    )
    assert fake.calls == []
    session.expire_all()
    assert sample.status == "accepted" and "genotype_nextclade" not in (sample.meta or {})


def test_the_genotype_job_is_queued_only_for_kept_submitted_samples_not_yet_seen(session, lab):
    gen_bank = add_sample(session)  # bản ghi GenBank: genotype của nó là của ingest
    submitted = kept_submission(session, lab, "denv1")
    assert "genotype_nextclade" not in (gen_bank.meta or {})

    for status, queued in (("received", False), ("rejected", False), ("hidden", True), ("accepted", True)):
        session.execute(delete(Job).where(Job.kind == GENOTYPE_JOB))
        submitted.status = status
        session.flush()
        assert queue_genotype(session) is queued, status
        if queued:
            assert queue_genotype(session) is False  # đã có job đang chờ
            job = session.scalars(select(Job).where(Job.kind == GENOTYPE_JOB)).one()
            assert job.priority == queue.INTERACTIVE
    session.execute(delete(Job).where(Job.kind == GENOTYPE_JOB))
    submitted.meta = {**(submitted.meta or {}), "genotype_nextclade": ""}
    session.flush()
    assert queue_genotype(session) is False


def test_the_backfill_fills_what_is_missing_once_and_never_overwrites(session, lab, tmp_path, monkeypatch):
    # G6: theo lineage đã lưu; mẫu đã có genotype không bị gán lại; mẫu bị xoá giữa lúc chạy thì bỏ qua; chạy lại không
    # làm gì thêm.
    first, raced, deleted, other = (kept_submission(session, lab, key) for key in ("denv1", "denv1", "denv1", "denv3"))
    seen = kept_submission(session, lab, "denv2")
    seen.meta = {**(seen.meta or {}), "genotype_nextclade": "2II_A.1", "major_lineage": "2II_A"}
    session.commit()
    raced_id, deleted_id = raced.id, deleted.id

    def meanwhile():
        # Một request xoá mẫu, và lần nhận mẫu gán genotype cho một mẫu khác, cùng lúc job chạy (đã commit).
        if session.get(Sample, deleted_id) is not None:
            session.execute(delete(Sample).where(Sample.id == deleted_id))
            session.execute(
                update(Sample).where(Sample.id == raced_id).values(meta={"genotype_nextclade": "1I_K.1", "x": "1"})
            )
            session.commit()

    clades = {first.internal_id: "1I_E.4", raced.internal_id: "1I_E.1", deleted.internal_id: "1I_E.1"}
    clades[other.internal_id] = "3III_B.3"
    fake = FakeNextclade(clades, before=meanwhile)
    monkeypatch.setattr(module, "verify_vendored", lambda root: [])
    queue.enqueue(session, GENOTYPE_JOB, {}, priority=100)
    context = claimed(session, tmp_path / "1")
    context.run_tool = fake

    assert HANDLERS[GENOTYPE_JOB](context) == {"filled": 2}

    session.expire_all()
    assert [call["dataset"].rsplit("/", 1)[1] for call in fake.calls] == ["denv1", "denv3"]
    assert (first.meta["major_lineage"], other.meta["major_lineage"]) == ("1I_E", "3III_B")
    assert session.get(Sample, raced_id).meta == {"genotype_nextclade": "1I_K.1", "x": "1"}
    assert session.get(Sample, deleted_id) is None
    assert seen.meta["major_lineage"] == "2II_A"

    queue.enqueue(session, GENOTYPE_JOB, {}, priority=100)
    again = claimed(session, tmp_path / "2")
    again.run_tool = rerun = FakeNextclade({})
    assert HANDLERS[GENOTYPE_JOB](again) == {"filled": 0}
    assert rerun.calls == []


@pytest.mark.tools
def test_the_vendored_datasets_give_the_genotype_the_ingest_gave(session, lab, tmp_path):
    # G1 với Nextclade thật: hai genome của bộ thử, so với `genotype_nextclade` mà ingest của Nextstrain đã gán.
    from tests.test_ingest import DENV2, VIETNAM_DENV1, genome, submit

    expected = {"denv1": (VIETNAM_DENV1, "1I_E.4"), "denv2": (DENV2, "2II_A.2.2")}
    for lineage, (accession, clade) in expected.items():
        sample = submit(session, lab, genome(accession), allow_identical=True)
        sample.status = "accepted"
        session.commit()
        (raw,) = raw_sequences(session, [sample.id])
        queue.enqueue(session, "tool_versions", {}, priority=100)
        context = claimed(session, tmp_path / lineage)
        assert record_genotype(context, DENGUE, lineage, sample, raw) is None
        session.expire_all()
        assert sample.meta["genotype_nextclade"] == clade, lineage


def test_a_genotype_on_a_submitted_sample_changes_the_inputs_hash_and_its_absence_does_not(session, lab):
    # F: hash băm đúng các ô ghi vào file metadata; mẫu nộp chưa có genotype băm ra như trước Phase 72.
    from app.build.selection import Choice, inputs_hash
    from tests.test_build_selection import make_dataset

    dataset = make_dataset(session, slug="dengue-denv1-e", gene="E", lineage=None, min_length=1000)
    sample = kept_submission(session, lab, "denv1")

    def hashed() -> str:
        return inputs_hash(session, dataset, [Choice(sample.id, "home")])

    before = hashed()
    sample.meta = {**(sample.meta or {}), "x": "không phải cột metadata"}
    session.flush()
    assert hashed() == before
    sample.meta = {**sample.meta, "genotype_nextclade": "", "major_lineage": "", "minor_lineage": ""}
    session.flush()
    assert hashed() == before  # ô trống y như khi chưa xét
    sample.meta = {**sample.meta, "major_lineage": "1I_E", "minor_lineage": "1I_E.4"}
    session.flush()
    assert hashed() != before


class NoCladeColumn(FakeNextclade):
    """Nextclade (giả) ghi TSV không có cột `clade`: kết quả không đọc được, không phải "không có clade"."""

    def __call__(self, name, argv, *, timeout, **options):
        options = dict(item.split("=", 1) for item in map(str, argv) if item.startswith("--"))
        self.calls.append({"name": name})
        with open(options["--output-tsv"], "w", encoding="utf-8", newline="") as handle:
            handle.write("index\tseqName\terrors\n0\tanything\t\n")


def test_an_output_without_a_clade_column_is_an_error_and_the_sample_is_not_marked_as_seen(session, lab, tmp_path):
    # C: đầu ra rác không được biến thành ô trống (mẫu sẽ không bao giờ được tính bù).
    sample = kept_submission(session, lab, "denv1")
    session.commit()
    (raw,) = raw_sequences(session, [sample.id])

    reason = record_genotype(context_with(session, tmp_path, NoCladeColumn({})), DENGUE, "denv1", sample, raw)

    assert reason == "GenotypeOutputUnreadable: nextclade.tsv has no column clade"
    session.expire_all()
    assert sample.status == "accepted" and "genotype_nextclade" not in (sample.meta or {})
    assert queue_genotype(session) is True


def test_the_backfill_keeps_a_key_written_to_the_sample_while_it_runs(committed, tmp_path, monkeypatch):
    # Review P72 pha 2, phát hiện 1: một job khác (độ phủ gen) ghi `meta` của cùng mẫu giữa lúc job tính bù đọc và
    # commit; lần ghi của job tính bù không được xoá khoá đó.
    import hashlib
    import threading

    from app.jobs.steps import JobContext
    from app.models import SampleSequence
    from tests.test_submissions_api import aligned, dated_sample

    with committed() as setup:
        sample = dated_sample(setup, source="submission", accession=None, meta={"x": "1"})
        setup.add(
            SampleSequence(
                sample_id=sample.id, sequence="ACGT" * 10, length=40, sha256=hashlib.sha256(b"s").hexdigest()
            )
        )
        setup.flush()
        aligned(setup, sample)
        setup.commit()
        sample_id, internal_id = sample.id, sample.internal_id
    monkeypatch.setattr(module, "verify_vendored", lambda root: [])
    try:
        with committed() as other, committed() as worker:
            # Lần ghi kia giữ khoá dòng, chưa commit, khi job tính bù tới bước ghi.
            other.execute(select(Sample).where(Sample.id == sample_id).with_for_update())
            other.execute(update(Sample).where(Sample.id == sample_id).values(meta={"x": "1", "E_coverage": 0.97}))
            queue.enqueue(worker, GENOTYPE_JOB, {}, priority=100)
            worker.commit()
            context = JobContext(session=worker, job=queue.claim(worker, "w1"), work_dir=tmp_path)
            context.run_tool = FakeNextclade({internal_id: "1I_E.4"})
            outcome = {}
            runner = threading.Thread(target=lambda: outcome.update(HANDLERS[GENOTYPE_JOB](context)))
            runner.start()
            runner.join(1.0)
            other.commit()
            runner.join(10)
            assert outcome == {"filled": 1}
        with committed() as check:
            meta = check.get(Sample, sample_id).meta
        assert (meta["E_coverage"], meta["major_lineage"], meta["x"]) == (0.97, "1I_E", "1")
    finally:
        with committed() as cleanup:
            cleanup.execute(delete(Sample).where(Sample.id == sample_id))
            cleanup.commit()
