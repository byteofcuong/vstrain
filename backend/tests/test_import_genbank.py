import datetime as dt
import hashlib
import io
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.config import settings
from app.geo.seed import seed_geo
from app.models import Sample, SampleSequence
from app.samples.importer import import_genbank, read_fasta

COLUMNS = [
    "accession",
    "strain",
    "date",
    "region",
    "country",
    "division",
    "location",
    "host",
    "serotype_genbank",
    "authors",
]


def record(accession: str, **fields: str) -> dict[str, str]:
    defaults = {"strain": f"strain-{accession}", "date": "2018-01-07", "region": "Asia", "country": "Vietnam"}
    return {"accession": accession} | defaults | fields


def write_inputs(folder: Path, records: list[dict[str, str]], sequences: dict[str, str]) -> tuple[Path, Path]:
    metadata = folder / "metadata.tsv"
    lines = ["\t".join(COLUMNS)] + ["\t".join(row.get(column, "") for column in COLUMNS) for row in records]
    metadata.write_text("\n".join(lines) + "\n", encoding="utf-8")
    fasta = folder / "sequences.fasta"
    fasta.write_text("".join(f">{name}\n{sequence}\n" for name, sequence in sequences.items()), encoding="utf-8")
    return metadata, fasta


def run_import(session, folder: Path, records, sequences=None, **options):
    if sequences is None:
        sequences = {row["accession"]: "ACGTACGTAC" for row in records if row["accession"]}
    return import_genbank(session, *write_inputs(folder, records, sequences), **options)


def sample(session, accession: str) -> Sample:
    return session.scalars(select(Sample).filter_by(accession=accession)).one()


@pytest.fixture(autouse=True)
def geography(session):
    seed_geo(session)


def test_each_record_becomes_a_sample_with_its_sequence(session, tmp_path):
    records = [record("AB000001", strain="DENV1/Vietnam/2018/a"), record("AB000002"), record("AB000003")]
    sequences = {"AB000001": "acgtn", "AB000002": "ACGTACGT", "AB000003": "AC"}

    report = run_import(session, tmp_path, records, sequences)

    first = sample(session, "AB000001")
    stored = session.get(SampleSequence, first.id)
    assert (report.metadata_rows, report.created, report.updated) == (3, 3, 0)
    assert session.scalar(select(func.count()).select_from(Sample)) == 3
    assert (first.display_name, first.pathogen, first.source) == ("DENV1/Vietnam/2018/a", "dengue", "genbank")
    assert (stored.sequence, stored.length) == ("ACGTN", 5)
    assert stored.sha256 == hashlib.sha256(b"ACGTN").hexdigest()


def test_vietnamese_records_get_their_place_resolved_and_keep_the_raw_text(session, tmp_path):
    records = [
        record("VN000001", division="Nha Trang"),
        record("VN000002", division="South"),
        record("VN000003", division="Red River Delta", location="Hanoi"),
        record("VN000004"),
        record("VN000005", division="Atlantis"),
        record("TH000001", country="Thailand", division="Bangkok"),
    ]

    run_import(session, tmp_path, records)

    def place(accession: str) -> tuple:
        row = sample(session, accession)
        return row.geo_status, row.admin_unit_code, row.region_code, row.division_raw

    assert place("VN000001") == ("province", "vn63:khanh-hoa", "vnr:north-central-and-central-coast", "Nha Trang")
    assert place("VN000002") == ("region", None, "vnm:south", "South")
    assert place("VN000003") == ("province", "vn63:ha-noi", "vnr:red-river-delta", "Red River Delta")
    assert place("VN000004") == ("missing", None, None, None)
    assert place("VN000005") == ("unresolved", None, None, "Atlantis")
    assert place("TH000001") == ("foreign", None, None, "Bangkok")


def test_the_unit_follows_the_collection_date(session, tmp_path):
    records = [
        record("VN000001", division="Binh Dinh", date="2010-XX-XX"),
        record("VN000002", division="Binh Dinh", date="2026-01-15"),
    ]

    run_import(session, tmp_path, records)

    assert sample(session, "VN000001").admin_unit_code == "vn63:binh-dinh"
    assert sample(session, "VN000002").admin_unit_code == "vn34:gia-lai"


def test_partial_dates_become_ranges_and_malformed_dates_are_counted(session, tmp_path):
    records = [
        record("AB000001", date="2019-XX-XX"),
        record("AB000002", date="XXXX-XX-XX"),
        record("AB000003", date="07/01/2018"),
    ]

    report = run_import(session, tmp_path, records)

    def dates(accession: str) -> tuple:
        row = sample(session, accession)
        return row.collection_date_raw, row.date_min, row.date_max

    assert dates("AB000001") == ("2019-XX-XX", dt.date(2019, 1, 1), dt.date(2019, 12, 31))
    assert dates("AB000002") == ("XXXX-XX-XX", None, None)
    assert dates("AB000003") == ("07/01/2018", None, None)
    assert (report.created, report.invalid_date) == (3, 1)


def test_importing_again_creates_no_duplicates_and_keeps_internal_ids(session, tmp_path):
    records = [record("AB000001"), record("AB000002")]
    run_import(session, tmp_path, records)
    ids_before = {row.accession: row.internal_id for row in session.scalars(select(Sample))}

    report = run_import(session, tmp_path, records)

    session.expire_all()
    assert (report.created, report.updated) == (0, 2)
    assert {row.accession: row.internal_id for row in session.scalars(select(Sample))} == ids_before
    assert session.scalar(select(func.count()).select_from(SampleSequence)) == 2


def test_a_record_that_changed_upstream_is_updated_in_place(session, tmp_path):
    run_import(session, tmp_path, [record("AB000001", division="South")], {"AB000001": "ACGT"})
    internal_id = sample(session, "AB000001").internal_id

    run_import(session, tmp_path, [record("AB000001", division="Dak Lak")], {"AB000001": "ACGTTT"})

    session.expire_all()
    updated = sample(session, "AB000001")
    assert (updated.internal_id, updated.admin_unit_code, updated.geo_status) == (
        internal_id,
        "vn63:dak-lak",
        "province",
    )
    assert session.get(SampleSequence, updated.id).sequence == "ACGTTT"


def test_a_new_record_is_written_public_with_its_status_and_publication_date_spelled_out(session, tmp_path):
    # Phase 53 (A2): database không còn mặc định cho hai cột này.
    run_import(session, tmp_path, [record("AB000001")])

    stored = sample(session, "AB000001")
    assert (stored.status, stored.published_at is not None) == ("accepted", True)


def test_importing_again_does_not_show_a_record_that_was_hidden(session, tmp_path):
    run_import(session, tmp_path, [record("AB000001")])
    hidden = sample(session, "AB000001")
    hidden.status = "hidden"
    published_at = hidden.published_at
    session.commit()

    run_import(session, tmp_path, [record("AB000001", division="Dak Lak")])

    session.expire_all()
    again = sample(session, "AB000001")
    assert (again.status, again.published_at, again.admin_unit_code) == ("hidden", published_at, "vn63:dak-lak")


def test_the_samples_whose_published_fields_changed_are_reported_for_republication(session, tmp_path):
    # Phase 53 (B3): đổi địa danh hay tên của một tip mà không publish lại thì bản đồ lệch với API mẫu mãi.
    first = [
        record("AB000001", division="South"),
        record("AB000002", strain="old-name"),
        record("AB000003", serotype_genbank="denv1"),
        record("AB000004", authors="Nguyen et al."),
    ]
    run_import(session, tmp_path, first)
    ids = {accession: sample(session, accession).id for accession in ("AB000001", "AB000002", "AB000003", "AB000004")}

    second = [
        record("AB000001", division="Dak Lak"),
        record("AB000002", strain="new-name"),
        # Cột không đi vào bản publish: đổi cũng không cần publish lại.
        record("AB000003", serotype_genbank="denv2"),
        # Lời ghi công đi vào bản publish (`tips.json`).
        record("AB000004", authors="Tran et al."),
        record("AB000005"),
    ]
    report = run_import(session, tmp_path, second)

    assert sorted(report.changed) == sorted([ids["AB000001"], ids["AB000002"], ids["AB000004"]])
    assert run_import(session, tmp_path, second).changed == []


def test_records_without_accession_or_sequence_are_counted_and_do_not_stop_the_batch(session, tmp_path):
    records = [record("AB000001"), record(""), record("AB000003"), record("AB000001", strain="trùng")]
    sequences = {"AB000001": "ACGT", "ZZ999999": "ACGT"}

    report = run_import(session, tmp_path, records, sequences)

    assert session.scalars(select(Sample.accession)).all() == ["AB000001"]
    assert sample(session, "AB000001").display_name == "strain-AB000001"
    assert (report.metadata_rows, report.created) == (4, 1)
    assert (report.missing_accession, report.duplicate_accession) == (1, 1)
    assert (report.missing_sequence, report.sequence_without_metadata) == (1, 1)


def test_the_remaining_columns_are_kept_as_metadata_without_empty_values(session, tmp_path):
    run_import(session, tmp_path, [record("AB000001", host="Homo sapiens", serotype_genbank="denv1")])

    row = sample(session, "AB000001")

    assert row.host == "Homo sapiens"
    assert row.meta == {"region": "Asia", "serotype_genbank": "denv1"}


def test_all_records_are_imported_when_they_span_several_batches(session, tmp_path):
    records = [record(f"AB00000{number}") for number in range(1, 6)]

    report = run_import(session, tmp_path, records, batch_size=2)

    assert report.created == 5
    assert session.scalar(select(func.count()).select_from(SampleSequence)) == 5


def test_fasta_reader_joins_wrapped_lines_and_keeps_only_the_identifier():
    handle = io.StringIO(">AB000001 Dengue virus 1 isolate x\nacgt\nNNAC\n\n>AB000002\nGG\n")

    assert list(read_fasta(handle)) == [("AB000001", "ACGTNNAC"), ("AB000002", "GG")]


def test_a_source_with_its_own_column_names_and_strain_named_sequences_is_imported(session, tmp_path):
    # Như tập mở SARS-CoV-2 của Nextstrain: accession ở `genbank_accession`, tiêu đề FASTA là tên mẫu.
    metadata = tmp_path / "metadata.tsv"
    metadata.write_text(
        "strain\tgenbank_accession\tdate\tregion\tcountry\tdivision\tlocation\thost\tpango_lineage\n"
        "Vietnam/OUCRU-1/2021\tOK000001\t2021-07-03\tAsia\tVietnam\tVietnam\t\tHuman\tAY.57\n"
        "Wuhan-Hu-1/2019\tMN908947\t2019-12-26\tAsia\tChina\tHubei\tWuhan\tHuman\tB\n",
        encoding="utf-8",
    )
    fasta = tmp_path / "sequences.fasta"
    fasta.write_text(">Vietnam/OUCRU-1/2021\nACGT\n>Wuhan-Hu-1/2019\nAAAA\n", encoding="utf-8")
    columns = {
        "accession": "genbank_accession",
        "strain": "strain",
        "date": "date",
        "country": "country",
        "division": "division",
        "location": "location",
        "host": "host",
    }

    report = import_genbank(session, metadata, fasta, pathogen="sars-cov-2", columns=columns, sequence_id="strain")

    assert (report.created, report.missing_sequence, report.sequence_without_metadata) == (2, 0, 0)
    local = sample(session, "OK000001")
    assert (local.pathogen, local.display_name, local.country, local.host) == (
        "sars-cov-2",
        "Vietnam/OUCRU-1/2021",
        "Vietnam",
        "Human",
    )
    assert local.date_min == local.date_max == dt.date(2021, 7, 3)
    # Cột đã tách ra không nằm lại trong `meta`; cột khác thì có.
    assert local.meta == {"region": "Asia", "pango_lineage": "AY.57"}
    root = sample(session, "MN908947")
    assert session.scalars(select(SampleSequence.sequence).filter_by(sample_id=root.id)).one() == "AAAA"


def test_a_record_whose_accession_is_unknown_is_not_imported(session, tmp_path):
    # Tập mở SARS-CoV-2 ghi "?" cho bản ghi không có trên GenBank (khoảng 100 mẫu bối cảnh, 2026-10-26).
    metadata = tmp_path / "metadata.tsv"
    metadata.write_text(
        "strain\tgenbank_accession\tdate\tregion\tcountry\tdivision\tlocation\thost\n"
        "Germany/A/2021\t?\t2021-07-03\tEurope\tGermany\tGermany\t\tHuman\n"
        "Germany/B/2021\t?\t2021-07-03\tEurope\tGermany\tGermany\t\tHuman\n"
        "Vietnam/C/2021\tOK000003\t2021-07-03\tAsia\tVietnam\tVietnam\t\tHuman\n",
        encoding="utf-8",
    )
    fasta = tmp_path / "sequences.fasta"
    fasta.write_text(">Germany/A/2021\nACGT\n>Germany/B/2021\nACGT\n>Vietnam/C/2021\nACGT\n", encoding="utf-8")

    report = import_genbank(
        session,
        metadata,
        fasta,
        pathogen="sars-cov-2",
        columns={"accession": "genbank_accession"},
        sequence_id="strain",
    )

    assert (report.created, report.missing_accession, report.duplicate_accession) == (1, 2, 0)
    assert session.scalars(select(Sample.accession).filter_by(pathogen="sars-cov-2")).all() == ["OK000003"]


def test_the_home_country_whose_places_are_resolved_is_the_one_of_the_settings(session, tmp_path, monkeypatch):
    # Phase 36b: một nguồn cho nước nhà (`settings.home_country`), không còn hằng "vietnam" ở bộ nhập.
    monkeypatch.setattr(settings, "home_country", "Thailand")

    run_import(
        session,
        tmp_path,
        [record("VN000001", division="Nha Trang"), record("TH000001", country="Thailand", division="Bangkok")],
    )

    assert sample(session, "VN000001").geo_status == "foreign"
    assert sample(session, "TH000001").geo_status != "foreign"
