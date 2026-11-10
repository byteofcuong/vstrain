import re
from pathlib import Path

import pytest
from sqlalchemy import select

from app.geo.seed import seed_geo
from app.jobs import queue
from app.jobs.steps import JobContext
from app.models import Sample, SampleAlignment, SampleSequence
from app.pathogens import Lineage, get_pathogen
from app.samples.importer import import_genbank, read_fasta
from app.submissions.align import align_batch
from app.submissions.kinds import genome_min_length
from tests.support import add_sample

FIXTURES = Path(__file__).parent / "fixtures"
DENV1 = get_pathogen("dengue").lineages["denv1"]


@pytest.mark.parametrize("key", ["denv1", "denv2", "denv3", "denv4"])
def test_each_dengue_lineage_has_a_consistent_set_of_reference_files(key):
    lineage: Lineage = get_pathogen("dengue").lineages[key]

    with lineage.reference_fasta.open() as handle:
        ((name, fasta_sequence),) = list(read_fasta(handle))
    genbank = lineage.reference_genbank.read_text()
    origin = re.sub(r"[\d\s]", "", genbank.split("ORIGIN", 1)[1].split("//")[0]).upper()

    assert fasta_sequence == origin
    assert len(fasta_sequence) == lineage.reference_length
    assert name in genbank
    assert lineage.annotation.is_file()


@pytest.fixture
def context(session, tmp_path) -> JobContext:
    seed_geo(session)
    import_genbank(session, FIXTURES / "dengue_small.tsv", FIXTURES / "dengue_small.fasta")
    queue.enqueue(session, "align")
    return JobContext(session=session, job=queue.claim(session, "w1"), work_dir=tmp_path)


def ids(session, *accessions: str) -> list[int]:
    if not accessions:
        return list(session.scalars(select(Sample.id).order_by(Sample.id)))
    return list(session.scalars(select(Sample.id).where(Sample.accession.in_(accessions))))


def alignment(session, accession: str) -> SampleAlignment:
    session.expire_all()
    return session.scalars(select(SampleAlignment).join(Sample).where(Sample.accession == accession)).one()


@pytest.mark.tools
def test_genomes_are_aligned_to_the_reference_length_and_stored_with_their_counts(session, context):
    counts = align_batch(context, DENV1, ids(session, "OQ426616", "MN912130"))

    stored = alignment(session, "OQ426616")
    assert counts == {"aligned": 2, "failed": 0}
    assert (stored.status, stored.lineage, stored.error) == ("aligned", "denv1", None)
    assert len(stored.aligned_sequence) == DENV1.reference_length
    assert set(stored.aligned_sequence) <= set("ACGTNRYKMSWBDHV-")
    assert stored.valid_nt == sum(stored.aligned_sequence.count(base) for base in "ACGT") > 10_000
    assert 0.9 < stored.coverage <= 1
    assert 0 < stored.substitutions < 0.15 * stored.valid_nt
    assert stored.tool.startswith("nextclade 3.")


@pytest.mark.tools
def test_the_file_given_to_the_tool_names_sequences_by_internal_id_only(session, context):
    sample = session.scalars(select(Sample).filter_by(accession="OQ426616")).one()
    sample.display_name = "Hà_Nội/01/2024; touch pwned"
    session.flush()

    align_batch(context, DENV1, ids(session, "OQ426616", "MN912130"))

    given = "\n".join(path.read_text() for path in context.work_dir.rglob("input.fasta"))
    headers = [line for line in given.splitlines() if line.startswith(">")]
    assert len(headers) == 2
    assert all(re.fullmatch(r">S\d{7}", header) for header in headers)
    assert "Hà_Nội" not in given and "OQ426616" not in given
    assert alignment(session, "OQ426616").status == "aligned"
    assert not list(context.work_dir.rglob("pwned"))


@pytest.mark.tools
def test_a_genome_of_another_serotype_is_failed_with_a_reason(session, context):
    counts = align_batch(context, DENV1, ids(session, "PP564622", "MN912130"))

    wrong = alignment(session, "PP564622")
    assert counts == {"aligned": 1, "failed": 1}
    assert (wrong.status, wrong.aligned_sequence) == ("failed", None)
    assert "divergent" in wrong.error


@pytest.mark.tools
def test_a_sequence_that_cannot_be_aligned_is_failed_without_stopping_the_batch(session, context):
    junk = add_sample(session, accession="JUNK0001")
    session.add(SampleSequence(sample_id=junk.id, sequence="ACGT" * 60, length=240, sha256="0" * 64))
    session.flush()

    counts = align_batch(context, DENV1, [junk.id, *ids(session, "MN912130")])

    assert counts == {"aligned": 1, "failed": 1}
    assert alignment(session, "JUNK0001").status == "failed"
    assert alignment(session, "JUNK0001").error
    assert alignment(session, "MN912130").status == "aligned"


@pytest.mark.tools
def test_a_partial_genome_is_aligned_but_has_too_few_valid_nucleotides_for_a_genome(session, context):
    align_batch(context, DENV1, ids(session, "MT804526"))

    partial = alignment(session, "MT804526")
    assert partial.status == "aligned"
    # Ngưỡng genome là `min_length` của cây genome (Phase 54: `min_valid_nt` đã bỏ).
    assert 1_000 < partial.valid_nt < genome_min_length(get_pathogen("dengue"))


@pytest.mark.tools
def test_aligning_again_replaces_the_previous_result(session, context):
    sample_ids = ids(session, "MN912130")
    align_batch(context, DENV1, sample_ids)
    session.execute(SampleAlignment.__table__.update().values(valid_nt=1))

    align_batch(context, DENV1, sample_ids)

    assert alignment(session, "MN912130").valid_nt > 10_000
    assert len(session.scalars(select(SampleAlignment)).all()) == 1


@pytest.mark.parametrize(
    ("percent_different", "status"),
    [(7, "aligned"), (19, "aligned"), (31, "failed")],
)
def test_divergence_threshold_keeps_sylvatic_genotypes_and_rejects_other_serotypes(percent_different, status):
    # Số quan sát trên 21.909 genome: trong một serotype tối đa khoảng 19% (genotype rừng của DENV2),
    # khác serotype khoảng 31%.
    from app.submissions.align import _alignment

    length = DENV1.reference_length
    aligned = "A" * length
    stats = {"totalSubstitutions": str(length * percent_different // 100), "coverage": "1.0", "errors": ""}

    assert _alignment(DENV1, aligned, stats)["status"] == status


def test_a_sequence_with_characters_that_are_not_nucleotides_never_reaches_the_tool(session, tmp_path):
    seed_geo(session)
    strange = add_sample(session, accession="ODD00001")
    session.add(
        SampleSequence(sample_id=strange.id, sequence="ACGT>fake\nheader€" + "A" * 50, length=66, sha256="1" * 64)
    )
    session.flush()
    queue.enqueue(session, "align")
    context = JobContext(session=session, job=queue.claim(session, "w1"), work_dir=tmp_path)

    counts = align_batch(context, DENV1, [strange.id])

    assert counts == {"aligned": 0, "failed": 1}
    assert "not nucleotide codes" in alignment(session, "ODD00001").error
    assert list(tmp_path.rglob("input.fasta")) == []
