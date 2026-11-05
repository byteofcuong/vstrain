"""Mẫu nộp thuộc về phòng nào (Phase 58, `specs/SPEC-quyen-lab.md`).

Mọi điều kiện "của tôi" đi qua đây; `tests/test_lab_ownership_scan.py` bắt mọi phép so `Submission.lab_id` ở chỗ khác.
Tài khoản không có phòng (admin) không sở hữu mẫu nào: với `outerjoin`, mẫu GenBank có `submission.lab_id` rỗng, và
`Submission.lab_id == None` của SQLAlchemy thành `IS NULL`, tức biến chúng thành "của phòng".
"""

from sqlalchemy import ColumnElement, Select, false, func, select

from app.models import AppUser, Lab, Submission


def of_lab(user: AppUser) -> ColumnElement[bool]:
    """Điều kiện "lần nộp này thuộc phòng của `user`"; luôn sai với tài khoản không có phòng."""
    if user.lab_id is None:
        return false()
    return Submission.lab_id == user.lab_id


def samples_of(lab_id: int) -> Select:
    """Mã các mẫu mà phòng `lab_id` đã nộp."""
    return select(Submission.sample_id).where(Submission.lab_id == lab_id)


def sample_count_of_lab() -> ColumnElement[int]:
    """Số mẫu của phòng ở dòng `Lab` đang xét (truy vấn con tương quan)."""
    return select(func.count()).where(Submission.lab_id == Lab.id).correlate(Lab).scalar_subquery()
