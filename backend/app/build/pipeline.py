"""Job dựng cây cho một dataset: chạy workflow của Nextstrain đã chép vào repo (ADR-011).

Các bước của job: `select` (chọn mẫu, ghi build), `prepare` (chép và kiểm workflow, viết đầu vào), `workflow`
(Snakemake chạy mọi rule), mỗi rule một bước con đọc từ benchmark của nó, rồi `publish`. Công cụ chỉ thấy mã nội
bộ; thuộc tính của mẫu được ghép vào lúc publish.
"""

import json
import os
import shutil
from typing import Any

from sqlalchemy import delete, func, or_, select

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
from app.build.selection import NotBuildable, require_buildable
from app.build.workflow import (
    WORKFLOW_TIMEOUT,
    prepare_workflow,
    read_benchmarks,
    snakemake_command,
    targets,
    write_overlay,
)
from app.config import settings
from app.jobs import tools
from app.jobs.steps import JobContext
from app.models import Build, BuildSample, DatasetDef, Sample

# Cây lớn làm Bio.Phylo vượt giới hạn đệ quy mặc định của Python (như ở phép đo P1).
_AUGUR_ENV = {"AUGUR_RECURSION_LIMIT": "100000"}
# Biến môi trường của image mà công cụ trong workflow cần, được chuyển nguyên từ worker. Chỉ những biến có tên ở đây:
# công cụ không thừa hưởng môi trường của worker, nơi có URL và mật khẩu database (`app/jobs/tools.py`).
# MAFFT (`augur align`) tìm các chương trình con của nó qua `MAFFT_BINARIES`.
_IMAGE_ENV = ("MAFFT_BINARIES",)


def _workflow_env() -> dict[str, str]:
    return _AUGUR_ENV | {name: os.environ[name] for name in _IMAGE_ENV if name in os.environ}


DROPPED_FROM = "dropped_from"  # khoá trong `sample.meta`: các dataset mà lần dựng gần nhất không giữ mẫu nộp này


def tip_names(auspice: dict[str, Any]) -> set[str]:
    """Tên các tip của một cây Auspice v2. Duyệt bằng ngăn xếp: cây thật có thể sâu hàng nghìn tầng."""
    names: set[str] = set()
    pending = [auspice["tree"]]
    while pending:
        node = pending.pop()
        children = node.get("children")
        if children:
            pending.extend(children)
        else:
            names.add(node["name"])
    return names


def _note_submitted(session, slug: str, members: dict[str, int], tips: set[str]) -> list[str]:
    """Ghi vào `meta` của mẫu nộp dataset nào đã không giữ nó ở lần dựng này; mẫu vào cây, hay không còn được chọn,
    thì mất ghi chú của dataset đó (ghi chú chỉ nói về lần dựng gần nhất).

    Trả về mã nội bộ của các mẫu nộp bị bỏ. Các khoá khác của `meta` giữ nguyên.
    """
    dropped = []
    submitted = session.scalars(
        select(Sample)
        .where(
            Sample.source == "submission",
            or_(Sample.id.in_(members.values()), Sample.meta[DROPPED_FROM].contains([slug])),
        )
        .with_for_update()
    )
    for sample in submitted:
        slugs = set(sample.meta.get(DROPPED_FROM, []))
        if sample.internal_id in tips or sample.internal_id not in members:
            slugs.discard(slug)
        else:
            slugs.add(slug)
            dropped.append(sample.internal_id)
        meta = {key: value for key, value in sample.meta.items() if key != DROPPED_FROM}
        sample.meta = meta | ({DROPPED_FROM: sorted(slugs)} if slugs else {})
    return sorted(dropped)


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
        build = start_build(session, dataset, context.job.id)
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
        write_overlay(phylogenetic, dataset, root=root)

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
        submitted_dropped = _note_submitted(session, dataset.slug, members, tips)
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
        path = publish_build(session, build)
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
