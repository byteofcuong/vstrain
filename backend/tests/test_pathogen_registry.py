import json
import shutil
from pathlib import Path

import pytest

from app.pathogens import get_lineage, get_pathogen
from app.pathogens.registry import PATHOGENS, PATHOGENS_DIR, PathogenConfigError, load_all, load_pathogen

# Ngưỡng "vị trí không chắc" của cây gen E dengue (Phase 55, pathogen.toml).
E_THRESHOLD = 8

DENGUE_DIR = PATHOGENS_DIR / "dengue"
GLOBAL_URL = 'global_tree_url = "https://nextstrain.org/dengue"'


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
    # Dataset genotype đã chép (Phase 72): một thư mục có `SHA256SUMS`, mỗi lineage một dataset.
    genotype = tmp_path / "vendor" / "nextclade-dengue"
    for key in ("denv1", "denv2", "denv3", "denv4"):
        (genotype / key).mkdir(parents=True)
        (genotype / key / "pathogen.json").write_text("{}", encoding="utf-8")
    (genotype / "SHA256SUMS").write_text("", encoding="utf-8")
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
        assert lineage.max_divergence == 0.25
        assert not hasattr(lineage, "min_valid_nt")  # ngưỡng riêng 10.000 nt đã bỏ (Phase 54)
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


def test_each_dengue_lineage_has_an_e_gene_reference_where_the_convention_says():
    for key, lineage in get_pathogen("dengue").lineages.items():
        assert list(lineage.genes) == ["E"]
        gene = lineage.reference("E")
        folder = DENGUE_DIR / key / "E"
        assert (gene.gene, gene.reference_fasta, gene.reference_genbank, gene.annotation) == (
            "E",
            folder / "reference.fasta",
            folder / "reference.gb",
            folder / "annotation.gff3",
        )
        # Tham số của rule `align_and_extract_E` (so với rule của workflow ở test của bộ worker).
        assert gene.nextclade_alignment_args == ("--min-seed-cover=0.01", "--min-length=1000")
        genome = lineage.reference("genome")
        assert (genome.reference_fasta, genome.annotation, genome.nextclade_alignment_args) == (
            lineage.reference_fasta,
            lineage.annotation,
            lineage.nextclade_alignment_args,
        )
        assert genome.reference_length == lineage.reference_length
        with pytest.raises(KeyError):
            lineage.reference("NS1")


def test_every_dengue_tree_places_with_the_qc_of_the_nextclade_dataset_and_has_its_own_threshold():
    # Phase 55: dataset Nextclade dengue (nextclade/datasets/denvN/pathogen.json) chỉ bật hai quy tắc này.
    for lineage in get_pathogen("dengue").lineages.values():
        for gene in ("genome", "E"):
            assert json.loads(lineage.reference(gene).qc_json) == {
                "frameShifts": {"enabled": True},
                "stopCodons": {"enabled": True},
            }
        assert lineage.reference("genome").uncertain_branch_substitutions == 60
        assert lineage.reference("E").uncertain_branch_substitutions == E_THRESHOLD
    # Mầm bệnh không gắn tạm thì không có QC.
    assert get_pathogen("measles").lineages == {}


def test_the_e_gene_reference_is_the_e_cds_of_the_genome_reference():
    for lineage in get_pathogen("dengue").lineages.values():
        genome = "".join(lineage.reference_fasta.read_text(encoding="ascii").splitlines()[1:])
        gene = lineage.reference("E")
        e_gene = "".join(gene.reference_fasta.read_text(encoding="ascii").splitlines()[1:])
        # Toạ độ theo CDS E của file GenBank, như `newreference.py` của workflow cắt.
        start, end = _genbank_cds(lineage.reference_genbank, "E")
        assert e_gene == genome[start - 1 : end]
        assert gene.reference_length == end - start + 1 == len(e_gene)
        assert _cds(gene.annotation, "E") == (1, len(e_gene))
    assert get_pathogen("dengue").lineages["denv3"].reference("E").reference_length == 1479


def test_the_genome_annotation_has_the_genes_of_the_genbank_reference():
    # Độ phủ gen E của mẫu nộp được tính trên bản dịch theo annotation này; ingest của Nextstrain cho ra đúng toạ độ
    # của RefSeq (đo ở `specs/SPEC-gen-e.md`). File chép từ dataset Nextclade ghi E của DENV3 là 935..2419, RefSeq
    # ghi 935..2413; Phase 54 sửa theo RefSeq.
    for lineage in get_pathogen("dengue").lineages.values():
        annotated = set()
        for line in lineage.annotation.read_text(encoding="ascii").splitlines():
            cells = line.split("\t")
            if len(cells) == 9:
                name = cells[8].split("gene=", 1)[1].split(";", 1)[0]
                annotated.add((name, int(cells[3]), int(cells[4])))
        names = {name for name, _, _ in annotated}
        assert annotated == {(name, *_genbank_cds(lineage.reference_genbank, name)) for name in names}, lineage.key
        assert len(names) == 12


def _genbank_cds(genbank: Path, name: str) -> tuple[int, int]:
    """Toạ độ CDS mang `/gene="name"` trong bảng FEATURES (mỗi feature: một dòng vị trí rồi các dòng qualifier)."""
    lines = genbank.read_text(encoding="ascii").splitlines()
    for index, line in enumerate(lines):
        if not line.startswith("     CDS "):
            continue
        qualifiers = []
        for following in lines[index + 1 :]:
            if not following.startswith(" " * 21):
                break
            qualifiers.append(following.strip())
        if f'/gene="{name}"' in qualifiers:
            start, end = line.split()[1].split("..")
            return int(start), int(end)
    raise AssertionError(f"no {name} in {genbank}")


def _cds(annotation: Path, name: str) -> tuple[int, int]:
    for line in annotation.read_text(encoding="ascii").splitlines():
        cells = line.split("\t")
        if len(cells) == 9 and f"gene={name};" in cells[8]:
            return int(cells[3]), int(cells[4])
    raise AssertionError(f"no {name} in {annotation}")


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
    # Mặc định theo kiểu workflow; file của dengue không ghi trường này (hash đầu vào gồm hash của file).
    assert dengue.workflow.repository == "nextstrain/dengue"
    assert dengue.workflow.output_pattern == "auspice/dengue_{serotype}_{gene}.json"
    assert dengue.workflow.frequencies_pattern == "auspice/dengue_{serotype}_{gene}_tip-frequencies.json"
    assert dengue.workflow.lineage_column == "serotype_genbank"
    assert dengue.workflow.serotypes == ("all", "denv1", "denv2", "denv3", "denv4")
    assert dengue.workflow.genes == ("genome", "E")
    assert dengue.source.metadata_url == "https://data.nextstrain.org/files/workflows/dengue/metadata_all.tsv.zst"
    assert dengue.source.sequences_url == "https://data.nextstrain.org/files/workflows/dengue/sequences_all.fasta.zst"
    assert {"accession", "date", "country", "serotype_genbank"} <= set(dengue.source.required_columns)
    assert dengue.min_gene_coverage == 0.9
    assert len(dengue.config_sha256) == 64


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
        get_pathogen("zika")


def test_the_measles_config_builds_the_n450_tree_with_the_vendored_workflow():
    measles = get_pathogen("measles")

    assert (measles.id, measles.name_vi, measles.name_en) == ("measles", "Sởi", "Measles virus")
    assert measles.workflow.kind == "measles"
    assert measles.workflow.path == PATHOGENS_DIR.parents[2] / "vendor" / "nextstrain-measles" / "phylogenetic"
    assert measles.workflow.root == PATHOGENS_DIR.parents[2] / "vendor" / "nextstrain-measles"
    assert measles.workflow.commit == "309d337318f431cf0fef589b8699228ac9c82198"
    assert measles.workflow.repository == "nextstrain/measles"
    assert measles.workflow.output_pattern.format(serotype="global", gene="N450") == "auspice/measles_N450_global.json"
    assert measles.workflow.lineage_column is None
    assert measles.source.metadata_url == "https://data.nextstrain.org/files/workflows/measles/metadata.tsv.zst"
    assert measles.source.columns["accession"] == "accession"
    assert (measles.source.interval_days, measles.source.prefilter) == (1, None)
    # Không nhận mẫu nộp; không lọc theo độ phủ gen; danh sách loại của workflow khoá theo mã Pathoplexus.
    assert (measles.lineages, measles.min_gene_coverage) == ({}, None)
    assert "PP_003NB5Z" in measles.excluded_accessions
    # Phase 70 (#6): danh sách luôn giữ của upstream (`include_strains_N450.txt`), đọc như danh sách loại.
    listed = measles.workflow.path / "defaults" / "include_strains_N450.txt"
    lines = [line.split("#", 1)[0].strip() for line in listed.read_text(encoding="utf-8").splitlines()]
    assert measles.included_accessions == frozenset(line for line in lines if line)
    assert len(measles.included_accessions) == 34
    assert not measles.included_accessions & measles.excluded_accessions
    assert measles.workflow.include == "defaults/include_strains_N450.txt"
    assert get_pathogen("dengue").included_accessions == frozenset()
    assert measles.excluded_names == frozenset()
    (dataset,) = measles.datasets
    assert (dataset.slug, dataset.serotype, dataset.gene, dataset.min_length) == ("measles-n450", "global", "N450", 400)


def test_the_sars_cov_2_config_prefilters_the_open_data_and_builds_one_vietnam_tree():
    covid = get_pathogen("sars-cov-2")

    assert covid.workflow.kind == "ncov"
    # Snakefile của ncov nằm ở gốc bản chép.
    assert covid.workflow.path == covid.workflow.root == PATHOGENS_DIR.parents[2] / "vendor" / "nextstrain-ncov"
    assert covid.workflow.output_pattern.format(serotype="vietnam", gene="genome") == "auspice/ncov_vietnam.json"
    assert covid.workflow.repository == "nextstrain/ncov"
    assert covid.source.columns["accession"] == "genbank_accession"
    assert covid.source.columns["strain"] == "strain"
    assert covid.source.interval_days == 7
    assert covid.source.sequence_id == "strain"
    # Danh sách loại của ncov so với tên mẫu, nên accession của chính gốc cây (MN908947) không bị loại.
    assert "MN908947" not in covid.excluded_accessions
    assert covid.source.prefilter.home_country == "Vietnam"
    # Kho ứng viên bối cảnh lấy đều theo (nước, tháng) từ chính tập mở (Phase 63), không từ tập `open/asia`.
    assert (covid.source.prefilter.context_pool, covid.source.prefilter.min_length) == (25000, 27000)
    assert covid.source.prefilter.include_strains == ("Wuhan-Hu-1/2019",)
    # Webapp đưa cả kho cho workflow, workflow chọn bối cảnh theo proximity. Kho 25.000 từ Phase 70 (#16).
    assert covid.context_candidates == 25000
    assert get_pathogen("dengue").context_candidates is None
    assert covid.require_full_date is True
    assert covid.always_include == ("Wuhan-Hu-1/2019",)
    # Danh sách loại của ncov khoá theo tên mẫu: đọc thành cả hai tập.
    assert {"HKU-SZ-002a_2020", "MN908947"} <= covid.excluded_names
    (dataset,) = covid.datasets
    assert (dataset.slug, dataset.min_length, dataset.max_samples, dataset.interval_hours) == (
        "sars-cov-2-vietnam",
        27000,
        3000,
        168,
    )


def test_dengue_keeps_its_defaults_for_the_new_fields():
    dengue = get_pathogen("dengue")

    assert dengue.workflow.kind == "dengue"
    assert dengue.workflow.root == dengue.workflow.path.parent
    assert dengue.source.columns["accession"] == "accession"
    assert (dengue.source.interval_days, dengue.source.prefilter) == (1, None)
    assert (dengue.require_full_date, dengue.always_include, dengue.excluded_names) == (False, (), frozenset())


def test_the_dengue_config_file_is_unchanged_so_its_trees_are_not_rebuilt():
    # Hash đầu vào của mọi dataset gồm hash của cấu hình: đổi một trường mà cây đọc là dựng lại cả mười cây (khoảng 90
    # phút). Cố ý đổi thì cập nhật hash này, và ghi lý do vào đặc tả. Trường chỉ để hiển thị hay chỉ dùng cho mẫu nộp
    # không làm đổi hash (test ở dưới). Đổi lần gần nhất ở Phase 70: `min_gene_coverage` ra khỏi hash (#15), trường mới
    # `workflow.include` (#6); R3 dựng lại cả mười cây.
    assert get_pathogen("dengue").config_sha256 == "0b17adc203f8c7903070ffea79a2afb16c3ea1e7d1ab47a46e68b3beabc6a005"


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ('name_vi = "Sốt xuất huyết Dengue"', 'name_vi = "Sốt xuất huyết"'),
        ('name_en = "Dengue virus"', 'name_en = "Dengue"'),
        ('title_vi = "Dengue, cả bốn serotype: Việt Nam và bối cảnh thế giới"', 'title_vi = "Dengue"'),
        ('title_en = "Dengue, all serotypes: Viet Nam and global context"', 'title_en = "Dengue"'),
        ('title = "Dengue virus 1"', 'title = "DENV-1"'),
        ("max_divergence = 0.25", "max_divergence = 0.3"),
        ('"--min-length=1000",', '"--min-length=900",'),
        ('"--min-seed-cover=0.01"', '"--min-seed-cover=0.02"'),
        ("# Cấu hình mầm bệnh dengue.", "# Một chú thích khác."),
        ('url_path = "/dengue/all/genome"', 'url_path = "/dengue/tat-ca/genome"'),
        ('url_path = "/dengue/all/genome"', 'url_path = "/dengue/all/genome"\nold_url_paths = ["/dengue/cu/a"]'),
        ('id = "dengue"\n', 'id    =    "dengue"\n\n'),
        # Cách trình bày (Phase 62b).
        ('default_axis = "div"', 'default_axis = "time"'),
        ('date_caveat = "shared_clock"', 'date_caveat = "short_segment"'),
        ('date_caveat = "shared_clock"\n', ""),
        (GLOBAL_URL, 'global_tree_url = "https://nextstrain.org/dengue/denv1"'),
        # Phase 70 (#15): ngưỡng độ phủ gen chỉ còn ở cửa nộp, cây không đọc nó.
        ("min_gene_coverage = 0.9", "min_gene_coverage = 0.8"),
        # Phase 72: genotype của mẫu nộp; cây đọc ô của mẫu (hash đầu vào), không đọc cấu hình này.
        ("columns = { genotype_nextclade", 'columns = { x = "^(.)", genotype_nextclade'),
        ('lineage_column = "major_lineage"', 'lineage_column = "minor_lineage"'),
        # Phase 78 (#14): mô tả hiện trên thẻ của trang danh sách, cây không đọc nó.
        ('description_vi = "', 'description_vi = "Mot cau khac. '),
        ('description_en = "', 'description_en = "Another line. '),
    ],
    ids=[
        "name_vi",
        "name_en",
        "title_vi",
        "title_en",
        "lineage title",
        "max_divergence",
        "nextclade_args",
        "gene nextclade_args",
        "comment",
        "url_path",
        "old_url_paths",
        "spacing",
        "default_axis",
        "date_caveat",
        "date_caveat removed",
        "global_tree_url",
        "min_gene_coverage",
        "genotype columns",
        "signals lineage_column",
        "description_vi",
        "description_en",
    ],
)
def test_fields_only_for_display_or_for_submitted_samples_do_not_change_the_config_hash(config, old, new):
    # M10 (Phase 52): trường không đổi cây thì không làm dựng lại mười cây.
    before = load(config).config_sha256
    edit(config, old, new)

    assert load(config).config_sha256 == before


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ('commit = "f6bb8a3a854a61eab6a42b0c53bf4f93b9aa1e55"', 'commit = "0000000000000000000000000000000000000000"'),
        ("max_samples = 2000", "max_samples = 1500"),
        ("min_context_share = 0.25", "min_context_share = 0.3"),
        ('lineage_column = "serotype_genbank"', 'lineage_column = "serotype"'),
    ],
    ids=["workflow commit", "max_samples", "min_context_share", "lineage_column"],
)
def test_fields_the_trees_read_change_the_config_hash(config, old, new):
    before = load(config).config_sha256
    edit(config, old, new)

    assert load(config).config_sha256 != before


def test_trees_whose_dates_are_weak_open_on_divergence_and_say_why():
    # W1 (Phase 62b): cây gộp bốn serotype dùng chung một đồng hồ; cây sởi N450 ước lượng đồng hồ trên 450 nt.
    datasets = {dataset.slug: dataset for pathogen in PATHOGENS.values() for dataset in pathogen.datasets}
    shown = {slug: (dataset.default_axis, dataset.date_caveat) for slug, dataset in datasets.items()}

    assert shown.pop("dengue-all") == ("div", "shared_clock")
    assert shown.pop("dengue-all-e") == ("div", "shared_clock")
    assert shown.pop("measles-n450") == ("div", "short_segment")
    # Phase 78: cây RSV cũng là một đoạn gen, đồng hồ ước lượng trên chính nó.
    assert shown.pop("rsv-a-g") == ("div", "short_segment")
    assert set(shown.values()) == {("time", None)}


def test_each_pathogen_points_at_the_global_tree_of_nextstrain():
    assert {pathogen.id: pathogen.global_tree_url for pathogen in PATHOGENS.values()} == {
        "dengue": "https://nextstrain.org/dengue",
        "measles": "https://nextstrain.org/measles",
        "rsv": "https://nextstrain.org/rsv/a/G/all-time",
        "sars-cov-2": "https://nextstrain.org/ncov/open/global/6m",
    }


def test_every_pathogen_describes_itself_in_both_languages_for_the_catalogue():
    # R2, R4 (Phase 78, #14): thẻ của trang danh sách nói mầm bệnh là gì và cây này không trả lời được gì.
    for pathogen in PATHOGENS.values():
        for text in (pathogen.description_vi, pathogen.description_en):
            assert 40 <= len(text) <= 400, pathogen.id
            assert text.strip() == text and "\n" not in text, pathogen.id
    assert "2015" in get_pathogen("rsv").description_vi
    assert "2015" in get_pathogen("rsv").description_en


def test_the_rsv_config_builds_the_g_gene_tree_of_subtype_a_with_the_vendored_workflow():
    rsv = get_pathogen("rsv")
    vendored = PATHOGENS_DIR.parents[2] / "vendor" / "nextstrain-rsv"

    assert (rsv.id, rsv.name_vi, rsv.name_en) == ("rsv", "RSV", "Respiratory syncytial virus")
    assert rsv.workflow.kind == "rsv"
    # Snakefile nằm ở gốc bản chép, như ncov.
    assert rsv.workflow.path == vendored
    assert rsv.workflow.root == vendored
    assert rsv.workflow.commit == "7d91d8fd0ff98d3a33ad8191a8ad712d05904e58"
    assert rsv.workflow.repository == "nextstrain/rsv"
    assert rsv.workflow.output_pattern.format(serotype="a", gene="G") == "auspice/rsv_a_G_all-time.json"
    assert rsv.source.metadata_url == "https://data.nextstrain.org/files/workflows/rsv/a/metadata.tsv.gz"
    assert rsv.source.sequences_url == "https://data.nextstrain.org/files/workflows/rsv/a/sequences.fasta.xz"
    # Tên cột của nguồn RSV có dấu chấm (`qc.overallStatus`), và nó phải đọc được.
    assert "qc.overallStatus" in rsv.source.known_columns
    assert (rsv.source.interval_days, rsv.source.prefilter) == (1, None)
    # Không nhận mẫu nộp; không lọc theo độ phủ gen.
    assert (rsv.lineages, rsv.min_gene_coverage) == ({}, None)
    assert rsv.workflow.include is None
    assert rsv.excluded_names == frozenset()
    assert rsv.excluded_accessions  # `config/outliers_ppx.txt` của upstream, khoá theo mã Pathoplexus
    (dataset,) = rsv.datasets
    assert (dataset.slug, dataset.serotype, dataset.gene, dataset.min_length) == ("rsv-a-g", "a", "G", 600)
    assert (dataset.url_path, dataset.default_axis, dataset.date_caveat) == ("/rsv/a/g", "div", "short_segment")
    assert (rsv.lineage_column, rsv.workflow.lineage_column) == ("clade", None)


def test_a_tree_without_display_fields_opens_on_time_with_no_caveat(config):
    edit(config, 'default_axis = "div"\n', "")
    edit(config, 'date_caveat = "shared_clock"\n', "")
    edit(config, GLOBAL_URL + "\n", "")

    pathogen = load(config)

    first = pathogen.datasets[0]
    assert (first.slug, first.default_axis, first.date_caveat, pathogen.global_tree_url) == (
        "dengue-all",
        "time",
        None,
        None,
    )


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
ALL_PATH = 'url_path = "/dengue/all/genome"'
GENOTYPE_DIR = 'datasets = "vendor/nextclade-dengue"'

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
    # Phase 78: registry không biết danh sách kiểu workflow nữa, chỉ dạng của tên; kiểu không có adapter bị
    # `check_workflows()` bắt lúc khởi động (`test_build_workflow.py`).
    ("[workflow]\n", '[workflow]\nkind = "zika virus"\n', "kind"),
    ("[workflow]\n", '[workflow]\nroot = "vendor"\n', "workflow.root"),
    ("[workflow]\n", '[workflow]\nroot = "backend"\n', "workflow.root"),
    ("[workflow]\n", '[workflow]\nroot = "vendor/other"\n', "workflow.root"),
    ("[workflow]\n", '[workflow]\nrepository = "https://github.com/x"\n', "repository"),
    ("[workflow]\n", '[workflow]\nrepository = "nextstrain"\n', "repository"),
    # Phase 79: bộ dữ liệu Nextclade ghim theo tag; file ra phải nằm trong thư mục chạy của workflow.
    (
        "[workflow]\n",
        '[workflow]\nnextclade = [{ name = "x", tag = "latest", output = "data/x.zip" }]\n',
        "tag",
    ),
    (
        "[workflow]\n",
        '[workflow]\nnextclade = [{ name = "x", tag = "2026-10-28--15-04-26Z", output = "../x.zip" }]\n',
        "workflow.nextclade",
    ),
    (
        "[workflow]\n",
        '[workflow]\nnextclade = [{ tag = "2026-10-28--15-04-26Z", output = "data/x.zip" }]\n',
        "name",
    ),
    (
        "[workflow]\n",
        '[workflow]\nnextclade = [{ name = "-x y", tag = "2026-10-28--15-04-26Z", output = "data/x.zip" }]\n',
        "name",
    ),
    ("[source]\n", "[source]\ninterval_days = 0\n", "interval_days"),
    ("[source]\n", '[source]\nprefilter = { home_country = "VN", context_pool = 10, min_length = 0 }\n', "min_length"),
    ("[source]\n", '[source]\ncolumns = { accession = "accession_version" }\n', "accession"),
    ("[source]\n", '[source]\ncolumns = { serotype = "x" }\n', "serotype"),
    # Phase 78: tên cột của nguồn được phép có dấu chấm (`qc.overallStatus` của RSV), nhưng tên đó đi vào tham số
    # lệnh và dòng tiêu đề TSV, nên khoảng trắng, tab và tên bắt đầu bằng dấu chấm vẫn bị từ chối.
    ('known_columns = [\n    "accession_version",', 'known_columns = [\n    "qc overall",', "known_columns"),
    ('known_columns = [\n    "accession_version",', 'known_columns = [\n    ".hidden",', "known_columns"),
    # Mô tả của thẻ phải là một câu thật: phần còn lại của dòng thành chú thích TOML.
    ('description_vi = "Virus dengue', 'description_vi = "Ngắn" #', "description_vi"),
    ("[source]\n", '[source]\nprefilter = { home_country = "Vietnam", min_length = 100 }\n', "context_pool"),
    ("[source]\n", '[source]\nprefilter = { home_country = "VN", context_pool = 0, min_length = 1 }\n', "context_pool"),
    # Nước nhà nằm trong câu truy vấn của workflow (`country == '…'`): dấu nháy đơn làm hỏng câu đó.
    (
        "[source]\n",
        '[source]\nprefilter = { home_country = "Viet\'Nam", context_pool = 9, min_length = 1 }\n',
        "home_country",
    ),
    ("[selection]\n", "[selection]\ncontext_candidates = 0\n", "context_candidates"),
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
    ("[workflow]\n", '[workflow]\ninclude = "defaults/missing.txt"\n', "workflow.include"),
    ("[workflow]\n", '[workflow]\ninclude = "../../../outside.txt"\n', "workflow.include"),
    ('extra_exclude = "exclude_vn.txt"', 'extra_exclude = "missing.txt"', "selection.extra_exclude"),
    ("min_gene_coverage = 0.9", "min_gene_coverage = 1.5", "min_gene_coverage"),
    ('key = "denv1"', 'key = "denv5"', "denv5"),
    ('key = "denv1"', 'key = "denv2"', "denv2"),
    (DENV1_FASTA, 'reference_fasta = "denv1/missing.fasta"', "reference_fasta"),
    (DENV1_FASTA, 'reference_fasta = "../../dengue/denv1/reference.fasta"', "reference_fasta"),
    (DENV1_FASTA, 'reference_fasta = "../../elsewhere/Snakefile"', "reference_fasta"),
    (DENV1_FASTA, 'reference_fasta = "/etc/hostname"', "reference_fasta"),
    ('annotation = "denv1/genome_annotation.gff3"', 'annotation = "denv1"', "annotation"),
    ("max_divergence = 0.25\n", "max_divergence = 0.25\nmin_valid_nt = 10000\n", "min_valid_nt"),
    ("[alignment.genes.E]", "[alignment.genes.NS1]", "alignment.genes"),
    ("frameShifts = { enabled = true }", "frameShift = { enabled = true }", "qc"),
    ("stopCodons = { enabled = true }", 'stopCodons = { enabled = "yes" }', "qc"),
    ("stopCodons = { enabled = true }", "stopCodons = { enabled = true, ignoredStopCodons = [] }", "qc"),
    ("uncertain_branch_substitutions = 60", "uncertain_branch_substitutions = 0", "uncertain_branch_substitutions"),
    ("uncertain_branch_substitutions = 60", "uncertain_branch_substitutions = 6.5", "uncertain_branch_substitutions"),
    ('nextclade_args = ["--min-seed-cover=0.01"', 'nextclade_args = ["--min-seed-cover 0.01"', "nextclade_args"),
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
    # Đường dẫn của cây (Phase 60).
    (ALL_PATH + "\n", "", "url_path"),
    (ALL_PATH, 'url_path = "/measles/all/genome"', "url_path"),
    (ALL_PATH, 'url_path = "/dengue"', "url_path"),
    (ALL_PATH, 'url_path = "/dengue/all/genome/x"', "url_path"),
    (ALL_PATH, 'url_path = "/dengue/all/Genome"', "url_path"),
    (ALL_PATH, 'url_path = "/dengue/t/genome"', "url_path"),
    (ALL_PATH, 'url_path = "/dengue/all/genome/"', "url_path"),
    (ALL_PATH, 'url_path = "dengue/all/genome"', "url_path"),
    (ALL_PATH, f'url_path = "/dengue/{"a" * 41}"', "url_path"),
    (ALL_PATH, 'url_path = "/dengue/all/e"', "url_path"),
    (ALL_PATH, 'url_path = "/dengue/all"', "url_path"),
    (ALL_PATH, ALL_PATH + '\nold_url_paths = ["/x"]', "old_url_paths"),
    (ALL_PATH, ALL_PATH + '\nold_url_paths = ["/api/x/y"]', "old_url_paths"),
    (ALL_PATH, ALL_PATH + '\nold_url_paths = ["/dengue/denv1/genome"]', "old_url_paths"),
    (ALL_PATH, ALL_PATH + '\nold_url_paths = ["/dengue/denv1"]', "old_url_paths"),
    (ALL_PATH, ALL_PATH + '\nold_url_paths = ["/dengue/old/a", "/dengue/old/a"]', "old_url_paths"),
    ("[[datasets]]", "[[datasets]", "pathogen.toml"),
    # Cách trình bày (Phase 62b).
    ('default_axis = "div"', 'default_axis = "radial"', "default_axis"),
    ('date_caveat = "shared_clock"', 'date_caveat = "unsure"', "date_caveat"),
    (GLOBAL_URL, 'global_tree_url = "http://nextstrain.org/dengue"', "global_tree_url"),
    (GLOBAL_URL, 'global_tree_url = "javascript:alert(1)"', "global_tree_url"),
    (GLOBAL_URL, 'global_tree_url = "https://"', "global_tree_url"),
    (GLOBAL_URL, 'global_tree_url = "https://nextstrain.org/a b"', "global_tree_url"),
    # Genotype của mẫu nộp (Phase 72).
    (GENOTYPE_DIR, 'datasets = "vendor/nextstrain-dengue/phylogenetic"', "alignment.genotype.datasets"),
    (GENOTYPE_DIR, 'datasets = "vendor"', "alignment.genotype.datasets"),
    (GENOTYPE_DIR, 'datasets = "../elsewhere"', "alignment.genotype.datasets"),
    (GENOTYPE_DIR, 'datasets = "vendor/none"', "alignment.genotype.datasets"),
    ('genotype = "^([0-9][A-Z]+)"', 'genotype = "^([0-9][A-Z]+"', "columns"),
    ('genotype = "^([0-9][A-Z]+)"', 'genotype = "^([0-9])([A-Z]+)"', "columns"),
    ('genotype = "^([0-9][A-Z]+)"', 'genotype = "^[0-9][A-Z]+"', "columns"),
    ('genotype = "^([0-9][A-Z]+)"', '"bad name" = "^(.+)"', "columns"),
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


def test_a_lineage_without_a_genotype_dataset_is_refused(config):
    (config.parents[2] / "vendor" / "nextclade-dengue" / "denv3" / "pathogen.json").unlink()

    with pytest.raises(PathogenConfigError, match=r"alignment\.genotype\.datasets"):
        load(config)


def test_a_genotype_folder_without_checksums_is_refused(config):
    # Dataset chép mà không có `SHA256SUMS` thì không kiểm được trước khi chạy (G5).
    (config.parents[2] / "vendor" / "nextclade-dengue" / "SHA256SUMS").unlink()

    with pytest.raises(PathogenConfigError, match=r"alignment\.genotype\.datasets: .*SHA256SUMS"):
        load(config)


def test_the_dengue_genotype_columns_are_those_of_the_ingest_of_nextstrain():
    # Rule `infer_major_lineage` của ingest nextstrain/dengue, với chính ví dụ trong docstring của nó.
    genotype = get_pathogen("dengue").genotype

    assert genotype.root == PATHOGENS_DIR.parents[2] / "vendor" / "nextclade-dengue"
    assert genotype.dataset("denv2") == genotype.root / "denv2"
    assert genotype.values("1I_A.2.3") == {
        "genotype_nextclade": "1I_A.2.3",
        "genotype": "1I",
        "major_lineage": "1I_A",
        "minor_lineage": "1I_A.2.3",
    }
    assert genotype.values("2II_B")["major_lineage"] == "2II_B"
    assert genotype.values("4III")["major_lineage"] == "4III"
    columns = ("genotype_nextclade", "genotype", "major_lineage", "minor_lineage")
    assert genotype.values("") == dict.fromkeys(columns, "")
    for other in ("measles", "sars-cov-2"):
        assert get_pathogen(other).genotype is None


@pytest.mark.parametrize("name", ["reference.fasta", "reference.gb", "annotation.gff3"])
def test_a_lineage_without_the_reference_of_a_workflow_gene_is_refused(config, name):
    # Gen E của workflow cần reference ở `denv3/E/` cho mẫu nộp (Phase 54).
    (config.parent / "denv3" / "E" / name).unlink()

    with pytest.raises(PathogenConfigError, match=r"lineages\.denv3\.E"):
        load(config)


def test_every_config_is_read_at_once_and_one_broken_file_stops_the_start(config):
    assert list(load_all(config.parents[1], repo_root=config.parents[2])) == ["dengue"]

    edit(config, "max_samples = 2000", "max_samples = -1")

    with pytest.raises(PathogenConfigError, match="max_samples"):
        load_all(config.parents[1], repo_root=config.parents[2])


# --- Đường dẫn của cây (Phase 60, specs/SPEC-duong-dan-mam-benh.md) ---


def test_each_tree_has_the_address_its_config_declares():
    # L1: dengue giữ đường dẫn của Phase 44; sởi và SARS-CoV-2 bỏ đoạn mượn tên serotype và gen.
    datasets = [dataset for pathogen in PATHOGENS.values() for dataset in pathogen.datasets]
    paths = {dataset.slug: dataset.url_path for dataset in datasets}
    old = {dataset.slug: dataset.old_url_paths for dataset in datasets}

    assert paths == {
        **{
            f"dengue-{serotype}{'-e' if gene == 'e' else ''}": f"/dengue/{serotype}/{gene}"
            for serotype in ("all", "denv1", "denv2", "denv3", "denv4")
            for gene in ("genome", "e")
        },
        "measles-n450": "/measles/n450",
        "rsv-a-g": "/rsv/a/g",
        "sars-cov-2-vietnam": "/sars-cov-2/vietnam",
    }
    assert old["measles-n450"] == ("/measles/global/n450",)
    assert old["sars-cov-2-vietnam"] == ("/sars-cov-2/vietnam/genome",)
    assert all(paths == () for slug, paths in old.items() if slug.startswith("dengue-"))


def test_addresses_that_share_letters_but_not_segments_do_not_clash(config):
    # Phần đầu tính theo đoạn: `/dengue/al` không là phần đầu của `/dengue/all/e`, `/dengue/denv` của `/dengue/denv1/e`.
    edit(config, 'url_path = "/dengue/all/genome"', 'url_path = "/dengue/al"\nold_url_paths = ["/dengue/denv"]')

    first = load(config).datasets[0]

    assert (first.url_path, first.old_url_paths) == ("/dengue/al", ("/dengue/denv",))


def test_two_trees_may_not_both_claim_one_old_address(config):
    # Luật 4: link cũ phải mở đúng một cây.
    old = 'old_url_paths = ["/dengue/cu/a"]'
    edit(config, 'url_path = "/dengue/all/genome"', f'url_path = "/dengue/all/genome"\n{old}')
    assert load(config).datasets[0].old_url_paths == ("/dengue/cu/a",)

    edit(config, 'url_path = "/dengue/all/e"', f'url_path = "/dengue/all/e"\n{old}')

    with pytest.raises(PathogenConfigError, match="old_url_paths: /dengue/cu/a of dengue-all-e"):
        load(config)


def test_two_config_files_may_not_give_one_address_to_two_trees(config):
    # Các luật về đường dẫn xét trên mọi file: một mầm bệnh khác, chép từ dengue, khai đường dẫn cũ trùng cây dengue.
    other = config.parents[1] / "zika"
    shutil.copytree(config.parent, other)
    copy = other / "pathogen.toml"
    text = copy.read_text(encoding="utf-8").replace('id = "dengue"', 'id = "zika"', 1)
    text = text.replace('url_path = "/dengue/', 'url_path = "/zika/').replace('slug = "dengue-', 'slug = "zika-')
    copy.write_text(text, encoding="utf-8")
    assert list(load_all(config.parents[1], repo_root=config.parents[2])) == ["dengue", "zika"]

    edit(copy, 'url_path = "/zika/all/genome"', 'url_path = "/zika/all/genome"\nold_url_paths = ["/dengue/all"]')

    with pytest.raises(PathogenConfigError, match="old_url_paths") as refused:
        load_all(config.parents[1], repo_root=config.parents[2])
    assert str(copy) in str(refused.value)


def test_changing_a_pinned_nextclade_tag_rebuilds_the_trees_that_read_it(config):
    """Bộ dữ liệu Nextclade quyết định cách gióng và gán clade, nên tag phải nằm trong hash (Phase 79, K1)."""
    commit = 'commit = "f6bb8a3a854a61eab6a42b0c53bf4f93b9aa1e55"'
    pinned = '{ name = "sars-cov-2", tag = "2026-10-28--15-04-26Z", output = "data/nextclade.zip" }'
    edit(config, commit, f"{commit}\nnextclade = [{pinned}]")
    before = load(config).config_sha256

    # Cùng tag, chỉ khác khoảng trắng: cùng hash, nên lịch không dựng lại cây.
    edit(config, pinned, pinned.replace("{ name", "{  name"))
    assert load(config).config_sha256 == before

    edit(config, "2026-10-28--15-04-26Z", "2024-01-16--20-31-02Z")
    assert load(config).config_sha256 != before
