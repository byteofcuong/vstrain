"""Các loại job mà worker biết chạy. Tên loại job là khoá của `HANDLERS`."""

from typing import Any

from app.build.pipeline import build_dataset, republish_build
from app.jobs.steps import Handler, JobContext
from app.jobs.tools import VERSION_COMMANDS
from app.samples.source import ingest_genbank
from app.submissions.ingest import ingest_sample
from app.submissions.placement import place_pending


def tool_versions(context: JobContext) -> dict[str, Any]:
    """Ghi phiên bản các công cụ sinh học trong image worker; dùng để kiểm tra worker sau khi triển khai."""
    context.check_params()
    versions = {}
    for tool, command in VERSION_COMMANDS.items():
        result = context.run_tool(tool, command, timeout=60)
        versions[tool] = result.log_tail.strip().splitlines()[0]
    return versions


HANDLERS: dict[str, Handler] = {
    # Dựng cây; việc gắn lại các mẫu nộp lên cây mới được xếp trong cùng commit với lúc build thành bản hiện hành
    # (`publish_build(..., queue_placement=True)`): chỗ gắn tạm chỉ có nghĩa với cây của đúng một build.
    "build_dataset": build_dataset,
    "ingest_genbank": ingest_genbank,
    "ingest_sample": ingest_sample,
    "place_pending": place_pending,
    "publish_build": republish_build,
    "tool_versions": tool_versions,
}
