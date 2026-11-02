"""Lọc trước tập mở SARS-CoV-2 (`app/samples/prefilter.py`), với `csvtk`, `seqkit`, `zstd`, `xz` thật của
image worker."""

import csv
import subprocess

import pytest

from app.pathogens import get_pathogen
from app.samples.prefilter import listed_accessions, prefilter

COLUMNS = ["strain", "genbank_accession", "date", "region", "country", "division", "location", "host", "length"]
ROWS = [
    ("Vietnam/A/2021", "OK000001", "Vietnam"),
    ("Vietnam/B/2022", "OK000002", "Vietnam"),
    ("Thailand/C/2021", "OK000003", "Thailand"),  # trong tập bối cảnh
    ("USA/D/2021", "OK000004", "USA"),  # không thuộc gì
    ("Wuhan-Hu-1/2019", "MN908947", "China"),  # gốc của workflow, không có trong tập bối cảnh
]


def compress(path, tool: str) -> None:
    subprocess.run([tool, "-q", path.name], cwd=path.parent, check=True)  # noqa: S603 - chỉ trong test


@pytest.mark.tools
def test_the_home_country_the_context_set_and_the_root_are_kept_and_nothing_else(tmp_path):
    lines = ["\t".join(COLUMNS)]
    for strain, accession, country in ROWS:
        lines.append("\t".join([strain, accession, "2021-07-03", "Asia", country, country, "", "Human", "29000"]))
    (tmp_path / "metadata.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    (tmp_path / "sequences.fasta").write_text("".join(f">{row[0]}\nACGT\n" for row in ROWS), encoding="utf-8")
    # Tập bối cảnh của Nextstrain có cả mẫu Việt Nam: mẫu đó chỉ được giữ một lần.
    context = "strain\tcountry\nThailand/C/2021\tThailand\nVietnam/B/2022\tVietnam\n"
    (tmp_path / "context.tsv").write_text(context, encoding="utf-8")
    compress(tmp_path / "metadata.tsv", "zstd")
    compress(tmp_path / "sequences.fasta", "zstd")
    compress(tmp_path / "context.tsv", "xz")
    work = tmp_path / "work"
    work.mkdir()
    steps: list[str] = []

    def run(name, argv):
        steps.append(name)
        subprocess.run([str(part) for part in argv], check=True, capture_output=True)  # noqa: S603 - chỉ trong test

    files = {
        "metadata": tmp_path / "metadata.tsv.zst",
        "sequences": tmp_path / "sequences.fasta.zst",
        "context": tmp_path / "context.tsv.xz",
    }
    result = prefilter(run, work, files, get_pathogen("sars-cov-2").source)

    with result["metadata"].open(encoding="utf-8", newline="") as handle:
        kept = [row["strain"] for row in csv.DictReader(handle, delimiter="\t")]
    assert kept == ["Vietnam/A/2021", "Vietnam/B/2022", "Thailand/C/2021", "Wuhan-Hu-1/2019"]
    names = [line[1:] for line in result["sequences"].read_text(encoding="utf-8").splitlines() if line.startswith(">")]
    assert sorted(names) == sorted(kept)
    assert steps == ["prefilter_home", "prefilter_context_names", "prefilter_context", "prefilter_sequences"]


@pytest.mark.tools
def test_the_full_source_is_asked_which_known_context_records_it_still_lists(tmp_path):
    # Phase 53 (B10): mẫu bối cảnh không nằm trong tập bối cảnh lần này chưa chắc đã bị rút; chỉ bản đầy đủ biết.
    lines = ["\t".join(COLUMNS)]
    for strain, accession, country in ROWS:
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
