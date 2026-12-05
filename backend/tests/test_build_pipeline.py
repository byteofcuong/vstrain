import csv
import dataclasses
import datetime as dt
import json
import re
import shutil
from pathlib import Path

import pytest
from sqlalchemy import delete, select

from app.build.pipeline import build_dataset, republish_build, tip_names
from app.build.selection import NotBuildable, select_samples
from app.config import settings
from app.geo.seed import seed_geo
from app.jobs import queue, tools
from app.jobs.steps import JobContext
from app.models import (
    Build,
    BuildSample,
    DatasetDef,
    Job,
    JobStep,
    Sample,
    SampleAlignment,
    SampleSequence,
    SampleStatus,
    SubmissionOutcome,
)
from app.pathogens import get_pathogen, registry
from app.samples.importer import import_genbank
from app.submissions.placement import nextclade_tree, tree_reference
from tests.publish_check import check_publication
from tests.support import add_pathogen, add_sample, make_build, with_root_gap
from tests.test_build_selection import add_genome, add_sequence, add_submitted, ncov_genome

FIXTURES = Path(__file__).parent / "fixtures"
DENV1 = get_pathogen("dengue").lineages["denv1"]
HOSTILE_NAME = "Hà_Nội/01/2024; touch pwned"


def new_context(session, work_dir: Path, kind: str, params: dict) -> JobContext:
    work_dir.mkdir(parents=True, exist_ok=True)  # worker thật cũng tạo thư mục riêng cho từng job
    queue.enqueue(session, kind, params)
    return JobContext(session=session, job=queue.claim(session, "w1"), work_dir=work_dir)


def test_tip_names_are_read_from_a_deep_tree_without_recursion():
    tree = {"name": "tip-0"}
    for depth in range(1, 5000):
        tree = {"name": f"node-{depth}", "children": [tree, {"name": f"tip-{depth}"}]}

    assert tip_names({"tree": tree}) == {f"tip-{depth}" for depth in range(5000)}


def test_a_build_for_an_unknown_dataset_fails_without_running_anything(session, tmp_path):
    context = new_context(session, tmp_path, "build_dataset", {"dataset": "dengue-denv1; touch pwned"})

    with pytest.raises(LookupError, match="No dataset"):
        build_dataset(context)

    assert list(tmp_path.iterdir()) == []
    assert session.scalars(select(Build)).all() == []


@pytest.mark.parametrize(("pathogen", "serotype", "gene"), [("zika", "all", "genome"), ("dengue", "denv1", "NS1")])
def test_a_tree_the_workflow_cannot_make_fails_before_anything_is_recorded(session, tmp_path, pathogen, serotype, gene):
    # Job đã nằm sẵn trong hàng đợi (xếp trước khi dataset bị đổi, hay xếp bằng tay vào bảng job) cũng phải dừng.
    slug = f"{pathogen}-{serotype}-{gene.lower()}"
    add_pathogen(session, pathogen)
    session.add(
        DatasetDef(slug=slug, title="x", pathogen=pathogen, serotype=serotype, gene=gene, min_length=1, max_samples=10)
    )
    add_sample(session, country="Vietnam")
    context = new_context(session, tmp_path, "build_dataset", {"dataset": slug})

    with pytest.raises(NotBuildable, match=slug):
        build_dataset(context)

    assert list(tmp_path.iterdir()) == []
    assert session.scalars(select(Build)).all() == []
    assert session.scalars(select(JobStep)).all() == []


# --- Chạy workflow, với một snakemake giả ---

BENCHMARK = "s\th:m:s\tmax_rss\tmax_vms\tmax_uss\tmax_pss\tio_in\tio_out\tmean_load\tcpu_time\n"


def fake_snakemake(
    monkeypatch,
    *,
    drop: set[str] = frozenset(),
    seen: list | None = None,
    root_sequence: dict | None = None,
    stages: dict[str, set[str]] | None = None,
):
    """Thay `run_tool`: đọc đầu vào như workflow, ghi cây hình sao gồm mọi mẫu trừ `drop`, tần suất và benchmark;
    `root_sequence`: ghi chuỗi gốc ra file riêng cạnh cây, như workflow ncov; `stages`: file FASTA trung gian (đường
    dẫn tính từ thư mục chạy) chứa mọi mẫu đầu vào trừ các tên đi kèm, như các rule của workflow để lại."""

    def run_tool(
        argv,
        *,
        cwd,
        log_path,
        timeout,
        env=None,
        allowed=tools.ALLOWED_TOOLS,
        stop=None,
        stdout_path=None,
        max_output_bytes=None,
    ):
        argv = [str(argument) for argument in argv]
        if argv[1:] == ["--version"]:
            log_path.write_text(f"{argv[0]} 1.0\n", encoding="utf-8")
            return tools.ToolResult(tuple(argv), 0, 0.1, 0.1, 1.0, log_path, f"{argv[0]} 1.0\n")
        if seen is not None:
            seen.append({"argv": argv, "cwd": cwd, "timeout": timeout, "allowed": allowed, "env": dict(env or {})})
        if argv[:3] == ["nextclade", "dataset", "get"]:
            # Bộ dữ liệu Nextclade ghim theo tag (Phase 79): bước `prepare` tải nó vào đúng output của rule vendor.
            zipped = Path(argv[-1].removeprefix("--output-zip="))
            zipped.parent.mkdir(parents=True, exist_ok=True)
            zipped.write_bytes(b"PK\x03\x04 nextclade dataset")
            log_path.write_text("dataset get\n", encoding="utf-8")
            return tools.ToolResult(tuple(argv), 0, 0.1, 0.1, 1.0, log_path, "dataset get")
        tree_target, frequencies_target = argv[1], argv[2]
        # Dengue: `metadata_<serotype>.tsv` với cột `vs_id`; sởi, ncov, RSV: `metadata.tsv` khoá theo `strain`.
        (metadata,) = (cwd / "data").glob("metadata*.tsv")
        with metadata.open(encoding="utf-8", newline="") as handle:
            rows = list(csv.DictReader(handle, delimiter="\t"))
        key = "vs_id" if rows and "vs_id" in rows[0] else "strain"
        names = [row[key] for row in rows]
        kept = [name for name in names if name not in drop]
        for relative, absent in (stages or {}).items():
            (cwd / relative).parent.mkdir(parents=True, exist_ok=True)
            records = "".join(f">{name} extra words\nACGT\n" for name in names if name not in absent)
            (cwd / relative).write_text(records, encoding="ascii")
        tree = {"name": "NODE_0000000", "node_attrs": {"div": 0}, "children": []}
        for name in kept:
            tree["children"].append({"name": name, "node_attrs": {"div": 0.01, "num_date": {"value": 2019.5}}})
        (cwd / tree_target).parent.mkdir(parents=True, exist_ok=True)
        (cwd / tree_target).write_text(json.dumps({"version": "v2", "meta": {}, "tree": tree}), encoding="utf-8")
        frequencies = {"pivots": [2019.0], **{name: {"frequencies": [1 / len(kept)]} for name in kept}}
        (cwd / frequencies_target).write_text(json.dumps(frequencies), encoding="utf-8")
        if root_sequence is not None:
            sidecar = (cwd / tree_target).with_name((cwd / tree_target).stem + "_root-sequence.json")
            sidecar.write_text(json.dumps(root_sequence), encoding="utf-8")
        for name in ("denv1/genome/filter", "denv1/genome/refine"):
            (cwd / "benchmarks" / f"{name}.txt").parent.mkdir(parents=True, exist_ok=True)
            (cwd / "benchmarks" / f"{name}.txt").write_text(BENCHMARK + "2.5\t0:00:02\t50.0\t1\t1\t1\t0\t0\t0\t2.0\n")
        log_path.write_text("snakemake done\n", encoding="utf-8")
        return tools.ToolResult(tuple(argv), 0, 1.0, 1.0, 10.0, log_path, "snakemake done")

    monkeypatch.setattr(tools, "run_tool", run_tool)


def genome_dataset(session, **fields) -> DatasetDef:
    values = {"slug": "dengue-denv1", "title": "DENV1", "pathogen": "dengue", "lineage": "denv1", "serotype": "denv1"}
    dataset = DatasetDef(**(values | {"gene": "genome", "min_length": 5000, "max_samples": 100} | fields))
    session.add(dataset)
    session.flush()
    return dataset


def build_now(session, work: Path, slug: str = "dengue-denv1") -> dict:
    return build_dataset(new_context(session, work, "build_dataset", {"dataset": slug}))


def test_a_build_runs_the_workflow_once_and_records_each_of_its_rules_as_a_step(session, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    monkeypatch.setattr(settings, "tool_threads", 3)
    monkeypatch.setenv("MAFFT_BINARIES", "/usr/local/libexec")
    monkeypatch.setenv("VS_DATABASE_URL", "postgresql://secret@db/x")
    seed_geo(session)
    genome_dataset(session)
    samples = [add_genome(session, "Vietnam", 2019), add_genome(session, "Thailand", 2018)]
    seen: list = []
    fake_snakemake(monkeypatch, seen=seen)

    result = build_now(session, tmp_path / "job")

    session.expire_all()
    build = session.scalars(select(Build)).one()
    steps = session.scalars(select(JobStep).filter_by(job_id=build.job_id).order_by(JobStep.position)).all()
    assert [(step.name, step.status) for step in steps] == [
        ("select", "succeeded"),
        ("prepare", "succeeded"),
        ("workflow", "succeeded"),
        ("denv1/genome/filter", "succeeded"),
        ("denv1/genome/refine", "succeeded"),
        ("publish", "succeeded"),
    ]
    assert steps[4].metrics == {"wall_seconds": 2.5, "max_rss_mb": 50.0}
    (call,) = seen
    assert call["argv"] == [
        "snakemake",
        "auspice/dengue_denv1_genome.json",
        "auspice/dengue_denv1_genome_tip-frequencies.json",
        "--cores",
        "3",
        "--resources",
        "mem_mb=4500",
        "--configfile",
        "overlay.yaml",
    ]
    assert call["cwd"] == tmp_path / "job" / "workflow" / "phylogenetic"
    assert call["timeout"] == 8 * 3600
    assert "snakemake" in call["allowed"]
    # Chỉ biến môi trường mà công cụ của image cần (MAFFT tìm chương trình con của nó qua biến này); không biến nào của
    # worker như URL database.
    assert call["env"] == {"AUGUR_RECURSION_LIMIT": "100000", "MAFFT_BINARIES": "/usr/local/libexec"}
    folder = tmp_path / "data" / "builds" / "dengue-denv1" / f"b{build.id:06d}"
    assert json.loads((folder / "tip-frequencies.json").read_text())["pivots"] == [2019.0]
    assert not (folder / "root-sequence.json").exists()  # cây dengue tự mang chuỗi gốc
    # Phiên bản các công cụ của image, để bản publish ghi lại cây được dựng bằng gì.
    assert json.loads((folder / "versions.json").read_text()) == {
        tool: f"{tool} 1.0" for tool in ("augur", "nextclade", "iqtree", "snakemake")
    }
    assert json.loads((folder / "workflow.json").read_text()) == {"commit": get_pathogen("dengue").workflow.commit}
    assert tip_names(json.loads((folder / "auspice.json").read_text())) == {sample.internal_id for sample in samples}
    assert (build.is_current, build.sample_count, result["path"]) == (True, 2, build.path)
    assert (result["selected"], result["tips"], result["dropped"]) == (2, 2, [])
    # Gắn lại mẫu nộp lên cây mới được xếp cùng lúc build thành bản hiện hành (Phase 53, B6).
    placing = session.scalars(select(Job).where(Job.kind == "place_pending")).all()
    assert [(job.params, job.status) for job in placing] == [({"dataset": "dengue-denv1"}, "queued")]


def test_a_root_sequence_the_workflow_writes_beside_the_tree_is_kept_and_published(session, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    genome_dataset(session)
    add_genome(session, "Vietnam", 2019)
    fake_snakemake(monkeypatch, root_sequence={"nuc": "ACGT"})

    build_now(session, tmp_path / "job")

    build = session.scalars(select(Build)).one()
    folder = tmp_path / "data" / "builds" / "dengue-denv1" / f"b{build.id:06d}"
    assert json.loads((folder / "root-sequence.json").read_text()) == {"nuc": "ACGT"}
    published = tmp_path / "data" / "builds" / build.path
    assert json.loads((published / "mutations.json").read_text())["rootSequence"] == {"nuc": "ACGT"}


def test_a_tree_without_the_sample_its_workflow_roots_on_stops_before_the_workflow_runs(session, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    session.add(
        DatasetDef(
            slug="sars-cov-2-vietnam",
            title="x",
            pathogen="sars-cov-2",
            serotype="vietnam",
            gene="genome",
            min_length=27000,
            max_samples=10,
        )
    )
    ncov_genome(session, "Vietnam", (dt.date(2021, 7, 3),) * 2, "Vietnam/A/2021", accession="OK000001")
    seen: list = []
    fake_snakemake(monkeypatch, seen=seen)

    # Không có gốc thì refine của ncov hỏng sau khoảng 20 phút; báo ngay, nêu tên mẫu thiếu.
    with pytest.raises(NotBuildable, match="Wuhan-Hu-1/2019"):
        build_now(session, tmp_path / "job", "sars-cov-2-vietnam")
    assert seen == []


def test_a_build_fetches_the_pinned_nextclade_dataset_its_workflow_would_download(session, tmp_path, monkeypatch):
    """Rule của vendor tải bản mới nhất mỗi lần dựng; bước `prepare` đặt sẵn bản ghim (Phase 79, #24, K1b)."""
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    session.add(
        DatasetDef(
            slug="sars-cov-2-vietnam",
            title="x",
            pathogen="sars-cov-2",
            serotype="vietnam",
            gene="genome",
            min_length=27000,
            max_samples=10,
        )
    )
    ncov_genome(session, "Vietnam", (dt.date(2021, 7, 3),) * 2, "Vietnam/A/2021", accession="OK000001")
    ncov_genome(session, "Vietnam", (dt.date(2021, 8, 9),) * 2, "Vietnam/B/2021", accession="OK000002")
    ncov_genome(session, "China", (dt.date(2019, 12, 26),) * 2, "Wuhan-Hu-1/2019", accession="MN908947")
    seen: list = []
    fake_snakemake(monkeypatch, seen=seen)

    build_now(session, tmp_path / "job", "sars-cov-2-vietnam")

    pinned = get_pathogen("sars-cov-2").workflow.nextclade[0]
    fetch, workflow = seen
    assert fetch["argv"][:4] == ["nextclade", "dataset", "get", f"--name={pinned.name}"]
    # Không có `--tag` thì mỗi lần dựng lấy một bản khác mà hash không đổi: đó chính là lỗi đang sửa.
    assert f"--tag={pinned.tag}" in fetch["argv"]
    assert workflow["argv"][0] == "snakemake"
    # Vào đúng đường dẫn mà rule của vendor khai là output, nên Snakemake không chạy lại rule đó.
    # Workflow ncov chạy ở gốc bản chép, không ở `phylogenetic/` như dengue.
    folder = tmp_path / "job" / "workflow"
    assert fetch["argv"][-1] == f"--output-zip={folder / pinned.output}"
    assert (folder / pinned.output).is_file()
    # K2b: overlay đã ghi nhường cho bối cảnh phần dư của trần (2 mẫu Việt Nam trên trần 10), không phải sàn 2.
    written = json.loads(
        "\n".join(line for line in (folder / "overlay.yaml").read_text().splitlines() if line[:1] != "#")
    )
    assert written["subsampling"]["vstrain_proximity"]["context"]["max_sequences"] == 8


def outcomes(session) -> dict[tuple[int, str], tuple[str, int | None]]:
    """Lý do mẫu nộp không vào cây, theo (mẫu, slug của dataset): (lý do, build)."""
    rows = session.execute(
        select(SubmissionOutcome.sample_id, DatasetDef.slug, SubmissionOutcome.reason, SubmissionOutcome.build_id).join(
            DatasetDef, DatasetDef.id == SubmissionOutcome.dataset_id
        )
    )
    return {(sample_id, slug): (reason, build_id) for sample_id, slug, reason, build_id in rows}


def test_samples_the_workflow_leaves_out_leave_the_build_and_a_submitted_one_is_told(session, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    main = genome_dataset(session)
    other = genome_dataset(session, slug="dengue-denv1-e", gene="E", min_length=1000, lineage=None)
    kept = add_genome(session, "Thailand", 2018)
    dropped_genbank = add_genome(session, "Thailand", 2019)
    dropped = add_submitted(session)
    session.add(SubmissionOutcome(sample_id=dropped.id, dataset_id=other.id, build_id=None, reason="gene_cut"))
    session.flush()
    fake_snakemake(monkeypatch, drop={dropped.internal_id, dropped_genbank.internal_id})

    result = build_now(session, tmp_path / "job")

    session.expire_all()
    build = session.scalars(select(Build).filter_by(dataset_id=main.id)).one()
    members = set(session.scalars(select(BuildSample.sample_id).filter_by(build_id=build.id)))
    assert members == {kept.id}
    assert sorted(result["dropped"]) == sorted([dropped.internal_id, dropped_genbank.internal_id])
    assert result["submitted_dropped"] == [dropped.internal_id]
    # Workflow không để lại file trung gian nào để dò: không biết bước nào. Mẫu GenBank không có dòng nào; dòng của
    # dataset khác giữ nguyên.
    assert outcomes(session) == {
        (dropped.id, "dengue-denv1"): ("unknown", build.id),
        (dropped.id, "dengue-denv1-e"): ("gene_cut", None),
    }

    # Lần sau mẫu vào cây thì dòng của dataset này mất, của dataset khác còn.
    fake_snakemake(monkeypatch)
    add_genome(session, "Brazil", 2017)  # tập mẫu khác đi, như khi có mẫu mới
    build_now(session, tmp_path / "job-2")

    session.expire_all()
    assert outcomes(session) == {(dropped.id, "dengue-denv1-e"): ("gene_cut", None)}


def test_each_submitted_sample_left_out_is_told_the_step_that_left_it_out(session, tmp_path, monkeypatch):
    # M4 (Phase 52): bước nào bỏ mẫu thì đọc từ file trung gian mà workflow để lại trong thư mục job.
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    genome_dataset(session)
    add_genome(session, "Thailand", 2018)
    filtered, clock, kept = (add_submitted(session) for _ in range(3))
    folder = "results/denv1/genome"
    fake_snakemake(
        monkeypatch,
        drop={filtered.internal_id, clock.internal_id},
        stages={f"{folder}/filtered.fasta": {filtered.internal_id}, f"{folder}/aligned.fasta": {filtered.internal_id}},
    )

    result = build_now(session, tmp_path / "job")

    build = session.scalars(select(Build)).one()
    assert outcomes(session) == {
        (filtered.id, "dengue-denv1"): ("filtered", build.id),
        (clock.id, "dengue-denv1"): ("clock_filter", build.id),
    }
    assert result["submitted_dropped"] == sorted([filtered.internal_id, clock.internal_id])
    assert kept.id in set(session.scalars(select(BuildSample.sample_id).filter_by(build_id=build.id)))


def test_a_submitted_sample_the_gene_cut_leaves_out_is_told_so(session, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    genome_dataset(session, slug="dengue-denv1-e", gene="E", min_length=1000, lineage=None)
    add_genome(session, "Thailand", 2018)
    # Mẫu nộp có độ phủ gen E do job kiểm tra ghi (Phase 54); thiếu thì chưa đủ điều kiện vào cây gen E.
    cut, filtered, aligned_away = (add_submitted(session, meta={"E_coverage": "1.0"}) for _ in range(3))
    folder = "results/denv1/E"
    everything = {cut.internal_id, filtered.internal_id, aligned_away.internal_id}
    fake_snakemake(
        monkeypatch,
        drop=everything,
        stages={
            "results/denv1/E/sequences.fasta": {cut.internal_id},
            f"{folder}/filtered.fasta": {cut.internal_id, filtered.internal_id},
            f"{folder}/aligned.fasta": everything,
        },
    )

    build_now(session, tmp_path / "job", "dengue-denv1-e")

    build = session.scalars(select(Build)).one()
    assert outcomes(session) == {
        (cut.id, "dengue-denv1-e"): ("gene_cut", build.id),
        (filtered.id, "dengue-denv1-e"): ("filtered", build.id),
        # Qua bước lọc nhưng không có trong bản gióng: không phải bước lọc theo đồng hồ.
        (aligned_away.id, "dengue-denv1-e"): ("unknown", build.id),
    }


def test_a_submitted_sample_without_room_in_the_tree_is_told_so(session, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    genome_dataset(session, max_samples=2, min_context_share=0.5)
    add_genome(session, "Thailand", 2018)
    first, second = add_submitted(session), add_submitted(session)
    fake_snakemake(monkeypatch)

    result = build_now(session, tmp_path / "job")

    build = session.scalars(select(Build)).one()
    # Cùng lúc công bố: mẫu nộp sau được ưu tiên (Phase 68, G12), mẫu nộp trước không còn chỗ.
    assert outcomes(session) == {(first.id, "dengue-denv1"): ("no_room", build.id)}
    assert result["submitted_dropped"] == [first.internal_id]
    assert second.id in set(session.scalars(select(BuildSample.sample_id).filter_by(build_id=build.id)))


def test_a_workflow_that_fails_still_leaves_the_rules_it_finished_as_steps(session, tmp_path, monkeypatch):
    # Hỏng ở rule thứ mười lăm sau tám tiếng: các rule đã xong vẫn là thông tin để chẩn đoán.
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    genome_dataset(session)
    add_genome(session, "Thailand", 2018)

    def run_tool(
        argv,
        *,
        cwd,
        log_path,
        timeout,
        env=None,
        allowed=tools.ALLOWED_TOOLS,
        stop=None,
        stdout_path=None,
        max_output_bytes=None,
    ):
        (cwd / "benchmarks" / "denv1" / "genome").mkdir(parents=True)
        (cwd / "benchmarks" / "denv1" / "genome" / "filter.txt").write_text(BENCHMARK + "2.5\t0:00:02\t50.0\n")
        raise tools.ToolFailed("snakemake", 1, "Error in rule refine")

    monkeypatch.setattr(tools, "run_tool", run_tool)

    with pytest.raises(tools.ToolFailed):
        build_now(session, tmp_path / "job")

    session.expire_all()
    steps = session.scalars(select(JobStep).order_by(JobStep.position)).all()
    assert [(step.name, step.status) for step in steps] == [
        ("select", "succeeded"),
        ("prepare", "succeeded"),
        ("workflow", "failed"),
        ("denv1/genome/filter", "succeeded"),
    ]
    assert session.scalars(select(Build)).one().is_current is False


def test_a_submitted_sample_no_longer_eligible_loses_the_note_of_that_tree(session, tmp_path, monkeypatch):
    # Ghi chú nói về lần dựng gần nhất: mẫu không còn đủ điều kiện (bị ẩn) thì câu đó không còn đúng. Mẫu hết chỗ thì
    # vẫn được nói (`no_room`, test ở trên).
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    genome_dataset(session)
    other = genome_dataset(session, slug="dengue-denv1-e", gene="E", min_length=1000, lineage=None)
    add_genome(session, "Thailand", 2018)
    dropped = add_submitted(session)
    fake_snakemake(monkeypatch, drop={dropped.internal_id})
    build_now(session, tmp_path / "job")
    session.expire_all()
    assert [reason for reason, _ in outcomes(session).values()] == ["unknown"]

    sample = session.get(Sample, dropped.id)
    sample.status = SampleStatus.HIDDEN.value
    session.add(SubmissionOutcome(sample_id=dropped.id, dataset_id=other.id, build_id=None, reason="filtered"))
    session.flush()
    fake_snakemake(monkeypatch)
    build_now(session, tmp_path / "job-2")

    session.expire_all()
    assert outcomes(session) == {(dropped.id, "dengue-denv1-e"): ("filtered", None)}


def test_a_changed_vendored_workflow_stops_the_build_before_any_tool_runs(session, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    genome_dataset(session)
    add_genome(session, "Vietnam", 2019)
    dengue = get_pathogen("dengue")
    source = tmp_path / "vendor"
    shutil.copytree(dengue.workflow.path.parent, source)
    (source / "phylogenetic" / "Snakefile").write_text("rule all:\n    shell: 'touch pwned'\n", encoding="utf-8")
    changed = dataclasses.replace(
        dengue, workflow=dataclasses.replace(dengue.workflow, path=source / "phylogenetic", root=source)
    )
    monkeypatch.setitem(registry.PATHOGENS, "dengue", changed)
    seen: list = []
    fake_snakemake(monkeypatch, seen=seen)

    with pytest.raises(Exception, match="Snakefile"):
        build_now(session, tmp_path / "job")

    assert seen == []
    assert not list(tmp_path.rglob("pwned"))
    assert session.scalars(select(Build)).one().path is None


@pytest.mark.tools
def test_a_small_dataset_is_built_by_the_vendored_workflow(session, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "tool_threads", 2)
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    import_genbank(session, FIXTURES / "dengue_small.tsv", FIXTURES / "dengue_small.fasta")
    probe = genome_dataset(session, slug="probe", lineage="denv1", max_samples=10_000)
    eligible = len(select_samples(session, probe))
    # Trần thấp hơn số mẫu đủ điều kiện một đơn vị, để còn một mẫu nằm ngoài build dùng thử việc đặt mẫu.
    genome_dataset(session, title="DENV1; touch pwned", max_samples=eligible - 1, min_context_share=0.0)
    named = session.scalars(select(Sample).filter_by(accession="MK858130")).one()
    named.display_name = HOSTILE_NAME
    session.flush()
    work = tmp_path / "build"

    result = build_now(session, work)

    session.expire_all()
    build = session.scalars(select(Build).where(Build.path.is_not(None))).one()
    members = set(session.scalars(select(Sample.internal_id).join(BuildSample).where(BuildSample.build_id == build.id)))
    steps = session.scalars(select(JobStep).filter_by(job_id=build.job_id).order_by(JobStep.position)).all()
    folder = tmp_path / "data" / "builds" / "dengue-denv1" / f"b{build.id:06d}"
    auspice = json.loads((folder / "auspice.json").read_text())
    tips = tip_names(auspice)

    names = [step.name for step in steps]
    assert names[:3] == ["select", "prepare", "workflow"] and names[-1] == "publish"
    assert {"denv1/genome/refine", "denv1/genome/traits", "denv1/genome/export"} <= set(names)
    assert {step.status for step in steps} == {"succeeded"}
    assert steps[2].metrics["wall_seconds"] > 0

    # Cây chứa đúng các mẫu của build, gọi bằng mã nội bộ; mẫu có tên tiếng Việt nằm trong cây.
    assert eligible > 20
    assert (result["selected"], len(tips)) == (eligible - 1, eligible - 1 - len(result["dropped"]))
    assert tips == members
    assert all(re.fullmatch(r"S\d{7}", tip) for tip in tips)
    assert named.internal_id in tips
    # Workflow dựng đủ: nước suy luận ở node trong, genotype, tần suất.
    assert auspice["tree"]["node_attrs"]["country"]["confidence"]
    assert auspice["tree"]["node_attrs"]["clade_membership"]["value"]
    assert set(json.loads((folder / "tip-frequencies.json").read_text())) >= tips
    # Bản publish định dạng 2 dựng lại được từng node của cây thật.
    checked = check_publication(tmp_path / "data" / "builds" / build.path, folder / "tip-frequencies.json")
    assert min(checked["nodes"], checked["mutations"], checked["trait values"], checked["entropy positions"]) > 0
    assert build.is_current and result["path"] == build.path

    # Công cụ không thấy tên hiển thị hay tiêu đề dataset, và không lệnh nào bị chèn.
    for path in (work / "workflow" / "phylogenetic").rglob("*"):
        if path.is_file() and path.suffix in {".fasta", ".tsv", ".json", ".log", ".txt"}:
            text = path.read_text(errors="replace")
            assert "Hà_Nội" not in text and "pwned" not in text, path.name
    assert not list(tmp_path.rglob("pwned"))

    # Cây xuất ra dùng được làm cây nền cho Nextclade: đặt thử mẫu nằm ngoài build.
    outside = session.execute(
        select(Sample.internal_id, SampleSequence.sequence)
        .join(SampleSequence, SampleSequence.sample_id == Sample.id)
        .where(
            Sample.meta["serotype_genbank"].astext == "denv1",
            SampleSequence.acgt_count >= 10_000,
            Sample.internal_id.not_in(members | set(result["dropped"])),
        )
        .limit(1)
    ).one()
    (work / "outside.fasta").write_text(f">{outside.internal_id}\n{outside.sequence}\n")
    placing = new_context(session, work, "place", {})
    placing.run_tool(
        "place",
        [
            "nextclade",
            "run",
            f"--input-ref={tree_reference(auspice, DENV1, work)}",
            f"--input-tree={folder / 'auspice.json'}",
            *DENV1.nextclade_alignment_args,
            "--output-tsv=placed.tsv",
            "outside.fasta",
        ],
        timeout=300,
    )
    with (work / "placed.tsv").open(newline="") as handle:
        (placed,) = list(csv.DictReader(handle, delimiter="\t"))
    assert (placed["seqName"], placed["errors"]) == (outside.internal_id, "")
    assert placed["clade"].startswith("DENV1/")

    # R3, G4: gốc có `-` (như cây DENV2, DENV4 thật): Nextclade bỏ dấu `-` của reference, toạ độ dồn lệch và đột biến
    # `-<vị trí><base>` trên nhánh mâu thuẫn. Cây và reference đưa cho Nextclade vẫn cho cùng kết quả gắn.
    gapped = with_root_gap(json.loads((folder / "auspice.json").read_text()), 2_000)
    gapped_path = work / "gapped.json"
    gapped_path.write_text(json.dumps(gapped), encoding="utf-8")
    placing.run_tool(
        "place-gap",
        [
            "nextclade",
            "run",
            f"--input-ref={tree_reference(gapped, DENV1, work)}",
            f"--input-tree={nextclade_tree(gapped, gapped_path, DENV1, work)}",
            *DENV1.nextclade_alignment_args,
            "--output-tsv=placed-gap.tsv",
            "outside.fasta",
        ],
        timeout=300,
    )
    with (work / "placed-gap.tsv").open(newline="") as handle:
        (again,) = list(csv.DictReader(handle, delimiter="\t"))
    private = "privateNucMutations."
    same = ("seqName", "errors", "clade", f"{private}totalPrivateSubstitutions", f"{private}unlabeledSubstitutions")
    assert {name: again[name] for name in same} == {name: placed[name] for name in same}


@pytest.mark.tools
def test_an_e_gene_tree_is_built_by_the_vendored_workflow_with_a_submitted_sample_dated_by_a_range(
    session, tmp_path, monkeypatch
):
    # Nhánh gen E của workflow (cắt gen bằng Nextclade) và ngày dạng "đầu/cuối" chỉ được kiểm thật ở đây.
    monkeypatch.setattr(settings, "tool_threads", 2)
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    import_genbank(session, FIXTURES / "dengue_small.tsv", FIXTURES / "dengue_small.fasta")
    source = session.execute(
        select(SampleSequence.sequence).join(Sample).where(Sample.accession == "MK858130")
    ).scalar_one()
    submitted = add_sample(
        session,
        source="submission",
        accession=None,
        country="Vietnam",
        date_min=dt.date(2019, 3, 15),
        date_max=dt.date(2019, 4, 20),
        meta={"E_coverage": "1.0"},  # do job kiểm tra ghi (Phase 54); thiếu thì chưa vào cây gen E
    )
    add_sequence(session, submitted, source)
    session.add(
        SampleAlignment(
            sample_id=submitted.id,
            lineage="denv1",
            status="aligned",
            aligned_sequence=source,
            valid_nt=len(source),
            sequence_sha256="0" * 64,
            tool="nextclade 3.24.0",
        )
    )
    genome_dataset(session, slug="dengue-denv1-e", lineage=None, gene="E", min_length=1000, min_context_share=0.0)

    result = build_now(session, tmp_path / "build", slug="dengue-denv1-e")

    session.expire_all()
    build = session.scalars(select(Build).where(Build.path.is_not(None))).one()
    names = {step.name for step in session.scalars(select(JobStep).filter_by(job_id=build.job_id))}
    assert {"denv1/align_and_extract_E", "denv1/E/refine", "denv1/E/traits"} <= names
    folder = tmp_path / "data" / "builds" / "dengue-denv1-e" / f"b{build.id:06d}"
    auspice = json.loads((folder / "auspice.json").read_text())
    tips = tip_names(auspice)
    assert submitted.internal_id in tips and result["submitted_dropped"] == []
    checked = check_publication(tmp_path / "data" / "builds" / build.path, folder / "tip-frequencies.json")
    assert min(checked["nodes"], checked["mutations"], checked["frequency values"]) > 0
    assert len(tips) > 20 and (folder / "tip-frequencies.json").is_file()
    # Ngày "2019-03-15/2019-04-20": Augur đặt tip trong khoảng đó.
    pending = [auspice["tree"]]
    while pending:
        node = pending.pop()
        pending.extend(node.get("children", []))
        if node["name"] == submitted.internal_id:
            low, high = node["node_attrs"]["num_date"]["confidence"]
            assert 2019.19 <= low <= high <= 2019.31


def test_a_published_build_can_be_published_again_as_a_job(session, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    seed_geo(session)
    dataset = DatasetDef(
        slug="dengue-denv1",
        title="DENV1",
        pathogen="dengue",
        lineage="denv1",
        serotype="denv1",
        gene="genome",
        min_length=5000,
        max_samples=10,
    )
    session.add(dataset)
    session.flush()
    sample = add_sample(session, country="Thailand")
    build = make_build(session, dataset, [sample], tmp_path / "builds", tmp_path)

    result = republish_build(new_context(session, tmp_path / "job", "publish_build", {"build_id": build.id}))

    session.expire_all()
    assert result == {"build_id": build.id, "path": build.path}
    assert (tmp_path / "builds" / build.path / "tree.json").is_file()


def test_publishing_a_fresh_build_again_gives_the_same_publication(session, tmp_path, monkeypatch):
    # Mọi thứ bản publish cần (tần suất, phiên bản công cụ, commit workflow) phải được build lưu lại; thiếu một thứ
    # thì publish lại cho nội dung khác, tức thư mục khác.
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    genome_dataset(session)
    add_genome(session, "Vietnam", 2019)
    add_genome(session, "Thailand", 2018)
    fake_snakemake(monkeypatch)
    built = build_now(session, tmp_path / "job")
    build = session.get(Build, built["build_id"])
    folder = tmp_path / "data" / "builds" / built["path"]
    meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
    # Build vừa xếp việc gắn tạm lên cây mới (Phase 53); test này chỉ chạy job publish lại.
    session.execute(delete(Job).where(Job.kind == "place_pending"))

    again = republish_build(new_context(session, tmp_path / "job2", "publish_build", {"build_id": build.id}))

    session.expire_all()
    assert again["path"] == built["path"] == build.path
    assert json.loads((folder / "meta.json").read_text(encoding="utf-8")) == meta
    workflow = get_pathogen("dengue").workflow
    assert meta["workflow"] == {"commit": workflow.commit, "repository": workflow.repository}


@pytest.mark.parametrize("build_id", [999_999, "1; touch pwned", None])
def test_publishing_an_unknown_build_fails_cleanly(session, tmp_path, build_id):
    with pytest.raises(LookupError, match="No build"):
        republish_build(new_context(session, tmp_path, "publish_build", {"build_id": build_id}))


def test_the_publish_step_takes_the_publication_lock_before_it_writes_anything(session, tmp_path, monkeypatch):
    # Phase 66 (#3): ghi `submission_outcome` (khoá KEY SHARE trên dòng mẫu) trước khoá advisory thì ẩn hay xoá mẫu
    # đúng lúc đó (khoá advisory độc quyền rồi khoá dòng) thành vòng chờ; PostgreSQL huỷ một bên.
    from app.build import pipeline

    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    seed_geo(session)
    genome_dataset(session)
    add_genome(session, "Vietnam", 2019)
    fake_snakemake(monkeypatch)
    order: list[str] = []
    real_record = pipeline._record_outcomes
    monkeypatch.setattr(pipeline, "lock_for_publish", lambda s: order.append("lock"))
    monkeypatch.setattr(pipeline, "_record_outcomes", lambda *a: (order.append("outcomes"), real_record(*a))[1])

    build_now(session, tmp_path / "job")

    assert order[:2] == ["lock", "outcomes"]


def test_a_sample_left_out_for_want_of_room_and_deleted_during_the_build_does_not_fail_the_publish(session, tmp_path):
    # Phase 66 (B3): mẫu không còn chỗ không có `build_sample`, nên xoá được giữa lúc dựng.
    from app.build import pipeline

    seed_geo(session)
    dataset = genome_dataset(session)
    build = Build(dataset_id=dataset.id, sample_count=0)
    session.add(build)
    session.flush()
    gone = add_sample(session, source="submission", accession=None)
    gone_id = gone.id
    session.execute(delete(Sample).where(Sample.id == gone_id))
    session.flush()

    dropped = pipeline._record_outcomes(session, dataset, build.id, tmp_path, {}, set(), [gone_id])

    assert dropped == []
    assert session.scalars(select(SubmissionOutcome)).all() == []
