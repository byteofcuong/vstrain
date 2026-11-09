"""Lọc trước tập mở SARS-CoV-2 (`app/samples/prefilter.py`), với `csvtk`, `seqkit`, `zstd`, `xz` thật của
image worker."""

import csv
import dataclasses
import subprocess

import pytest

from app.pathogens import get_pathogen
from app.samples.prefilter import context_pool, listed_accessions, prefilter

COLUMNS = ["strain", "genbank_accession", "date", "region", "country", "division", "location", "host", "length"]
# (tên, accession, nước, ngày, vùng, độ dài)
ROWS = [
    ("Vietnam/A/2021", "OK000001", "Vietnam", "2021-07-03", "Asia", "29000"),
    ("Vietnam/B/2022", "OK000002", "Vietnam", "2022-01-09", "Asia", "29000"),
    ("Thailand/C/2021", "OK000003", "Thailand", "2021-07-03", "Asia", "29000"),
    ("Thailand/D/2021", "OK000004", "Thailand", "2021-07-20", "Asia", "29000"),
    ("USA/E/2021", "OK000005", "USA", "2021-07-03", "North America", "29000"),
    ("Kenya/F/2022", "OK000006", "Kenya", "2022-02-01", "Africa", "29600"),
    # Bị loại: ngày không đủ, chuỗi ngắn, thiếu vùng, thiếu nước.
    ("Peru/G/2021", "OK000007", "Peru", "2021-07", "South America", "29000"),
    ("Peru/H/2021", "OK000008", "Peru", "2021-07-03", "South America", "20000"),
    ("Chile/I/2021", "OK000009", "Chile", "2021-07-03", "", "29000"),
    ("Nowhere/J/2021", "OK000010", "", "2021-07-03", "Asia", "29000"),
    # Gốc của workflow: không vào kho (thiếu vùng ở đây), nhưng luôn được giữ (`include_strains`).
    ("Wuhan-Hu-1/2019", "MN908947", "China", "2019-12-26", "", "29903"),
]
DROPPED = {"Peru/G/2021", "Peru/H/2021", "Chile/I/2021", "Nowhere/J/2021"}
SOURCE = get_pathogen("sars-cov-2").source


def compress(path, tool: str) -> None:
    subprocess.run([tool, "-q", path.name], cwd=path.parent, check=True)  # noqa: S603 - chỉ trong test


def rows(names=None) -> list[dict[str, str]]:
    keys = ("strain", "genbank_accession", "country", "date", "region", "length")
    return [dict(zip(keys, row, strict=True)) for row in ROWS if names is None or row[0] in names]


def with_pool(size: int):
    return dataclasses.replace(SOURCE.prefilter, context_pool=size)


# --- Kho ứng viên bối cảnh (Phase 63) ---


def test_the_pool_takes_one_sample_of_each_country_and_month_before_a_second_one():
    pool = context_pool(rows(), with_pool(4))

    # Ô (nước, tháng): Kenya 2022-02, Thailand 2021-07 (hai mẫu), USA 2021-07: mỗi ô một mẫu, rồi mẫu thứ hai.
    assert sorted(pool) == ["Kenya/F/2022", "Thailand/C/2021", "Thailand/D/2021", "USA/E/2021"]
    assert len({name.split("/")[0] for name in pool[:3]}) == 3
    assert not set(pool) & DROPPED
    assert not [name for name in pool if name.startswith("Vietnam/")]


def test_a_large_pool_takes_every_context_sample_that_qualifies_and_no_other():
    pool = context_pool(rows(), with_pool(100))

    assert sorted(pool) == ["Kenya/F/2022", "Thailand/C/2021", "Thailand/D/2021", "USA/E/2021"]


def test_the_pool_does_not_depend_on_the_order_of_the_rows():
    forward = context_pool(rows(), with_pool(3))
    backward = context_pool(list(reversed(rows())), with_pool(3))

    assert forward == backward


def test_samples_shorter_than_the_threshold_are_left_out():
    pool = context_pool(rows(), dataclasses.replace(SOURCE.prefilter, context_pool=100, min_length=29500))

    assert pool == ["Kenya/F/2022"]


def test_a_crowded_month_does_not_crowd_out_another_month_of_the_same_country():
    def row(name: str, country: str, date: str) -> dict[str, str]:
        return {"strain": name, "country": country, "date": date, "region": "Asia", "length": "29000"}

    crowded = [row(f"Laos/M{n}/2021", "Laos", "2021-01-05") for n in range(1, 6)]
    pool = context_pool(
        [*crowded, row("Laos/N1/2021", "Laos", "2021-02-05"), row("Fiji/A/2021", "Fiji", "2021-01-05")], with_pool(3)
    )

    assert "Laos/N1/2021" in pool
    assert "Fiji/A/2021" in pool


@pytest.mark.tools
def test_the_home_country_the_pool_and_the_root_are_kept_and_nothing_else(tmp_path):
    lines = ["\t".join(COLUMNS)]
    for strain, accession, country, date, region, length in ROWS:
        lines.append("\t".join([strain, accession, date, region, country, country, "", "Human", length]))
    (tmp_path / "metadata.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    (tmp_path / "sequences.fasta").write_text("".join(f">{row[0]}\nACGT\n" for row in ROWS), encoding="utf-8")
    compress(tmp_path / "metadata.tsv", "zstd")
    compress(tmp_path / "sequences.fasta", "zstd")
    work = tmp_path / "work"
    work.mkdir()
    steps: list[str] = []

    def run(name, argv):
        steps.append(name)
        subprocess.run([str(part) for part in argv], check=True, capture_output=True)  # noqa: S603 - chỉ trong test

    files = {"metadata": tmp_path / "metadata.tsv.zst", "sequences": tmp_path / "sequences.fasta.zst"}
    source = dataclasses.replace(SOURCE, prefilter=with_pool(3))
    result = prefilter(run, work, files, source)

    with result["metadata"].open(encoding="utf-8", newline="") as handle:
        kept = [row["strain"] for row in csv.DictReader(handle, delimiter="\t")]
    # Mẫu nước nhà trước, rồi kho (ba ô khác nhau) và gốc, mỗi tên một lần.
    assert kept[:2] == ["Vietnam/A/2021", "Vietnam/B/2022"]
    assert "Wuhan-Hu-1/2019" in kept
    assert len(kept) == len(set(kept)) <= 2 + 3 + 1
    assert not set(kept) & DROPPED
    names = [line[1:] for line in result["sequences"].read_text(encoding="utf-8").splitlines() if line.startswith(">")]
    assert sorted(names) == sorted(kept)
    assert steps == ["prefilter_home", "prefilter_context_columns", "prefilter_context", "prefilter_sequences"]


@pytest.mark.tools
def test_the_full_source_is_asked_which_known_context_records_it_still_lists(tmp_path):
    # Phase 53 (B10): mẫu bối cảnh không nằm trong tập bối cảnh lần này chưa chắc đã bị rút; chỉ bản đầy đủ biết.
    lines = ["\t".join(COLUMNS)]
    for strain, accession, country, *_ in ROWS:
        lines.append("\t".join([strain, accession, "2021-07-03", "Asia", country, country, "", "Human", "29000"]))
    (tmp_path / "metadata.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    compress(tmp_path / "metadata.tsv", "zstd")
    steps: list[str] = []

    def run(name, argv):
        steps.append(name)
        subprocess.run([str(part) for part in argv], check=True, capture_output=True)  # noqa: S603 - chỉ trong test

    found = listed_accessions(
        run, tmp_path, tmp_path / "metadata.tsv.zst", "genbank_accession", ["OK000003", "OK000004", "OK999999"]
    )

    assert found == {"OK000003", "OK000004"}
    assert steps == ["withdrawal_context"]


def test_asking_about_no_record_reads_nothing(tmp_path):
    def run(name, argv):
        raise AssertionError("nothing to ask")

    assert listed_accessions(run, tmp_path, tmp_path / "metadata.tsv.zst", "genbank_accession", []) == set()
