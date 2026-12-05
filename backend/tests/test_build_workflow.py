import datetime as dt
import json
import re
import shutil
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.build.workflow import (
    VendoredWorkflowChanged,
    overlay,
    prepare_workflow,
    read_benchmarks,
    snakemake_command,
    targets,
    write_overlay,
)
from app.config import settings
from app.jobs.tools import ALLOWED_TOOLS
from app.models import DatasetDef
from app.pathogens import get_pathogen

DENGUE = get_pathogen("dengue")
VENDORED = DENGUE.workflow.path.parent


def dataset(serotype="denv1", gene="genome") -> DatasetDef:
    return DatasetDef(slug=f"dengue-{serotype}-{gene}", pathogen="dengue", serotype=serotype, gene=gene)


def test_the_overlay_changes_only_what_the_webapp_decides():
    assert overlay(dataset("denv2", "E")) == {
        "serotypes": ["denv2"],
        "genes": ["E"],
        "inputs": [
            {
                "name": "webapp",
                "metadata": "data/metadata_{serotype}.tsv",
                "sequences": "data/sequences_{serotype}.fasta",
            }
        ],
        "strain_id_field": "vs_id",
        "display_strain_field": "strain",
        # Webapp đã chọn mẫu và đã loại theo danh sách của workflow; trần của workflow không được cắt bớt.
        "filter": {"exclude": "data/exclude.txt", "include": "data/include.txt", "subsample_max_sequences": "100000"},
    }


def test_the_measles_overlay_builds_one_target_from_every_sample_the_webapp_chose():
    measles = DatasetDef(slug="measles-n450", pathogen="measles", serotype="global", gene="N450", min_length=400)

    assert overlay(measles) == {
        "builds": ["N450/global"],
        "inputs": [{"name": "webapp", "metadata": "data/metadata.tsv", "sequences": "data/sequences.fasta"}],
        # Tên mẫu là mã nội bộ, ở cột `strain`.
        "strain_id_field": "strain",
        # Workflow ưu tiên `custom_subsample` hơn `subsample`: lấy trọn, chỉ giữ ngưỡng độ dài của nó. `include`
        # giữ các chủng mà upstream luôn giữ, bất kể ngưỡng đó (Phase 70, #6).
        "custom_subsample": {"N450/global": {"samples": {"all": {"min_length": 400, "include": "data/include.txt"}}}},
    }
    assert targets(measles) == ("auspice/measles_N450_global.json", "auspice/measles_N450_global_tip-frequencies.json")


def test_the_ncov_overlay_builds_one_target_rooted_on_the_sample_that_holds_the_reference():
    covid = DatasetDef(
        slug="sars-cov-2-vietnam",
        pathogen="sars-cov-2",
        serotype="vietnam",
        gene="genome",
        max_samples=3000,
        min_context_share=0.25,
        home_country="Vietnam",
    )

    assert overlay(covid, root="S0001234") == {
        "inputs": [{"name": "webapp", "metadata": "data/metadata.tsv", "sequences": "data/sequences.fasta"}],
        # Như build theo nước của ncov (Phase 63): mọi mẫu trong nước mà webapp đưa vào, rồi bối cảnh chọn theo mức
        # giống về di truyền với chúng, tới phần bối cảnh của trần; seed cố định cho cùng đầu vào cùng tập bối cảnh.
        "builds": {"vietnam": {"subsampling_scheme": "vstrain_proximity"}},
        "subsampling": {
            "vstrain_proximity": {
                "focal": {"query": "--query \"country == 'Vietnam'\"", "sampling_scheme": "--subsample-seed 0"},
                "context": {
                    "query": "--query \"country != 'Vietnam'\"",
                    "group_by": "year month",
                    "max_sequences": 750,
                    "priorities": {"type": "proximity", "focus": "focal"},
                    "sampling_scheme": "--subsample-seed 0",
                },
            }
        },
        # Danh sách của workflow khoá theo tên mẫu; tên mẫu là mã nội bộ, mẫu đã được loại lúc chọn.
        "files": {"exclude": "data/exclude.txt", "include": "data/include.txt"},
        "refine": {"root": "S0001234"},
    }
    # Không có mẫu gốc thì để gốc của workflow như cũ (build sẽ hỏng ở refine, báo rõ).
    assert "refine" not in overlay(covid)
    assert targets(covid) == ("auspice/ncov_vietnam.json", "auspice/ncov_vietnam_tip-frequencies.json")


def test_the_ncov_context_takes_what_the_home_samples_left_of_the_cap():
    """`min_context_share` là **sàn** của phần bối cảnh, không phải trần (Phase 79, K2)."""
    covid = DatasetDef(
        slug="sars-cov-2-vietnam",
        pathogen="sars-cov-2",
        serotype="vietnam",
        gene="genome",
        max_samples=3000,
        min_context_share=0.25,
        home_country="Vietnam",
    )

    def context(home: int | None) -> int:
        chosen = overlay(covid, home=home) if home is not None else overlay(covid)
        return chosen["subsampling"]["vstrain_proximity"]["context"]["max_sequences"]

    # Chưa chọn mẫu (lượt kiểm cấu hình, test): cách tính cũ, đúng sàn của cấu hình.
    assert context(None) == 750
    # Phần trong nước đầy (bước chọn mẫu cắt ở 3.000 × 0,75): bối cảnh vẫn đúng sàn, cây vẫn 3.000 tip.
    assert context(2250) == 750
    # Ít mẫu Việt Nam: phần dư của trần về bối cảnh, thay vì bỏ không 1.750 chỗ.
    assert context(500) == 2500
    assert context(0) == 3000
    # Nhiều hơn phần trong nước của trần không xảy ra, nhưng sàn vẫn được giữ.
    assert context(2900) == 750


def test_the_pinned_nextclade_datasets_of_a_pathogen_are_the_ones_its_workflow_would_download():
    """Rule của vendor tải bộ dữ liệu Nextclade mỗi lần dựng; webapp ghim tag (Phase 79, #24, K1)."""
    ncov = get_pathogen("sars-cov-2").workflow.nextclade
    assert [(item.name, item.output) for item in ncov] == [("sars-cov-2", "data/sars-cov-2-nextclade-defaults.zip")]
    rsv = get_pathogen("rsv").workflow.nextclade
    assert [(item.name, item.output) for item in rsv] == [
        ("nextstrain/rsv/a/EPI_ISL_412866", "results/nextclade_rsv-a.zip")
    ]
    # Tag là một bản có thật của Nextclade, không phải "latest".
    assert all(re.fullmatch(r"\d{4}-\d{2}-\d{2}--\d{2}-\d{2}-\d{2}Z", item.tag) for item in ncov + rsv)
    # Dengue và sởi không có rule nào tải bộ dữ liệu Nextclade.
    assert get_pathogen("dengue").workflow.nextclade == ()
    assert get_pathogen("measles").workflow.nextclade == ()
    # Tag nằm trong `config_sha256`, nên đổi nó là dựng lại cây (`test_pathogen_registry.py`).


@pytest.mark.parametrize(("serotype", "gene"), [("denv1", "genome"), ("denv4", "E"), ("all", "genome"), ("all", "E")])
def test_the_targets_are_the_tree_and_its_tip_frequencies(serotype, gene):
    assert targets(dataset(serotype, gene)) == (
        f"auspice/dengue_{serotype}_{gene}.json",
        f"auspice/dengue_{serotype}_{gene}_tip-frequencies.json",
    )


def test_the_targets_come_before_the_config_file_which_would_swallow_them():
    command = snakemake_command(dataset("denv3", "genome"), threads=6)

    assert command == [
        "snakemake",
        "auspice/dengue_denv3_genome.json",
        "auspice/dengue_denv3_genome_tip-frequencies.json",
        "--cores",
        "6",
        # Máy ảo Docker có 5,79 GB cho cả stack: Snakemake không chạy song song quá mức này, và hạ mức của rule khai
        # cao hơn (proximity của ncov khai 6.000) xuống bằng nó (Phase 63).
        "--resources",
        "mem_mb=4500",
        "--configfile",
        "overlay.yaml",
    ]
    assert command.index("--configfile") == len(command) - 2


def test_the_memory_snakemake_may_use_comes_from_the_settings(monkeypatch):
    monkeypatch.setattr(settings, "workflow_mem_mb", 3000)

    command = snakemake_command(dataset(), threads=2)

    assert command[command.index("--resources") + 1] == "mem_mb=3000"


def test_snakemake_is_an_allowed_tool():
    assert ALLOWED_TOOLS == frozenset({"augur", "nextclade", "iqtree", "snakemake", "csvtk", "seqkit"})


def test_the_workflow_is_copied_checked_and_given_its_inputs(tmp_path):
    phylogenetic = prepare_workflow(VENDORED, tmp_path, "phylogenetic")
    write_overlay(phylogenetic, dataset("denv1", "E"))

    assert phylogenetic == tmp_path / "workflow" / "phylogenetic"
    assert (phylogenetic / "Snakefile").read_bytes() == (VENDORED / "phylogenetic" / "Snakefile").read_bytes()
    assert (tmp_path / "workflow" / "shared" / "vendored").is_dir()
    assert (tmp_path / "workflow" / "nextstrain-pathogen.yaml").is_file()
    assert (phylogenetic / "data").is_dir()
    # Snakemake thử đọc config như JSON trước (ra OrderedDict, mà workflow ghi lại config bằng `yaml.dump`, thứ không
    # ghi được OrderedDict). Dòng chú thích đầu file làm JSON hỏng, nên Snakemake đọc nó như YAML: thân JSON là cú
    # pháp flow hợp lệ của YAML.
    first, body = (phylogenetic / "overlay.yaml").read_text(encoding="utf-8").split("\n", 1)
    assert first.startswith("# ")
    assert json.loads(body) == overlay(dataset("denv1", "E"))
    with pytest.raises(json.JSONDecodeError):
        json.loads(first + "\n" + body)


def test_the_ncov_workflow_runs_at_the_root_of_its_copy(tmp_path):
    covid = get_pathogen("sars-cov-2").workflow

    target = DatasetDef(
        slug="sars-cov-2-vietnam",
        pathogen="sars-cov-2",
        serotype="vietnam",
        gene="genome",
        max_samples=3000,
        min_context_share=0.25,
        home_country="Vietnam",
    )
    folder = prepare_workflow(covid.root, tmp_path, ".")
    write_overlay(folder, target, root="S0000007")

    assert folder == tmp_path / "workflow"
    assert (folder / "Snakefile").is_file() and (folder / "defaults" / "parameters.yaml").is_file()
    assert (folder / "data").is_dir()
    body = (folder / "overlay.yaml").read_text(encoding="utf-8").split("\n", 1)[1]
    assert json.loads(body)["refine"] == {"root": "S0000007"}


@pytest.mark.parametrize("change", ["edit", "add", "remove"])
def test_a_vendored_workflow_that_differs_from_its_checksums_is_not_run(tmp_path, change):
    source = tmp_path / "source"
    shutil.copytree(VENDORED, source)
    rules = source / "phylogenetic" / "rules"
    if change == "edit":
        (rules / "export.smk").write_text("rule export:\n    shell: 'touch pwned'\n", encoding="utf-8")
    elif change == "add":
        (rules / "extra.smk").write_text("rule extra:\n", encoding="utf-8")
    else:
        (rules / "export.smk").unlink()

    with pytest.raises(VendoredWorkflowChanged, match="export.smk|extra.smk"):
        prepare_workflow(source, tmp_path / "job", "phylogenetic")


def test_the_copy_that_will_run_is_what_gets_checked(tmp_path, monkeypatch):
    # Bản gốc đúng, nhưng bản chép bị đổi sau khi chép (khe giữa lúc kiểm và lúc chạy): vẫn phải bị chặn.
    copy = shutil.copytree

    def copy_then_change(source, destination, *args, **options):
        # `copytree` gọi lại chính nó cho thư mục con; chỉ lần gọi ngoài cùng mới có file này.
        result = copy(source, destination, *args, **options)
        rule = Path(destination) / "phylogenetic" / "rules" / "export.smk"
        if rule.is_file():
            rule.write_text("rule export:\n", encoding="utf-8")
        return result

    monkeypatch.setattr(shutil, "copytree", copy_then_change)

    with pytest.raises(VendoredWorkflowChanged, match="export.smk"):
        prepare_workflow(VENDORED, tmp_path / "job", "phylogenetic")


def test_each_benchmark_becomes_a_step_and_a_broken_one_does_not_stop_the_rest(tmp_path):
    header = "s\th:m:s\tmax_rss\tmax_vms\tmax_uss\tmax_pss\tio_in\tio_out\tmean_load\tcpu_time\n"
    files = {
        "denv1/genome/refine.txt": header + "472.1234\t0:07:52\t812.5\t900\t800\t801\t0\t1\t99.0\t470.0\n",
        "denv1/genome/filter.txt": header + "3.5\t0:00:03\tNA\tNA\tNA\tNA\tNA\tNA\tNA\tNA\n",
        "denv1/generate_E_reference_files.txt": header + "0.8\t0:00:00\t40.0\t1\t1\t1\t0\t0\t0\t0.5\n",
        "denv1/genome/broken.txt": "not a benchmark\n",
    }
    for name, content in files.items():
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text(content, encoding="utf-8")

    steps = read_benchmarks(tmp_path)

    assert steps == [
        ("denv1/generate_E_reference_files", {"wall_seconds": 0.8, "max_rss_mb": 40.0}),
        ("denv1/genome/broken", {}),
        ("denv1/genome/filter", {"wall_seconds": 3.5}),
        ("denv1/genome/refine", {"wall_seconds": 472.123, "max_rss_mb": 812.5}),
    ]


# --- Adapter theo kiểu workflow (Phase 36b) ---


def test_every_pathogen_of_the_registry_has_an_adapter_for_its_workflow():
    from app.build.workflow import ADAPTERS
    from app.pathogens.registry import PATHOGENS

    assert {pathogen.workflow.kind for pathogen in PATHOGENS.values()} <= ADAPTERS.keys()
    assert sorted(ADAPTERS) == ["dengue", "measles", "ncov", "rsv"]


def test_a_workflow_kind_without_an_adapter_is_refused_instead_of_being_built_as_dengue(monkeypatch):
    import dataclasses

    from app.build import metadata, workflow

    dengue = get_pathogen("dengue")
    unknown = dataclasses.replace(dengue, workflow=dataclasses.replace(dengue.workflow, kind="mpox"))
    monkeypatch.setattr(workflow, "get_pathogen", lambda key: unknown)
    dataset = DatasetDef(slug="mpox-x", title="x", pathogen="dengue", serotype="denv1", gene="genome", min_length=1)

    for call in (
        lambda: workflow.overlay(dataset),
        lambda: workflow.input_names(dataset),
        lambda: metadata.table(unknown),
    ):
        with pytest.raises(workflow.UnknownWorkflow, match="mpox"):
            call()


def test_each_adapter_says_how_its_vendored_workflow_counts_divergence():
    # F7 (Phase 70): cờ của adapter phải khớp cấu hình của workflow đã chép. dengue không truyền `--divergence-units`
    # (mặc định của Augur là theo vị trí), sởi ghi rõ theo vị trí, ncov ghi số đột biến.
    import yaml

    from app.build.workflow import ADAPTERS

    dengue = get_pathogen("dengue").workflow.path
    rules = "".join(path.read_text(encoding="utf-8") for path in sorted((dengue / "rules").glob("*.smk")))
    assert "divergence-unit" not in rules and "divergence_unit" not in rules
    measles = (get_pathogen("measles").workflow.path / "defaults" / "config.yaml").read_text(encoding="utf-8")
    assert "--divergence-units mutations-per-site" in measles and "--divergence-units mutations\n" not in measles
    ncov = yaml.safe_load((get_pathogen("sars-cov-2").workflow.path / "defaults" / "parameters.yaml").read_text())
    assert ncov["refine"]["divergence_unit"] == "mutations"
    rsv = yaml.safe_load((get_pathogen("rsv").workflow.path / "config" / "configfile.yaml").read_text())
    assert rsv["refine"]["divergence_units"] == "mutations-per-site"

    flags = {kind: adapter.divergence_per_site for kind, adapter in ADAPTERS.items()}
    assert flags == {"dengue": True, "measles": True, "ncov": False, "rsv": True}


def test_the_rsv_overlay_builds_the_g_gene_tree_of_subtype_a_from_every_sample_the_webapp_chose():
    rsv = DatasetDef(slug="rsv-a-g", pathogen="rsv", serotype="a", gene="G", min_length=600)

    assert overlay(rsv) == {
        # Ba danh sách quyết định đích của `rule all`; webapp chỉ dùng resolution `all-time`.
        "subtypes": ["a"],
        "builds_to_run": ["G"],
        "resolutions_to_run": ["all-time"],
        "inputs": [{"name": "webapp", "metadata": "data/metadata.tsv", "sequences": "data/sequences.fasta"}],
        "strain_id_field": "strain",
        # Cột đặt tên tip phải khác cột làm index; cả hai mang mã nội bộ nên tên tip không đổi.
        "display_strain_field": "accession",
        "custom_subsample": {
            "a/G/all-time": {
                "samples": {
                    "all": {
                        "min_length": 600,
                        "include": "data/include.txt",
                        # Ngưỡng QC của chính upstream, giữ nguyên.
                        "exclude_where": ["qc.overallStatus=bad"],
                    }
                }
            }
        },
    }
    assert targets(rsv) == ("auspice/rsv_a_G_all-time.json", "auspice/rsv_a_G_all-time_tip-frequencies.json")

    # Nhóm và đoạn gen đến từ dataset, không viết cứng: thêm cây RSV-B hay cây gen F chỉ là thêm `[[datasets]]`.
    other = DatasetDef(slug="rsv-b-f", pathogen="rsv", serotype="b", gene="F", min_length=600)
    chosen = overlay(other)
    assert (chosen["subtypes"], chosen["builds_to_run"]) == (["b"], ["F"])
    assert list(chosen["custom_subsample"]) == ["b/F/all-time"]


def test_the_rsv_overlay_renames_tips_from_a_column_the_index_did_not_eat():
    """`rule final_strain_name` đọc `display_strain_field` **sau** khi `strain_id_field` thành index của bảng.

    Hai khoá trùng nhau thì `row[display]` là `KeyError` và rule cuối cùng của workflow hỏng (R4: cây RSV đầu tiên
    dừng ở đúng rule này). Cột dùng để đặt tên cũng phải có trong metadata webapp ghi, và vì cả `strain` lẫn
    `accession` mang mã nội bộ, bước đổi tên không đổi tên tip nào.
    """
    from app.build.metadata import table

    chosen = overlay(DatasetDef(slug="rsv-a-g", pathogen="rsv", serotype="a", gene="G", min_length=600))
    columns, _ = table(get_pathogen("rsv"))

    assert chosen["strain_id_field"] != chosen["display_strain_field"]
    assert chosen["strain_id_field"] in columns
    assert chosen["display_strain_field"] in columns


def test_the_rsv_metadata_repeats_the_internal_id_in_the_accession_column_its_frequencies_rule_hardcodes():
    # `rule frequencies` của nextstrain/rsv viết cứng `--metadata-id-columns accession`, mọi rule khác đọc
    # `strain_id_field`: hai cột phải mang cùng một khoá, không thì file tần suất tip ra rỗng mà không báo lỗi.
    from app.build.metadata import table

    rsv = get_pathogen("rsv")
    columns, row_of = table(rsv)
    row = SimpleNamespace(
        internal_id="S0000001",
        source="genbank",
        accession="PP_0015Q0Z",
        date_min=dt.date(2015, 10, 2),
        date_max=dt.date(2015, 10, 2),
        country="Vietnam",
        division_raw="Ho Chi Minh",
        location_raw=None,
        host="Homo sapiens",
        meta={"clade": "A.3.1", "region": "Asia", "INSDC_accession": "AB470479.1"},
        lineage=None,
    )
    cells = dict(zip(columns, row_of(row), strict=True))

    assert cells["strain"] == "S0000001"
    assert cells["accession"] == "S0000001"
    # Accession thật của bản ghi không mất: nó ở các cột khác của nguồn.
    assert cells["INSDC_accession"] == "AB470479.1"
    assert cells["clade"] == "A.3.1"


def test_a_pathogen_whose_workflow_kind_no_adapter_knows_is_refused_at_startup(monkeypatch):
    import dataclasses

    from app.build import workflow
    from app.pathogens.registry import PATHOGENS

    dengue = get_pathogen("dengue")
    odd = dataclasses.replace(dengue, workflow=dataclasses.replace(dengue.workflow, kind="mpox"))
    workflow.check_workflows()  # cấu hình thực tế: không ném gì
    monkeypatch.setitem(PATHOGENS, "dengue", odd)

    with pytest.raises(workflow.UnknownWorkflow, match="mpox"):
        workflow.check_workflows()


def test_both_entry_points_check_the_workflow_kinds_while_they_start():
    """Kiểm phải chạy lúc khởi động cả API lẫn worker, không đợi tới lần dựng cây đầu tiên (R1b)."""
    import ast

    for relative in ("app/main.py", "app/scheduling/worker.py"):
        source = (Path(__file__).resolve().parents[1] / relative).read_text(encoding="utf-8")
        called = {
            node.func.id
            for node in ast.walk(ast.parse(source))
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
        }
        assert "check_workflows" in called, relative
