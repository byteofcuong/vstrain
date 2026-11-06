"""Truy vấn mẫu theo địa danh và thời gian: việc Nextstrain không làm được ở phía server."""

import datetime as dt
from collections import defaultdict
from collections.abc import Sequence
from typing import Any

from sqlalchemy import ColumnElement, Row, Select, and_, func, or_, select
from sqlalchemy.orm import Session

from app.models import AdminUnit, Sample, SampleSequence, SampleStatus

_SUMMARY = (
    Sample.internal_id,
    Sample.display_name,
    Sample.accession,
    Sample.pathogen,
    Sample.source,
    Sample.collection_date_raw.label("collection_date"),
    Sample.date_min,
    Sample.date_max,
    Sample.country,
    Sample.division_raw.label("division"),
    Sample.location_raw.label("location"),
    Sample.admin_unit_code.label("unit_code"),
    Sample.region_code,
    Sample.geo_status,
    Sample.host,
    SampleSequence.length.label("sequence_length"),
)


# Mẫu vừa nộp, mẫu không qua kiểm tra chất lượng, mẫu bị admin ẩn và mẫu nộp chưa công bố (Phase 38) không nằm trong
# dữ liệu công khai. Mọi chỗ người khác có thể thấy một mẫu đi qua một trong ba hàm dưới đây: API mẫu, tip tạm, FASTA,
# chọn mẫu cho build, bản publish, và câu trả lời về chuỗi giống hệt. Từ Phase 53 điều kiện không còn được xuất ra như
# một hằng: `tests/test_public_reads.py` đọc mã và từ chối mọi truy vấn mẫu thô trong module có route công khai.


def is_public() -> ColumnElement[bool]:
    """Điều kiện công khai, cho đường dựng build (chọn mẫu, publish), nơi truy vấn không bắt đầu từ bảng mẫu."""
    return and_(Sample.status == SampleStatus.ACCEPTED.value, Sample.published_at.is_not(None))


def public_sample(*columns: Any) -> Select[Any]:
    """`select(*columns)` (mặc định cả dòng `Sample`) chỉ gồm mẫu công khai; bên gọi nối thêm join, where, order."""
    return select(*(columns or (Sample,))).where(is_public())


def public_or(condition: ColumnElement[bool], *columns: Any) -> Select[Any]:
    """Như `public_sample`, cộng mẫu thoả `condition`.

    Chỉ cho đường biết người hỏi là ai (tip tạm `scope=mine`, chuỗi giống hệt); bên gọi phải giới hạn `condition` vào
    mẫu người đó được thấy.
    """
    return select(*(columns or (Sample,))).where(or_(is_public(), condition))


# Khoá advisory xếp trước sau giữa publish và việc đổi trạng thái công khai (review P53, phát hiện 2). Publish đọc tập
# mẫu bị giữ lại rồi mới commit; một mẫu bị ẩn xen giữa mà build chưa là bản hiện hành thì `queue_republish` không thấy
# build nào để xếp. Publish giữ khoá dùng chung tới commit (nhiều publish chạy song song được), việc đổi trạng thái
# giữ khoá độc quyền tới commit, nên việc tới sau luôn thấy kết quả của việc tới trước. Luôn lấy khoá này trước mọi
# khoá dòng của bảng mẫu, để không có vòng chờ.
VISIBILITY_LOCK = 7_251_053


def lock_for_publish(session: Session) -> None:
    session.execute(select(func.pg_advisory_xact_lock_shared(VISIBILITY_LOCK)))


def lock_for_selection(session: Session) -> None:
    """Khoá chia sẻ cho bước chọn mẫu của một build (Phase 59): giữ tới khi `build_sample` được ghi và commit, để lần
    xoá mẫu (khoá loại trừ) hoặc thấy mẫu đã vào build, hoặc xoá xong trước khi bước chọn mẫu đọc."""
    session.execute(select(func.pg_advisory_xact_lock_shared(VISIBILITY_LOCK)))


def lock_for_visibility_change(session: Session) -> None:
    session.execute(select(func.pg_advisory_xact_lock(VISIBILITY_LOCK)))


class UnknownUnit(LookupError):
    pass


def unit_scope(session: Session, code: str) -> set[str]:
    """Đơn vị cùng mọi đơn vị nằm trong nó: tỉnh cũ đã gộp vào (qua đơn vị kế thừa) và đơn vị con (qua đơn vị cha).

    Bảng đơn vị chỉ có khoảng một trăm dòng nên được duyệt trong bộ nhớ, dễ đọc hơn một truy vấn đệ quy.
    """
    links = session.execute(select(AdminUnit.code, AdminUnit.parent_code, AdminUnit.successor_code)).all()
    members: dict[str, set[str]] = defaultdict(set)
    for unit, parent, successor in links:
        for container in (parent, successor):
            if container is not None:
                members[container].add(unit)
    if code not in {unit for unit, _, _ in links}:
        raise UnknownUnit(code)

    scope, pending = {code}, [code]
    while pending:
        for member in members[pending.pop()] - scope:
            scope.add(member)
            pending.append(member)
    return scope


def list_samples(
    session: Session,
    *,
    unit: str | None = None,
    date_from: dt.date | None = None,
    date_to: dt.date | None = None,
    limit: int,
    offset: int,
) -> tuple[Sequence[Row[Any]], int]:
    """Một trang mẫu công khai, mới nhất trước, và tổng số mẫu khớp điều kiện."""
    conditions = []
    if unit is not None:
        scope = unit_scope(session, unit)
        conditions.append(or_(Sample.admin_unit_code.in_(scope), Sample.region_code.in_(scope)))
    # Chỉ giữ mẫu chắc chắn được lấy trong khoảng hỏi: "2019-XX-XX" thuộc năm 2019 nhưng không thuộc tháng 3/2019.
    if date_from is not None:
        conditions.append(Sample.date_min >= date_from)
    if date_to is not None:
        conditions.append(Sample.date_max <= date_to)

    total = session.scalar(public_sample(func.count()).where(*conditions)) or 0
    rows = session.execute(
        public_sample(*_SUMMARY)
        .outerjoin(SampleSequence, SampleSequence.sample_id == Sample.id)
        .where(*conditions)
        .order_by(Sample.date_max.desc().nulls_last(), Sample.id.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return rows, total


def get_sample(session: Session, internal_id: str) -> Row[Any] | None:
    return session.execute(
        public_sample(*_SUMMARY, Sample.meta)
        .outerjoin(SampleSequence, SampleSequence.sample_id == Sample.id)
        .where(Sample.internal_id == internal_id)
    ).one_or_none()
