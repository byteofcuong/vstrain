"""Job dựng cây cho một dataset: chạy workflow của Nextstrain đã chép vào repo (ADR-011).

Các bước của job: `select` (chọn mẫu, ghi build), `prepare` (chép và kiểm workflow, viết đầu vào), `workflow`
(Snakemake chạy mọi rule), mỗi rule một bước con đọc từ benchmark của nó, rồi `publish`. Công cụ chỉ thấy mã nội
bộ; thuộc tính của mẫu được ghép vào lúc publish.
"""

import json
import os
import shutil
from pathlib import Path
from typing import Any

from sqlalchemy import delete, func, select

from app.build.deep_json import load_json
from app.build.inputs import root_sample, start_build, write_inputs
from app.build.publish import (
    FREQUENCIES_SOURCE,
    ROOT_SEQUENCE_SOURCE,
    VERSIONS_SOURCE,
    WORKFLOW_SOURCE,
    publish_build,
    store_tree,
)
from app.build.selection import SUBMISSION, NotBuildable, choose, require_buildable
from app.build.tree_prune import tip_names
from app.build.workflow import (
    WORKFLOW_TIMEOUT,
    adapter_for,
    prepare_workflow,
    read_benchmarks,
    snakemake_command,
    targets,
    write_overlay,
)
from app.config import settings
from app.jobs import tools
from app.jobs.steps import JobContext
from app.models import Build, BuildSample, DatasetDef, OutcomeReason, Sample, SubmissionOutcome
from app.pathogens.registry import Pathogen
from app.samples.queries import lock_for_publish

# Tải một bộ dữ liệu Nextclade (vài chục MB).
_NEXTCLADE_TIMEOUT = 600
# Cây lớn làm Bio.Phylo vượt giới hạn đệ quy mặc định của Python (như ở phép đo P1).
_AUGUR_ENV = {"AUGUR_RECURSION_LIMIT": "100000"}
# Biến môi trường của image mà công cụ trong workflow cần, được chuyển nguyên từ worker. Chỉ những biến có tên ở đây:
# công cụ không thừa hưởng môi trường của worker, nơi có URL và mật khẩu database (`app/jobs/tools.py`).
# MAFFT (`augur align`) tìm các chương trình con của nó qua `MAFFT_BINARIES`.
_IMAGE_ENV = ("MAFFT_BINARIES",)


def _workflow_env() -> dict[str, str]:
    return _AUGUR_ENV | {name: os.environ[name] for name in _IMAGE_ENV if name in os.environ}


def _fasta_names(path: Path) -> set[str]:
    """Tên các bản ghi của một file FASTA (đến khoảng trắng đầu tiên của dòng tiêu đề)."""
    names = set()
    with path.open(encoding="ascii", errors="replace") as handle:
        for line in handle:
            if line.startswith(">"):
                names.add(line[1:].split(maxsplit=1)[0] if line[1:].strip() else "")
    return names


def _drop_reasons(folder: Path, dataset: DatasetDef, missing: list[str]) -> dict[str, str]:
    """Bước nào của workflow đã bỏ từng mẫu trong `missing` (mã nội bộ), đọc từ file trung gian trong `folder`."""
    stages = adapter_for(require_buildable(dataset)).drop_stages(dataset)
    reasons = dict.fromkeys(missing, OutcomeReason.UNKNOWN.value)
    if not stages:
        return reasons
    undecided = set(missing)
    for relative, reason in stages:
        path = folder / relative
        if not path.is_file():
            return reasons  # bước đó không để lại file: các mẫu còn lại không biết bị bỏ ở đâu
        present = _fasta_names(path)
        for internal_id in sorted(undecided - present):
            reasons[internal_id] = reason
        undecided &= present
    # Có trong bản gióng mà cây được dựng từ, nhưng không có trong cây: `refine` loại vì lệch đồng hồ.
    for internal_id in undecided:
        reasons[internal_id] = OutcomeReason.CLOCK_FILTER.value
    return reasons


def _record_outcomes(
    session, dataset: DatasetDef, build_id: int, folder: Path, members: dict[str, int], tips: set[str], overflow
) -> list[str]:
    """Ghi vì sao lần dựng này không có từng mẫu nộp đủ điều kiện (`submission_outcome`), thay mọi dòng cũ của
    dataset: mỗi dòng nói về lần dựng gần nhất, nên mẫu đã vào cây hay không còn đủ điều kiện thì mất dòng.

    Trả về mã nội bộ của các mẫu nộp không vào cây, kể cả mẫu không còn chỗ.
    """
    submitted = set(
        session.scalars(select(Sample.internal_id).where(Sample.id.in_(members.values()), Sample.source == SUBMISSION))
    )
    reasons = _drop_reasons(folder, dataset, sorted(submitted - tips))
    rows = {members[internal_id]: reason for internal_id, reason in reasons.items()}
    rows |= dict.fromkeys(overflow, OutcomeReason.NO_ROOM.value)
    # Mẫu không còn chỗ không có `build_sample`, nên có thể đã bị xoá trong lúc workflow chạy (Phase 66, B3).
    existing = set(session.scalars(select(Sample.id).where(Sample.id.in_(rows))))
    rows = {sample_id: reason for sample_id, reason in rows.items() if sample_id in existing}
    session.execute(delete(SubmissionOutcome).where(SubmissionOutcome.dataset_id == dataset.id))
    session.add_all(
        SubmissionOutcome(sample_id=sample_id, dataset_id=dataset.id, build_id=build_id, reason=reason)
        for sample_id, reason in rows.items()
    )
    session.flush()
    names = dict(session.execute(select(Sample.id, Sample.internal_id).where(Sample.id.in_(rows))).all())
    return sorted(names[sample_id] for sample_id in rows)


def fetch_nextclade(context: JobContext, pathogen: Pathogen, phylogenetic: Path) -> None:
    """Tải bộ dữ liệu Nextclade bản ghim vào đúng file mà rule của workflow khai là `output` (Phase 79, #24).

    Rule đó không có input nào, nên Snakemake thấy file đã có là bỏ qua nó: workflow dùng bản đã ghim mà `vendor/`
    không phải sửa. Mầm bệnh không khai `workflow.nextclade` (dengue, sởi) thì không có gì để tải.
    """
    for index, item in enumerate(pathogen.workflow.nextclade, start=1):
        target = phylogenetic / item.output
        target.parent.mkdir(parents=True, exist_ok=True)
        context.run_tool(
            # Số thứ tự giữ tên bước (và tên file log) khác nhau khi một workflow ghim nhiều bộ dữ liệu.
            f"nextclade-{index}",
            [
                "nextclade",
                "dataset",
                "get",
                f"--name={item.name}",
                # Không có `--tag` thì mỗi lần dựng lấy bản mới nhất, và cây đổi mà `inputs_hash` không đổi.
                f"--tag={item.tag}",
                f"--output-zip={target}",
            ],
            timeout=_NEXTCLADE_TIMEOUT,
        )


def build_dataset(context: JobContext) -> dict[str, Any]:
    """Job dựng một build mới cho dataset có slug ở tham số `dataset`."""
    context.check_params("dataset")
    session = context.session
    slug = context.params.get("dataset")
    dataset = session.scalars(select(DatasetDef).filter_by(slug=slug)).one_or_none()
    if dataset is None:
        raise LookupError(f"No dataset with slug {slug!r}")
    # Trước bước đầu tiên: một job đã nằm sẵn trong hàng đợi cũng không để lại build hay bước dở nào.
    pathogen = require_buildable(dataset)

    with context.step("select"):
        # `choose` giữ khoá chọn mẫu tới commit bên dưới: lần xoá mẫu chạy cùng lúc chờ, rồi thấy mẫu đã vào build.
        selection = choose(session, dataset)
        build = start_build(session, dataset, context.job.id, selection)
        build_id = build.id
        session.commit()
    with context.step("prepare") as step:
        workflow = pathogen.workflow
        root = workflow.root or workflow.path.parent
        phylogenetic = prepare_workflow(root, context.work_dir, workflow.path.relative_to(root).as_posix())
        step.metrics["samples"] = selected = write_inputs(session, build_id, dataset, phylogenetic / "data")
        root = root_sample(session, build_id, dataset)
        if pathogen.always_include and root is None:
            # Workflow đặt gốc cây theo mẫu này (ncov: `refine.root`); thiếu nó thì refine hỏng sau khoảng 20 phút.
            raise NotBuildable(
                f"{dataset.slug}: the workflow roots its tree on {pathogen.always_include[0]}, not in this build"
            )
        home = sum(1 for choice in selection.choices if choice.role == "home")
        write_overlay(phylogenetic, dataset, root=root, home=home)
    # Sau bước `prepare` (một bước riêng cho mỗi lần tải): build không dựng được thì không tải gì cả.
    fetch_nextclade(context, pathogen, phylogenetic)

    try:
        context.run_tool(
            "workflow",
            snakemake_command(dataset, threads=settings.tool_threads),
            timeout=WORKFLOW_TIMEOUT,
            env=_workflow_env(),
            cwd=phylogenetic,
        )
    finally:
        # Cả khi workflow hỏng: các rule đã xong (Snakemake chỉ ghi benchmark của rule xong) giúp chẩn đoán.
        for name, metrics in read_benchmarks(phylogenetic / "benchmarks"):
            context.record_step(name, metrics)

    tree_target, frequencies_target = targets(dataset)
    with context.step("publish") as step:
        # Trước mọi lần ghi (Phase 66, #3): `submission_outcome` giữ khoá KEY SHARE trên dòng mẫu, mà ẩn hay xoá mẫu lấy
        # khoá advisory độc quyền rồi mới khoá dòng. Lấy khoá advisory sau lần ghi đó là vòng chờ.
        lock_for_publish(session)
        auspice_path = phylogenetic / tree_target
        tips = tip_names(load_json(auspice_path.read_bytes()))
        # Workflow có thể bỏ mẫu (lọc, không cắt được gen, lệch đồng hồ): build chỉ giữ mẫu thật sự có trong cây.
        members = dict(
            session.execute(
                select(Sample.internal_id, Sample.id)
                .join(BuildSample, BuildSample.sample_id == Sample.id)
                .where(BuildSample.build_id == build_id)
            ).all()
        )
        dropped = sorted(set(members) - tips)
        submitted_dropped = _record_outcomes(
            session, dataset, build_id, phylogenetic, members, tips, selection.overflow
        )
        if dropped:
            session.execute(
                delete(BuildSample).where(
                    BuildSample.build_id == build_id,
                    BuildSample.sample_id.in_([members[internal_id] for internal_id in dropped]),
                )
            )
        build = session.get(Build, build_id)
        build.sample_count = len(tips)
        build.finished_at = func.now()
        session.flush()
        # Thư mục làm việc của job là đồ dùng một lần; cây và tần suất được chép sang chỗ bền vững rồi mới publish.
        stored = store_tree(dataset, build, auspice_path)
        shutil.copyfile(phylogenetic / frequencies_target, stored.parent / FREQUENCIES_SOURCE)
        # Workflow ncov ghi chuỗi gốc ra file riêng cạnh cây; dengue và sởi để nó trong cây.
        root_sequence = auspice_path.with_name(f"{auspice_path.stem}_root-sequence.json")
        if root_sequence.is_file():
            shutil.copyfile(root_sequence, stored.parent / ROOT_SEQUENCE_SOURCE)
        versions = tools.tool_versions(context.work_dir)
        (stored.parent / VERSIONS_SOURCE).write_text(json.dumps(versions), encoding="utf-8")
        (stored.parent / WORKFLOW_SOURCE).write_text(json.dumps({"commit": pathogen.workflow.commit}), encoding="utf-8")
        path = publish_build(session, build, queue_placement=True)
        step.metrics.update({"tips": len(tips), "dropped": len(dropped)})

    return {
        "build_id": build_id,
        "selected": selected,
        "tips": len(tips),
        "dropped": dropped,
        "submitted_dropped": submitted_dropped,
        "path": path,
    }


def republish_build(context: JobContext) -> dict[str, Any]:
    """Job publish lại một build đã dựng (tham số `build_id`), sau khi sửa địa danh hay tên mẫu trong DB."""
    context.check_params("build_id")
    build_id = context.params.get("build_id")
    build = context.session.get(Build, build_id) if isinstance(build_id, int) else None
    if build is None:
        raise LookupError(f"No build with id {build_id!r}")
    with context.step("publish"):
        path = publish_build(context.session, build)
    return {"build_id": build.id, "path": path}
