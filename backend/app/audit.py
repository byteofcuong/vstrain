"""Nhật ký hành động (`audit_log`): ai làm gì, với cái gì. Ở tầng dưới mọi gói nghiệp vụ, vì gói nào cũng ghi vào
nó (Phase 65)."""

from typing import Any

from sqlalchemy.orm import Session

from app.models import AuditLog


def record(session: Session, actor_id: int | None, action: str, subject: str | None = None, **detail: Any) -> None:
    """Thêm một dòng nhật ký. Không bao giờ đưa mật khẩu hay token vào `detail`."""
    session.add(AuditLog(actor_id=actor_id, action=action, subject=subject, detail=detail))
