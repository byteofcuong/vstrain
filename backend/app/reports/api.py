"""Đọc báo cáo theo tỉnh và theo tuần của một dataset (Phase 76, `specs/SPEC-bao-cao-tinh-tuan.md`).

Ai đếm được một mẫu là ai thấy mẫu đó, tính lúc đọc, như đường đọc tín hiệu của Phase 75: `scope=public` chỉ mẫu công
khai; `scope=mine` (cần đăng nhập) thêm mẫu chưa công bố của phòng người hỏi, admin thêm mọi mẫu chưa công bố. Câu trả
lời `scope=mine` không được lưu ở đâu (`main.py`).

Tín hiệu giám sát trên trang báo cáo dùng lại `GET /api/datasets/{slug}/signals`: không có đường đọc mới cho chúng.
"""

from typing import Annotated, Literal

from fastapi import APIRouter, Query
from sqlalchemy import and_, false, select

from app.accounts.api import SessionToken, current_user
from app.apimodel import ApiModel
from app.db import SessionDep
from app.errors import ApiError
from app.models import DatasetDef, Sample, SampleStatus, UserRole
from app.ownership import samples_of
from app.reports.service import DEFAULT_WEEKS, MAX_WEEKS, weekly_report

router = APIRouter(prefix="/api/datasets", tags=["reports"])


class Cells(ApiModel):
    counts: list[int]  # số mẫu từng tuần, theo thứ tự `WeeklyReport.weeks`
    total: int


class UnitCount(Cells):
    unit_code: str  # tên tỉnh do giao diện tra theo danh mục, nên câu trả lời không phụ thuộc ngôn ngữ


class LineageCount(ApiModel):
    lineage: str
    total: int
    last_week: str


class WeeklyReport(ApiModel):
    weeks: list[str]  # nhãn tuần ISO, cũ trước
    rows: list[UnitCount]
    lineages: list[LineageCount]
    total: int
    no_unit: Cells
    no_lineage: int
    undated: int


def _also_visible(session: SessionDep, scope: str, token: str | None):
    """Mẫu chưa công bố mà người hỏi được thấy, ngoài mẫu công khai: không gì khi `scope=public`.

    Cùng luật với `app/signals/api.py`; `scope=mine` không có phiên thì 401 (`current_user`).
    """
    if scope == "public":
        return false()
    user = current_user(session, token)
    unpublished = and_(Sample.status == SampleStatus.ACCEPTED.value, Sample.published_at.is_(None))
    if user.role == UserRole.ADMIN.value:
        return unpublished
    if user.lab_id is None:
        return false()
    return and_(unpublished, Sample.id.in_(samples_of(user.lab_id)))


@router.get("/{slug}/report")
def dataset_report(
    slug: str,
    session: SessionDep,
    token: SessionToken = None,
    scope: Annotated[
        Literal["public", "mine"], Query(description="'mine' đếm thêm mẫu chưa công bố mà người hỏi được thấy")
    ] = "public",
    weeks: Annotated[int, Query(ge=1, le=MAX_WEEKS, description="số tuần ISO của cửa sổ")] = DEFAULT_WEEKS,
) -> WeeklyReport:
    """Số mẫu theo tỉnh × tuần ISO và các dòng đang lưu hành của một dataset."""
    dataset = session.scalars(select(DatasetDef).filter_by(slug=slug)).one_or_none()
    if dataset is None:
        raise ApiError(404, "DATASET_NOT_FOUND", f"No dataset with slug {slug[:60]}")
    found = weekly_report(session, dataset, _also_visible(session, scope, token), weeks=weeks)
    return WeeklyReport(
        weeks=found.weeks,
        rows=[UnitCount(unit_code=row.unit_code, counts=row.counts, total=row.total) for row in found.rows],
        lineages=[
            LineageCount(lineage=row.lineage, total=row.total, last_week=row.last_week) for row in found.lineages
        ],
        total=found.total,
        no_unit=Cells(counts=found.no_unit.counts, total=found.no_unit.total),
        no_lineage=found.no_lineage,
        undated=found.undated,
    )
