import json
import shutil
from pathlib import Path

import pytest

from app.build.workflow import (
    VendoredWorkflowChanged,
    overlay,
    prepare_workflow,
    read_benchmarks,
    snakemake_command,
    targets,
)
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
        "--configfile",
        "overlay.yaml",
    ]
    assert command.index("--configfile") == len(command) - 2


def test_snakemake_is_an_allowed_tool():
    assert ALLOWED_TOOLS == frozenset({"augur", "nextclade", "iqtree", "snakemake"})


def test_the_workflow_is_copied_checked_and_given_its_inputs(tmp_path):
    phylogenetic = prepare_workflow(VENDORED, tmp_path, dataset("denv1", "E"))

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
        prepare_workflow(source, tmp_path / "job", dataset())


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
        prepare_workflow(VENDORED, tmp_path / "job", dataset())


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
