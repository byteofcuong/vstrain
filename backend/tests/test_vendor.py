import re
import shutil

import pytest

from app.pathogens import get_pathogen
from app.pathogens.vendor import verify_vendored

DENGUE = get_pathogen("dengue")
VENDORED = DENGUE.workflow.path.parent


@pytest.fixture
def copy(tmp_path):
    target = tmp_path / "nextstrain-dengue"
    shutil.copytree(VENDORED, target)
    return target


def test_the_vendored_workflow_is_exactly_the_one_listed_in_its_checksums():
    assert (VENDORED / "SHA256SUMS").is_file()
    assert verify_vendored(VENDORED) == []
    # Đủ cả ba phần đã chép, không chỉ một phần.
    listed = (VENDORED / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
    names = {line.split("  ", 1)[1] for line in listed}
    assert {"nextstrain-pathogen.yaml", "phylogenetic/Snakefile", "shared/vendored/snakemake/config.smk"} <= names
    assert len(names) == len(listed) == 69


@pytest.mark.parametrize(
    ("pathogen", "files", "expected"),
    [
        ("measles", 63, {"nextstrain-pathogen.yaml", "phylogenetic/Snakefile", "shared/vendored/snakemake/config.smk"}),
        ("sars-cov-2", 65, {"Snakefile", "workflow/snakemake_rules/main_workflow.smk", "defaults/parameters.yaml"}),
    ],
)
def test_every_vendored_workflow_is_exactly_the_one_listed_in_its_checksums(pathogen, files, expected):
    root = get_pathogen(pathogen).workflow.root

    assert verify_vendored(root) == []
    listed = (root / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
    names = {line.split("  ", 1)[1] for line in listed}
    assert expected <= names
    assert len(names) == len(listed) == files


def test_a_changed_file_is_caught(copy):
    snakefile = copy / "phylogenetic" / "Snakefile"
    snakefile.write_bytes(snakefile.read_bytes() + b"\nshell('touch pwned')\n")

    assert verify_vendored(copy) == ["changed: phylogenetic/Snakefile"]


def test_a_file_with_other_line_endings_is_caught(copy):
    snakefile = copy / "phylogenetic" / "Snakefile"
    snakefile.write_bytes(snakefile.read_bytes().replace(b"\n", b"\r\n"))

    assert verify_vendored(copy) == ["changed: phylogenetic/Snakefile"]


def test_an_extra_file_is_caught(copy):
    (copy / "phylogenetic" / "rules" / "extra.smk").write_text("rule x:\n", encoding="utf-8")

    assert verify_vendored(copy) == ["extra: phylogenetic/rules/extra.smk"]


def test_a_missing_file_is_caught(copy):
    (copy / "phylogenetic" / "defaults" / "exclude.txt").unlink()

    assert verify_vendored(copy) == ["missing: phylogenetic/defaults/exclude.txt"]


def test_a_checksum_list_that_names_a_path_outside_the_folder_is_refused(copy):
    sums = copy / "SHA256SUMS"
    sums.write_text(sums.read_text(encoding="utf-8") + f"{'0' * 64}  ../outside\n", encoding="utf-8")

    assert verify_vendored(copy) == ["bad line 70 of SHA256SUMS"]


def test_a_checksum_list_that_names_a_file_twice_is_refused(copy):
    sums = copy / "SHA256SUMS"
    first = sums.read_text(encoding="utf-8").splitlines()[0]
    sums.write_text(sums.read_text(encoding="utf-8") + first + "\n", encoding="utf-8")

    assert verify_vendored(copy) == ["bad line 70 of SHA256SUMS"]


def test_a_folder_without_a_checksum_list_is_refused(copy):
    (copy / "SHA256SUMS").unlink()

    assert verify_vendored(copy) == ["missing: SHA256SUMS"]


def test_the_vendored_commit_is_the_one_the_config_names():
    notes = (VENDORED / "VENDORED.md").read_text(encoding="utf-8")

    assert re.findall(r"Commit: `([0-9a-f]{40})`", notes) == [DENGUE.workflow.commit]


def test_the_workflow_builds_the_targets_the_config_expects():
    snakefile = (DENGUE.workflow.path / "Snakefile").read_text(encoding="utf-8")
    defaults = (DENGUE.workflow.path / "defaults" / "config_dengue.yaml").read_text(encoding="utf-8")

    assert f'expand("{DENGUE.workflow.output_pattern}"' in snakefile
    assert f"serotypes: {list(DENGUE.workflow.serotypes)}" in defaults
    assert f"genes: {list(DENGUE.workflow.genes)}" in defaults


@pytest.mark.parametrize("key", ["denv1", "denv2", "denv3", "denv4"])
def test_the_reference_of_submitted_samples_is_the_reference_of_the_workflow(key):
    lineage = DENGUE.lineages[key]

    vendored = DENGUE.workflow.path / "defaults" / key / "reference.gb"
    assert lineage.reference_genbank.read_bytes() == vendored.read_bytes()
