"""Đọc tín hiệu giám sát của một dataset (Phase 75, `specs/SPEC-tin-hieu-giam-sat.md`).

Ai thấy một tín hiệu là ai thấy mẫu của nó, tính lúc đọc: `scope=public` chỉ mẫu công khai; `scope=mine` (cần đăng
nhập) thêm mẫu chưa công bố của phòng người hỏi, admin thêm mọi mẫu chưa công bố. Mẫu bị ẩn hay bị từ chối không hiện
với ai. Câu trả lời `scope=mine` không được lưu ở đâu (`main.py`).
"""

import datetime as dt
from typing import Annotated, Literal

from fastapi import APIRouter, Query
from sqlalchemy import and_, false, func, select

from app.accounts.api import SessionToken, current_user
from app.apimodel import ApiModel
from app.db import SessionDep
from app.errors import ApiError
from app.models import Build, BuildSample, DatasetDef, Sample, SampleStatus, SurveillanceSignal, UserRole
from app.ownership import samples_of
from app.samples.queries import public_or

router = APIRouter(prefix="/api/datasets", tags=["signals"])


class Signal(ApiModel):
    kind: str
    created_at: dt.datetime
    unit_code: str | None  # tên tỉnh do viewer tra theo danh mục, nên câu trả lời không phụ thuộc ngôn ngữ
    lineage: str | None
    branch_substitutions: int | None
    internal_id: str
    display_name: str
    collection_date: str | None
    published: bool
    in_tree: bool  # mẫu là tip chính thức của bản hiện hành


class SignalList(ApiModel):
    items: list[Signal]
    total: int
    limit: int
    offset: int


def _also_visible(session: SessionDep, scope: str, token: str | None):
    """Mẫu chưa công bố mà người hỏi được thấy, ngoài mẫu công khai: không gì khi `scope=public`.

    `scope=mine` không có phiên thì 401 (`current_user`).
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


@router.get("/{slug}/signals")
def list_signals(
    slug: str,
    session: SessionDep,
    token: SessionToken = None,
    scope: Annotated[
        Literal["public", "mine"], Query(description="'mine' thêm tín hiệu của mẫu chưa công bố mà người hỏi được thấy")
    ] = "public",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> SignalList:
    """Tín hiệu giám sát của một dataset, mới nhất trước."""
    dataset = session.scalars(select(DatasetDef).filter_by(slug=slug)).one_or_none()
    if dataset is None:
        raise ApiError(404, "DATASET_NOT_FOUND", f"No dataset with slug {slug[:60]}")
    also_visible = _also_visible(session, scope, token)
    visible = (
        public_or(also_visible, Sample, SurveillanceSignal)
        .join(SurveillanceSignal, SurveillanceSignal.sample_id == Sample.id)
        .where(SurveillanceSignal.dataset_id == dataset.id)
    )
    total = session.scalar(select(func.count()).select_from(visible.subquery())) or 0
    page = session.execute(
        visible.order_by(SurveillanceSignal.created_at.desc(), SurveillanceSignal.id.desc()).limit(limit).offset(offset)
    ).all()
    # Mẫu nào của trang này là tip chính thức của bản hiện hành (mẫu nộp vừa gắn tạm thì chưa).
    current = select(Build.id).where(Build.dataset_id == dataset.id, Build.is_current).scalar_subquery()
    members = set(
        session.scalars(
            select(BuildSample.sample_id).where(
                BuildSample.build_id == current, BuildSample.sample_id.in_([sample.id for sample, _ in page])
            )
        )
    )
    items = [
        Signal(
            kind=signal.kind,
            created_at=signal.created_at,
            unit_code=signal.unit_code,
            lineage=signal.lineage,
            branch_substitutions=signal.branch_substitutions,
            internal_id=sample.internal_id,
            display_name=sample.display_name,
            collection_date=sample.collection_date_raw,
            published=sample.published_at is not None,
            in_tree=sample.id in members,
        )
        for sample, signal in page
    ]
    return SignalList(items=items, total=total, limit=limit, offset=offset)
