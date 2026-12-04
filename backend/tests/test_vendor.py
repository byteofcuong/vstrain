import re
import shutil
import subprocess
from pathlib import Path

import pytest

from app.pathogens import get_pathogen
from app.pathogens.vendor import verify_vendored
from app.submissions.kinds import genome_min_length, submission_min_length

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
        (
            "rsv",
            89,
            {
                "Snakefile",
                "config/configfile.yaml",
                "workflow/snakemake_rules/core.smk",
                # Rule `rename_and_ready_for_nextclade` đọc file này; phần còn lại của `nextclade/` không được chép.
                "nextclade/config/pathogen.json",
            },
        ),
    ],
)
def test_every_vendored_workflow_is_exactly_the_one_listed_in_its_checksums(pathogen, files, expected):
    root = get_pathogen(pathogen).workflow.root

    assert verify_vendored(root) == []
    listed = (root / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
    names = {line.split("  ", 1)[1] for line in listed}
    assert expected <= names
    assert len(names) == len(listed) == files


def test_the_vendored_genotype_datasets_are_exactly_the_ones_listed_and_a_changed_byte_is_caught(tmp_path):
    # Phase 72, G5: dataset genotype Nextclade của dengue, một thư mục mỗi serotype.
    root = DENGUE.genotype.root
    assert verify_vendored(root) == []
    names = {line.split("  ", 1)[1] for line in (root / "SHA256SUMS").read_text(encoding="utf-8").splitlines()}
    for key in ("denv1", "denv2", "denv3", "denv4"):
        assert {f"{key}/pathogen.json", f"{key}/tree.json", f"{key}/reference.fasta"} <= names
    assert len(names) == 28

    target = tmp_path / "nextclade-dengue"
    shutil.copytree(root, target)
    tree = target / "denv2" / "tree.json"
    data = bytearray(tree.read_bytes())
    data[len(data) // 2] ^= 0x01
    tree.write_bytes(bytes(data))

    assert verify_vendored(target) == ["changed: denv2/tree.json"]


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


# --- Ngưỡng và reference của mẫu nộp theo đúng workflow (Phase 54) ---


def test_the_length_thresholds_are_the_filter_min_length_of_the_workflow():
    yaml = pytest.importorskip("yaml")  # có trong image worker
    config = yaml.safe_load((DENGUE.workflow.path / "defaults" / "config_dengue.yaml").read_text(encoding="utf-8"))
    min_length = config["filter"]["min_length"]

    assert {(dataset.gene, dataset.min_length) for dataset in DENGUE.datasets} == set(min_length.items())
    assert (submission_min_length(DENGUE), genome_min_length(DENGUE)) == (min_length["E"], min_length["genome"])
    assert (submission_min_length(DENGUE), genome_min_length(DENGUE)) == (1000, 5000)


def test_the_e_gene_placement_arguments_are_those_of_the_rule_that_cuts_the_e_gene():
    rules = (DENGUE.workflow.path / "rules" / "prepare_sequences_E.smk").read_text(encoding="utf-8")
    rule = rules[rules.index("rule align_and_extract_E:") :]
    seed_cover = re.search(r"--min-seed-cover (\S+)", rule).group(1)
    min_length = re.search(r"min_length = (\d+)", rule).group(1)
    assert "--min-length {params.min_length}" in rule

    for lineage in DENGUE.lineages.values():
        assert lineage.reference("E").nextclade_alignment_args == (
            f"--min-seed-cover={seed_cover}",
            f"--min-length={min_length}",
        )


def _bio_python() -> str:
    """Python của image `nextstrain/base` (có Biopython): trình thông dịch chạy `augur`."""
    augur = shutil.which("augur")
    if augur is None:
        pytest.skip("augur is only in the worker image")
    with open(augur, encoding="utf-8") as handle:
        return handle.readline().removeprefix("#!").strip()


@pytest.mark.tools
def test_the_committed_e_gene_references_are_what_the_script_of_the_workflow_writes(tmp_path):
    script = Path(__file__).parents[1] / "scripts" / "gene_reference.py"
    subprocess.run([_bio_python(), str(script), "--out", str(tmp_path)], check=True, capture_output=True)

    for key, lineage in DENGUE.lineages.items():
        gene = lineage.reference("E")
        for committed in (gene.reference_fasta, gene.reference_genbank, gene.annotation):
            assert (tmp_path / key / "E" / committed.name).read_bytes() == committed.read_bytes(), committed
