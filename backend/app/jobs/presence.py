"""Dấu hiệu còn sống của worker, và phần về worker của `/api/health`.

Mỗi worker ghi lần cuối nó được thấy vào dòng của vai mình: khi khởi động, trong vòng lặp, và ở mỗi nhịp báo của
job đang chạy (một lần dựng cây kéo dài hàng chục phút mà vòng lặp không quay lại). Mọi mốc thời gian lấy theo giờ
của database, nên đồng hồ của các container lệch nhau cũng không làm sai phép so.
"""

import datetime as dt
from collections.abc import Iterable
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import Job, JobStatus, WorkerPresence

# Im lặng lâu hơn thế thì vai bị coi là đã chết. Nhịp của worker là 30 giây khi rảnh và 15 giây khi chạy job.
SILENT_AFTER = dt.timedelta(minutes=5)
# Vai im lặng lâu hơn thế bị quên: nó không còn được triển khai, không nên làm hệ thống "degraded" mãi.
FORGET_AFTER = dt.timedelta(days=7)


def role_of(kinds: frozenset[str] | None) -> str:
    """Vai của worker: `all` khi nó nhận mọi loại job, không thì các loại nó nhận, sắp xếp, nối bằng dấu phẩy."""
    return "all" if kinds is None else ",".join(sorted(kinds))


def report(session: Session, role: str, name: str) -> None:
    """Ghi rằng worker của `role` vừa còn sống; bên gọi commit."""
    statement = insert(WorkerPresence).values(role=role, name=name, seen_at=func.now())
    session.execute(
        statement.on_conflict_do_update(
            index_elements=[WorkerPresence.role], set_={"name": statement.excluded.name, "seen_at": func.now()}
        )
    )


def purge_silent(session: Session, older_than: dt.timedelta = FORGET_AFTER) -> int:
    """Xoá dòng của các vai im lặng lâu hơn `older_than`; trả về số dòng bị xoá."""
    result = session.execute(delete(WorkerPresence).where(WorkerPresence.seen_at < func.now() - older_than))
    return result.rowcount


def expected_roles(setting: str) -> list[str]:
    """Đọc danh sách vai được chờ từ cấu hình: các vai cách nhau bởi dấu chấm phẩy, bỏ khoảng trắng và phần rỗng."""
    return [role.strip() for role in setting.split(";") if role.strip()]


def health(session: Session, expected: Iterable[str] = ()) -> dict[str, Any]:
    """Tình trạng của các worker và hàng đợi, như `/api/health` trả về (trừ phần database).

    `degraded` khi một vai im lặng quá `SILENT_AFTER`, khi một vai trong `expected` không có dòng nào (chưa từng báo,
    hoặc đã bị quên sau một tuần im lặng), hoặc khi không có vai nào. Tuổi của job chờ lâu nhất chỉ để xem: một lần
    dựng cây dài làm các job khác chờ lâu là chuyện bình thường.
    """
    silence = func.extract("epoch", func.now() - WorkerPresence.seen_at)
    workers = {}
    for role, seconds in session.execute(select(WorkerPresence.role, silence).order_by(WorkerPresence.role)):
        status = "silent" if seconds > SILENT_AFTER.total_seconds() else "ok"
        workers[role] = {"status": status, "lastSeenSeconds": round(float(seconds))}
    for role in expected:
        workers.setdefault(role, {"status": "missing", "lastSeenSeconds": None})

    oldest = session.scalar(
        select(func.extract("epoch", func.now() - func.min(Job.created_at))).where(Job.status == JobStatus.QUEUED.value)
    )
    healthy = bool(workers) and all(worker["status"] == "ok" for worker in workers.values())
    return {
        "status": "ok" if healthy else "degraded",
        "workers": workers,
        "oldestQueuedSeconds": None if oldest is None else round(float(oldest)),
    }
