import hashlib
import shutil
from pathlib import Path

import pytest

from app.pathogens import get_lineage, get_pathogen
from app.pathogens.registry import PATHOGENS_DIR, PathogenConfigError, load_all, load_pathogen

DENGUE_DIR = PATHOGENS_DIR / "dengue"


@pytest.fixture
def config(tmp_path) -> Path:
    """Bản chép của cấu hình dengue trong một repo giả: `pathogens/dengue/` và một thư mục workflow có Snakefile."""
    # Thêm một thư mục có Snakefile nằm ngoài `vendor/`: ca "trỏ ra ngoài" không chỉ hỏng vì thiếu file.
    shutil.copytree(DENGUE_DIR, tmp_path / "pathogens" / "dengue")
    for workflow in (tmp_path / "vendor" / "nextstrain-dengue" / "phylogenetic", tmp_path / "elsewhere"):
        workflow.mkdir(parents=True)
        (workflow / "Snakefile").write_text("rule all:\n", encoding="utf-8")
    defaults = tmp_path / "vendor" / "nextstrain-dengue" / "phylogenetic" / "defaults"
    defaults.mkdir()
    (defaults / "exclude.txt").write_text("# Format: <accession>\nJF260983 # sylvatic\n", encoding="utf-8")
    return tmp_path / "pathogens" / "dengue" / "pathogen.toml"


def edit(path: Path, old: str, new: str) -> None:
    text = path.read_text(encoding="utf-8")
    assert text.count(old) >= 1, old
    path.write_text(text.replace(old, new, 1), encoding="utf-8")


def load(path: Path):
    return load_pathogen(path, repo_root=path.parents[2])


# --- Cấu hình thật ---


def test_the_dengue_config_has_four_lineages_for_submitted_samples_with_the_values_used_so_far():
    dengue = get_pathogen("dengue")

    assert (dengue.id, dengue.name_vi, dengue.name_en) == ("dengue", "Sốt xuất huyết Dengue", "Dengue virus")
    assert list(dengue.lineages) == ["denv1", "denv2", "denv3", "denv4"]
    for key, lineage in dengue.lineages.items():
        assert (lineage.pathogen, lineage.key, lineage.title) == ("dengue", key, f"Dengue virus {key[-1]}")
        assert (lineage.min_valid_nt, lineage.max_divergence) == (10_000, 0.25)
        assert lineage.reference_fasta == DENGUE_DIR / key / "reference.fasta"
        assert lineage.reference_genbank == DENGUE_DIR / key / "reference.gb"
        assert lineage.annotation == DENGUE_DIR / key / "genome_annotation.gff3"
        assert lineage.nextclade_alignment_args == (
            "--penalty-gap-open=8",
            "--penalty-gap-open-in-frame=12",
            "--penalty-gap-open-out-of-frame=14",
            "--gap-alignment-side=left",
            "--min-seed-cover=0.1",
            "--min-length=1000",
        )
    assert get_lineage("dengue", "denv3") is dengue.lineages["denv3"]


def test_the_dengue_config_has_one_dataset_for_each_target_of_the_workflow():
    dengue = get_pathogen("dengue")

    targets = {(dataset.serotype, dataset.gene): dataset for dataset in dengue.datasets}
    assert set(targets) == {(s, g) for s in ("all", "denv1", "denv2", "denv3", "denv4") for g in ("genome", "E")}
    assert len(dengue.datasets) == 10
    for (serotype, gene), dataset in targets.items():
        suffix = "" if gene == "genome" else "-e"
        assert dataset.slug == f"dengue-{serotype}{suffix}"
        assert dataset.min_length == (5000 if gene == "genome" else 1000)
        assert (dataset.max_samples, dataset.min_context_share, dataset.interval_hours) == (2000, 0.25, 24)
        assert dataset.title_vi.endswith(": Việt Nam và bối cảnh thế giới")
        assert dataset.title_en.endswith(": Viet Nam and global context")
    # Slug của cây genome một serotype giữ như trước, để link cũ còn dùng được.
    assert targets[("denv1", "genome")].title_vi == "Dengue virus 1: Việt Nam và bối cảnh thế giới"


def test_the_dengue_config_points_at_the_vendored_workflow_and_the_ingested_genbank_files():
    dengue = get_pathogen("dengue")

    assert dengue.workflow.path == PATHOGENS_DIR.parents[2] / "vendor" / "nextstrain-dengue" / "phylogenetic"
    assert dengue.workflow.commit == "f6bb8a3a854a61eab6a42b0c53bf4f93b9aa1e55"
    assert dengue.workflow.output_pattern == "auspice/dengue_{serotype}_{gene}.json"
    assert dengue.workflow.frequencies_pattern == "auspice/dengue_{serotype}_{gene}_tip-frequencies.json"
    assert dengue.workflow.lineage_column == "serotype_genbank"
    assert dengue.workflow.serotypes == ("all", "denv1", "denv2", "denv3", "denv4")
    assert dengue.workflow.genes == ("genome", "E")
    assert dengue.source.metadata_url == "https://data.nextstrain.org/files/workflows/dengue/metadata_all.tsv.zst"
    assert dengue.source.sequences_url == "https://data.nextstrain.org/files/workflows/dengue/sequences_all.fasta.zst"
    assert {"accession", "date", "country", "serotype_genbank"} <= set(dengue.source.required_columns)
    assert dengue.min_gene_coverage == 0.9
    assert dengue.config_sha256 == hashlib.sha256((DENGUE_DIR / "pathogen.toml").read_bytes()).hexdigest()


def test_the_exclude_lists_of_the_workflow_and_of_this_system_are_read_as_accessions():
    excluded = get_pathogen("dengue").excluded_accessions

    # `exclude.txt` của workflow: "<accession> # <chú thích>"; dòng chú thích và dòng trống bị bỏ.
    assert {"JF260983", "HE795086", "GU131762"} <= excluded
    assert not any(" " in accession or "#" in accession for accession in excluded)
    assert len(excluded) > 900


def test_comments_blank_lines_and_spaces_in_an_exclude_list_are_ignored(config):
    (config.parent / "exclude_vn.txt").write_text(
        "# Danh sách loại của hệ thống này\n\n  OQ000001  \nOQ000002 # bản trùng\n\t\n", encoding="utf-8"
    )

    excluded = load(config).excluded_accessions

    assert {"OQ000001", "OQ000002"} <= excluded
    assert "" not in excluded


@pytest.mark.parametrize(("pathogen", "key"), [("zika", "denv1"), ("dengue", "denv5"), ("dengue", "all")])
def test_an_unknown_lineage_is_a_key_error(pathogen, key):
    # "all" là một serotype của workflow, không phải một reference để gióng mẫu nộp.
    with pytest.raises(KeyError):
        get_lineage(pathogen, key)


def test_an_unknown_pathogen_is_a_key_error():
    with pytest.raises(KeyError):
        get_pathogen("measles")


# --- Kiểm cấu hình ---


def test_a_copy_of_the_dengue_config_loads(config):
    pathogen = load(config)

    assert len(pathogen.datasets) == 10
    assert pathogen.lineages["denv1"].reference_fasta == config.parent / "denv1" / "reference.fasta"


def test_a_dataset_without_a_schedule_is_allowed(config):
    edit(config, "interval_hours = 24\n", "")

    assert load(config).datasets[0].interval_hours is None


DENV1_FASTA = 'reference_fasta = "denv1/reference.fasta"'
FIRST_DATASET_SLUG = 'slug = "dengue-all"\n'

BROKEN = [
    # (chuỗi cũ, chuỗi mới, trường phải được nêu trong lỗi)
    ('name_en = "Dengue virus"', 'name_en = "Dengue virus"\ncolour = "red"', "colour"),
    ('name_en = "Dengue virus"\n', "", "name_en"),
    ('id = "dengue"', 'id = "zika"', "id"),
    ('id = "dengue"', 'id = "Dengue"', "id"),
    (
        "https://data.nextstrain.org/files/workflows/dengue/metadata_all",
        "http://example.org/metadata_all",
        "metadata_url",
    ),
    ('sequences_url = "https://', 'sequences_url = "file:///etc/', "sequences_url"),
    (
        'required_columns = [\n    "accession",',
        'required_columns = [\n    "accession", "accession",',
        "required_columns",
    ),
    ('known_columns = [\n    "accession_version",', 'known_columns = [\n    "length",', "known_columns"),
    ('known_columns = [\n    "accession_version",', 'known_columns = [\n    "host",', "known_columns"),
    ('path = "vendor/nextstrain-dengue/phylogenetic"', 'path = "backend/app"', "workflow.path"),
    ('path = "vendor/nextstrain-dengue/phylogenetic"', 'path = "elsewhere"', "workflow.path"),
    ('path = "vendor/nextstrain-dengue/phylogenetic"', 'path = "vendor"', "workflow.path"),
    ('path = "vendor/nextstrain-dengue/phylogenetic"', 'path = "vendor/nextstrain-dengue"', "workflow.path"),
    ('path = "vendor/nextstrain-dengue/phylogenetic"', 'path = "vendor/../../outside"', "workflow.path"),
    ('commit = "f6bb8a3a854a61eab6a42b0c53bf4f93b9aa1e55"', 'commit = "f6bb8a3"', "commit"),
    (
        'commit = "f6bb8a3a854a61eab6a42b0c53bf4f93b9aa1e55"',
        'commit = "F6BB8A3A854A61EAB6A42B0C53BF4F93B9AA1E55"',
        "commit",
    ),
    ('"auspice/dengue_{serotype}_{gene}.json"', '"auspice/dengue_{serotype}.json"', "output_pattern"),
    ('"auspice/dengue_{serotype}_{gene}.json"', '"auspice/{x}_{serotype}_{gene}.json"', "output_pattern"),
    ('genes = ["genome", "E"]', "genes = []", "genes"),
    ('"auspice/dengue_{serotype}_{gene}_tip-frequencies.json"', '"auspice/{serotype}.json"', "frequencies_pattern"),
    ('exclude = "defaults/exclude.txt"', 'exclude = "defaults/missing.txt"', "workflow.exclude"),
    ('exclude = "defaults/exclude.txt"', 'exclude = "../../../outside.txt"', "workflow.exclude"),
    ('extra_exclude = "exclude_vn.txt"', 'extra_exclude = "missing.txt"', "selection.extra_exclude"),
    ("min_gene_coverage = 0.9", "min_gene_coverage = 1.5", "min_gene_coverage"),
    ('key = "denv1"', 'key = "denv5"', "denv5"),
    ('key = "denv1"', 'key = "denv2"', "denv2"),
    (DENV1_FASTA, 'reference_fasta = "denv1/missing.fasta"', "reference_fasta"),
    (DENV1_FASTA, 'reference_fasta = "../../dengue/denv1/reference.fasta"', "reference_fasta"),
    (DENV1_FASTA, 'reference_fasta = "../../elsewhere/Snakefile"', "reference_fasta"),
    (DENV1_FASTA, 'reference_fasta = "/etc/hostname"', "reference_fasta"),
    ('annotation = "denv1/genome_annotation.gff3"', 'annotation = "denv1"', "annotation"),
    ("min_valid_nt = 10000", "min_valid_nt = 0", "min_valid_nt"),
    ("min_valid_nt = 10000", 'min_valid_nt = "10000"', "min_valid_nt"),
    ("max_divergence = 0.25", "max_divergence = 1.5", "max_divergence"),
    ("max_divergence = 0.25", "max_divergence = 0", "max_divergence"),
    ('"--min-length=1000",\n]', '"--min-length=1000",\n  3,\n]', "nextclade_args"),
    (FIRST_DATASET_SLUG, 'slug = "dengue-all-e"\n', "dengue-all-e"),
    (FIRST_DATASET_SLUG, 'slug = "Dengue_All"\n', "slug"),
    (FIRST_DATASET_SLUG, f'slug = "{"d" * 61}"\n', "slug"),
    ('serotype = "all"', 'serotype = "denv9"', "serotype"),
    ('gene = "E"', 'gene = "NS1"', "gene"),
    ('gene = "E"', 'gene = "genome"', "gene"),
    ("min_length = 5000", "min_length = 0", "min_length"),
    ("max_samples = 2000", "max_samples = 0", "max_samples"),
    ("min_context_share = 0.25", "min_context_share = 1.0", "min_context_share"),
    ("min_context_share = 0.25", "min_context_share = -0.1", "min_context_share"),
    ("interval_hours = 24", "interval_hours = 0", "interval_hours"),
    ("interval_hours = 24", "interval_hours = 8761", "interval_hours"),
    ('title_vi = "Dengue, cả bốn serotype', f'title_vi = "{"x" * 200}', "title_vi"),
    ("[[datasets]]", "[[datasets]", "pathogen.toml"),
]


@pytest.mark.parametrize(
    ("old", "new", "field"), BROKEN, ids=[f"{index}-{case[2]}" for index, case in enumerate(BROKEN)]
)
def test_a_broken_config_is_refused_with_the_file_and_the_field_in_the_message(config, old, new, field):
    edit(config, old, new)

    with pytest.raises(PathogenConfigError) as refused:
        load(config)

    message = str(refused.value)
    assert str(config) in message
    assert field in message


def test_every_config_is_read_at_once_and_one_broken_file_stops_the_start(config):
    assert list(load_all(config.parents[1], repo_root=config.parents[2])) == ["dengue"]

    edit(config, "max_samples = 2000", "max_samples = -1")

    with pytest.raises(PathogenConfigError, match="max_samples"):
        load_all(config.parents[1], repo_root=config.parents[2])
