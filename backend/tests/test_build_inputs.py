import csv
import datetime as dt
import re

import pytest
from sqlalchemy import select

from app.build.inputs import _include as _include_of
from app.build.inputs import root_sample, start_build, write_inputs
from app.build.metadata import METADATA_COLUMNS, augur_date
from app.jobs import queue
from app.models import Build, BuildSample, DatasetDef
from app.pathogens import get_pathogen
from tests.test_build_selection import add_genome, add_submitted


@pytest.mark.parametrize(
    ("date_min", "date_max", "expected"),
    [
        (dt.date(2019, 3, 15), dt.date(2019, 3, 15), "2019-03-15"),
        (dt.date(2019, 3, 1), dt.date(2019, 3, 31), "2019-03-XX"),
        (dt.date(2020, 2, 1), dt.date(2020, 2, 29), "2020-02-XX"),
        (dt.date(2019, 1, 1), dt.date(2019, 12, 31), "2019-XX-XX"),
        # Khoảng khác được viết đúng như nó là (Augur 34 hiểu dạng "đầu/cuối"), không nới ra hay đoán.
        (dt.date(2019, 3, 10), dt.date(2019, 3, 20), "2019-03-10/2019-03-20"),
        (dt.date(2019, 3, 10), dt.date(2019, 5, 20), "2019-03-10/2019-05-20"),
        (dt.date(2019, 12, 1), dt.date(2020, 1, 31), "2019-12-01/2020-01-31"),
        (dt.date(2019, 2, 1), dt.date(2019, 2, 27), "2019-02-01/2019-02-27"),
    ],
)
def test_a_date_range_is_written_in_the_form_augur_understands(date_min, date_max, expected):
    assert augur_date(date_min, date_max) == expected


def make_dataset(session, **fields) -> DatasetDef:
    values = {
        "slug": "dengue-denv1",
        "title": "DENV1; touch pwned",
        "pathogen": "dengue",
        "lineage": "denv1",
        "serotype": "denv1",
        "gene": "genome",
        "min_length": 5000,
        "max_samples": 10,
    }
    dataset = DatasetDef(**(values | fields))
    session.add(dataset)
    session.flush()
    return dataset


def new_build(session, dataset) -> Build:
    return start_build(session, dataset, queue.enqueue(session, "build_dataset").id)


def read_metadata(path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle, delimiter="\t"))


def test_starting_a_build_records_the_selected_samples_and_the_job(session):
    dataset = make_dataset(session)
    home = add_genome(session, "Vietnam", 2019)
    abroad = add_genome(session, "Thailand", 2019)
    job = queue.enqueue(session, "build_dataset")

    build = start_build(session, dataset, job.id)

    members = dict(session.execute(select(BuildSample.sample_id, BuildSample.role).filter_by(build_id=build.id)).all())
    assert (build.dataset_id, build.job_id, build.is_current, build.path) == (dataset.id, job.id, False, None)
    assert members == {home.id: "home", abroad.id: "context"}


def test_a_build_without_any_eligible_sample_is_refused(session):
    dataset = make_dataset(session)
    job = queue.enqueue(session, "build_dataset")

    with pytest.raises(ValueError, match="No eligible samples"):
        start_build(session, dataset, job.id)

    assert session.scalars(select(Build)).all() == []


def test_input_files_follow_the_ingest_schema_with_internal_ids_for_names(session, tmp_path):
    dataset = make_dataset(session)
    genbank = add_genome(
        session,
        "Thailand",
        2018,
        accession="PQ000123",
        host="Homo sapiens",
        meta={
            "region": "Asia",
            "serotype_genbank": "denv1",
            "genotype_nextclade": "DENV1/I",
            "major_lineage": "I",
            "minor_lineage": "I_A",
            # Giá trị của GenBank có thể chứa tab và xuống dòng: chúng không được làm lệch cột hay thêm dòng.
            "authors": "Nguyen A,\tTran B\nLe C",
            "institution": "Viện\r\nPasteur",
            "url": "https://www.ncbi.nlm.nih.gov/nuccore/PQ000123",
            "host_type": "Human",
            "host_genus": "Homo",
            "length": "10735",
        },
    )
    build = new_build(session, dataset)

    count = write_inputs(session, build.id, dataset, tmp_path)

    assert count == 1
    assert sorted(path.name for path in tmp_path.iterdir()) == [
        "exclude.txt",
        "include.txt",
        "metadata_denv1.tsv",
        "sequences_denv1.fasta",
    ]
    lines = (tmp_path / "metadata_denv1.tsv").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 2
    assert lines[0].split("\t") == list(METADATA_COLUMNS)
    (row,) = read_metadata(tmp_path / "metadata_denv1.tsv")
    assert row == {
        "vs_id": genbank.internal_id,
        "strain": genbank.internal_id,
        "accession": "PQ000123",
        "date": "2018-XX-XX",
        "region": "Asia",
        "country": "Thailand",
        "host": "Homo sapiens",
        "is_lab_host": "",
        "serotype_genbank": "denv1",
        "major_lineage": "I",
        "minor_lineage": "I_A",
        "authors": "Nguyen A, Tran B Le C",
        "url": "https://www.ncbi.nlm.nih.gov/nuccore/PQ000123",
        "host_type": "Human",
        "host_genus": "Homo",
    }
    assert (tmp_path / "sequences_denv1.fasta").read_text() == f">{genbank.internal_id}\n{'A' * 10_500}\n"
    assert (tmp_path / "exclude.txt").read_text() == (tmp_path / "include.txt").read_text() == ""


def test_what_a_lab_typed_never_reaches_the_workflow(session, tmp_path):
    dataset = make_dataset(session)
    hostile = "Hà_Nội/01/2024; touch pwned $(id) `id`"
    submitted = add_submitted(session)
    submitted.display_name = hostile
    submitted.division_raw = "Phường Bến Nghé; rm -rf /"
    submitted.location_raw = "Số 1 đường X"
    submitted.collection_date_raw = "15/3/2024 (sáng)"
    submitted.host = "bệnh nhân Nguyễn Văn A"
    session.flush()
    build = new_build(session, dataset)

    write_inputs(session, build.id, dataset, tmp_path)

    (row,) = read_metadata(tmp_path / "metadata_denv1.tsv")
    assert row["vs_id"] == row["strain"] == submitted.internal_id
    assert re.fullmatch(r"S\d{7}", row["vs_id"])
    assert (row["date"], row["country"], row["region"], row["serotype_genbank"]) == (
        "2024-05-01",
        "Vietnam",
        "Asia",
        "denv1",
    )
    assert {key: value for key, value in row.items() if value} == {
        "vs_id": submitted.internal_id,
        "strain": submitted.internal_id,
        "date": "2024-05-01",
        "region": "Asia",
        "country": "Vietnam",
        "serotype_genbank": "denv1",
    }
    everything = "".join(path.read_text(encoding="utf-8") for path in tmp_path.iterdir())
    for typed in ("Hà_Nội", "touch", "$(id)", "Bến Nghé", "đường X", "15/3/2024", "Nguyễn", "rm -rf"):
        assert typed not in everything


def test_a_tree_of_all_serotypes_reads_files_named_after_all(session, tmp_path):
    dataset = make_dataset(session, slug="dengue-all", serotype="all", lineage=None)
    add_genome(session, "Thailand", 2019, serotype="denv3")
    build = new_build(session, dataset)

    write_inputs(session, build.id, dataset, tmp_path)

    assert {path.name for path in tmp_path.iterdir()} >= {"metadata_all.tsv", "sequences_all.fasta"}
    (row,) = read_metadata(tmp_path / "metadata_all.tsv")
    assert row["serotype_genbank"] == "denv3"


def test_measles_inputs_carry_the_source_columns_with_internal_ids_for_names(session, tmp_path):
    dataset = make_dataset(
        session, slug="measles-n450", pathogen="measles", lineage=None, serotype="global", gene="N450", min_length=400
    )
    record = add_genome(
        session,
        "Vietnam",
        2019,
        serotype=None,
        acgt=450,
        pathogen="measles",
        accession="PP_0038ABC",
        display_name="MVs/Hanoi.VNM/12.19",
        division_raw="Hanoi",
        host="Homo sapiens",
        meta={"genotype_ppx": "D8", "INSDC_accession": "MK000001", "region": "Asia", "authors": "Tran\tB"},
    )
    build = new_build(session, dataset)

    assert write_inputs(session, build.id, dataset, tmp_path) == 1

    assert sorted(path.name for path in tmp_path.iterdir()) == [
        "exclude.txt",
        "include.txt",
        "metadata.tsv",
        "sequences.fasta",
    ]
    (row,) = read_metadata(tmp_path / "metadata.tsv")
    assert row["strain"] == record.internal_id
    assert (row["accession"], row["INSDC_accession"], row["genotype_ppx"]) == ("PP_0038ABC", "MK000001", "D8")
    assert (row["date"], row["country"], row["division"], row["region"], row["host"]) == (
        "2019-XX-XX",
        "Vietnam",
        "Hanoi",
        "Asia",
        "Homo sapiens",
    )
    assert row["authors"] == "Tran B"
    # Tên hiển thị không đi vào file nào (ADR-003).
    text = (tmp_path / "metadata.tsv").read_text(encoding="utf-8") + (tmp_path / "sequences.fasta").read_text()
    assert "MVs/Hanoi" not in text
    assert (tmp_path / "sequences.fasta").read_text() == f">{record.internal_id}\n{'A' * 450}\n"


def test_ncov_inputs_name_the_accession_column_as_the_source_does_and_find_the_root(session, tmp_path):
    dataset = make_dataset(
        session,
        slug="sars-cov-2-vietnam",
        pathogen="sars-cov-2",
        lineage=None,
        serotype="vietnam",
        gene="genome",
        min_length=27000,
    )
    day = {"date_min": dt.date(2021, 7, 3), "date_max": dt.date(2021, 7, 3)}
    local = add_genome(
        session,
        "Vietnam",
        None,
        serotype=None,
        acgt=29_000,
        pathogen="sars-cov-2",
        accession="OK091006",
        display_name="Vietnam/OUCRU-1/2021",
        meta={"region": "Asia", "pango_lineage": "AY.57"},
        **day,
    )
    root = add_genome(
        session,
        "China",
        None,
        serotype=None,
        acgt=29_000,
        pathogen="sars-cov-2",
        accession="MN908947",
        display_name="Wuhan-Hu-1/2019",
        meta={"region": "Asia"},
        date_min=dt.date(2019, 12, 26),
        date_max=dt.date(2019, 12, 26),
    )
    build = new_build(session, dataset)

    assert write_inputs(session, build.id, dataset, tmp_path) == 2
    rows = {row["strain"]: row for row in read_metadata(tmp_path / "metadata.tsv")}
    assert set(rows) == {local.internal_id, root.internal_id}
    assert rows[local.internal_id]["genbank_accession"] == "OK091006"
    assert rows[local.internal_id]["pango_lineage"] == "AY.57"
    assert rows[local.internal_id]["date"] == "2021-07-03"
    assert root_sample(session, build.id, dataset) == root.internal_id

    # Gốc chỉ tìm trong build này: một build dựng trước khi có mẫu gốc thì không có gốc.
    root.status = "hidden"
    session.flush()
    earlier = new_build(session, dataset)
    assert root_sample(session, earlier.id, dataset) is None


def test_include_lists_the_chosen_submitted_samples_and_the_upstream_include_list(session, tmp_path):
    # M3 (Phase 52): `augur filter --include` giữ các mẫu này bất kể bộ lọc khác. Danh sách của upstream khoá theo
    # accession, còn tên mẫu trong workflow là mã nội bộ: đổi sang mã nội bộ, và chỉ mẫu có trong build.
    dataset = make_dataset(session)
    submitted = [add_submitted(session), add_submitted(session)]
    forced = add_genome(session, "Thailand", 2018, accession="PQ000777")
    add_genome(session, "Thailand", 2019, accession="PQ000778")
    build = new_build(session, dataset)
    phylogenetic = tmp_path / "phylogenetic"
    (phylogenetic / "data").mkdir(parents=True)
    upstream = phylogenetic / "defaults" / "denv1" / "include.txt"
    upstream.parent.mkdir(parents=True)
    upstream.write_text("# Format: <GenBank accession>\nPQ000777  # reference strain\nNOTINBUILD\n", encoding="utf-8")

    write_inputs(session, build.id, dataset, phylogenetic / "data")

    lines = (phylogenetic / "data" / "include.txt").read_text(encoding="utf-8").splitlines()
    assert lines == sorted([forced.internal_id, *(sample.internal_id for sample in submitted)])
    assert (phylogenetic / "data" / "exclude.txt").read_text(encoding="utf-8") == ""


def test_measles_include_lists_the_strains_its_workflow_always_keeps(session):
    # Phase 70 (#6): danh sách luôn giữ của upstream sởi khoá theo mã Pathoplexus; đọc từ bản chép thật.
    dataset = make_dataset(
        session, slug="measles-n450", pathogen="measles", lineage=None, serotype="global", gene="N450", min_length=400
    )
    listed = sorted(get_pathogen("measles").included_accessions)
    kept = [
        add_genome(session, "", 2019, serotype=None, acgt=450, pathogen="measles", accession=accession)
        for accession in listed[:2]
    ]
    add_genome(session, "Japan", 2019, serotype=None, acgt=450, pathogen="measles", accession="PP_100001")
    build = new_build(session, dataset)
    folder = get_pathogen("measles").workflow.path / "data"

    lines = _include_of(session, build.id, dataset, folder)

    assert lines == sorted(sample.internal_id for sample in kept)


def test_every_metadata_column_is_read_by_the_vendored_workflow():
    # M9 (Phase 52, B11): cột mà workflow không đọc chỉ làm hash đầu vào đổi (dựng lại cây) mà cây không khác gì.
    # `vs_id` là tên cột ID mà overlay đặt (`strain_id_field`), không phải tên của upstream.
    root = get_pathogen("dengue").workflow.root
    text = "\n".join(
        path.read_text(encoding="utf-8", errors="replace") for path in sorted(root.rglob("*")) if path.is_file()
    )
    unread = [column for column in METADATA_COLUMNS if column != "vs_id" and not re.search(rf"\b{column}\b", text)]

    assert unread == []
