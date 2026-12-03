"""Ghi tín hiệu giám sát (Phase 75, `specs/SPEC-tin-hieu-giam-sat.md`): ở cuối bước publish và khi gắn tạm một mẫu nộp.

Module này không có route: đường đọc ở `app/signals/api.py`, đi qua `public_or` như mọi đường đọc mẫu công khai.
"""

import json
from collections import defaultdict
from collections.abc import Mapping
from typing import Any

from sqlalchemy import delete, exists, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import Build, DatasetDef, LineageSeen, Sample, SignalKind, SurveillanceSignal
from app.pathogens.registry import PATHOGENS
from app.samples.queries import is_public

CLADE = "clade"
# Độ dài cột `lineage` của `surveillance_signal` và `lineage_seen`: giá trị dài hơn bị bỏ, không làm hỏng publish.
MAX_LINEAGE = 60


def lineage_column(pathogen: str) -> str | None:
    """Cột "dòng" của mầm bệnh (`[signals] lineage_column`); `None` khi không khai hay không còn trong registry."""
    found = PATHOGENS.get(pathogen)
    return found.lineage_column if found else None


def tip_lineages(tree: Mapping[str, Any], files: Mapping[str, bytes], column: str) -> dict[str, str]:
    """Dòng của từng tip của một bản publish (mã nội bộ → giá trị của cột `column`); tip thiếu giá trị thì không có.

    `tree` là các mảng của `tree.json` như bước publish đã dựng chúng: đọc lại file ấy chỉ để lấy tên tip là đọc
    lại vài MB JSON ngay sau khi vừa sinh ra nó (phát hiện của reviewer pha 2, mức thấp).
    """
    content = files.get(f"col.{column}.json")
    if content is None:
        return {}
    described = json.loads(content)
    values, codes = described.get("values", []), described.get("codes", [])
    by_node = described.get("scope") == "node"
    lineages: dict[str, str] = {}
    for position, node in enumerate(tree["tipNode"]):
        code = codes[node if by_node else position]
        if code is None or code < 0 or values[code] in (None, ""):
            continue
        value = str(values[code])
        if len(value) <= MAX_LINEAGE:
            lineages[tree["name"][node]] = value
    return lineages


def _public_signal_of(dataset_id: int, unit: str, lineage: str, *, besides: int | None = None) -> Any:
    """Có tín hiệu "dòng lần đầu" của cặp này mà mẫu của nó đang công khai không (`besides`: bỏ qua mẫu đó)."""
    public = select(Sample.id).where(is_public())
    where = [
        SurveillanceSignal.dataset_id == dataset_id,
        SurveillanceSignal.kind == SignalKind.NEW_LINEAGE.value,
        SurveillanceSignal.unit_code == unit,
        SurveillanceSignal.lineage == lineage,
        SurveillanceSignal.sample_id.in_(public),
    ]
    if besides is not None:
        where.append(SurveillanceSignal.sample_id != besides)
    return exists().where(*where)


def _seen(dataset_id: int, unit: str, lineage: str) -> Any:
    """Cặp này đã có mốc chưa (`lineage_seen`): đã vào một bản publish nào đó."""
    return exists().where(
        LineageSeen.dataset_id == dataset_id, LineageSeen.unit_code == unit, LineageSeen.lineage == lineage
    )


def drop_shadowed_new_lineage(session: Session, sample_id: int) -> int:
    """Xoá tín hiệu "dòng lần đầu" của một mẫu nộp vừa được công bố khi cặp của nó đã biết trước; trả số đã xoá.

    Tín hiệu của mẫu chưa công bố không chặn tín hiệu của người khác (S2), nên tới lúc công bố phải xét lại: cặp đã
    có mốc, hay đã có tín hiệu công khai của mẫu khác, thì mẫu này không còn là "lần đầu" và câu đó sẽ sai với người
    đọc. Tín hiệu cành dài là chuyện của riêng mẫu, không bị xét. Gọi sau khi `published_at` đã flush.
    """
    rows = session.execute(
        select(
            SurveillanceSignal.id,
            SurveillanceSignal.dataset_id,
            SurveillanceSignal.unit_code,
            SurveillanceSignal.lineage,
        ).where(SurveillanceSignal.sample_id == sample_id, SurveillanceSignal.kind == SignalKind.NEW_LINEAGE.value)
    ).all()
    dropped = 0
    for row in rows:
        if row.unit_code is None or row.lineage is None:
            continue
        shadowed = or_(
            _seen(row.dataset_id, row.unit_code, row.lineage),
            _public_signal_of(row.dataset_id, row.unit_code, row.lineage, besides=sample_id),
        )
        if session.scalar(select(shadowed)):
            session.execute(delete(SurveillanceSignal).where(SurveillanceSignal.id == row.id))
            dropped += 1
    return dropped


def record_publish(session: Session, dataset: DatasetDef, build: Build, lineages: Mapping[str, str]) -> int:
    """Ghi các cặp (tỉnh, dòng) của một build vừa thành bản hiện hành, và tín hiệu cho cặp mới; trả số tín hiệu đã sinh.

    Gọi trong transaction của publish (đang giữ `lock_for_publish`). Cặp mới là cặp mà lần ghi vào `lineage_seen` của
    chính lần này thành công (`ON CONFLICT DO NOTHING RETURNING`), nên hai publish song song không cùng sinh một tín
    hiệu. Lần đầu dataset có cặp nào thì chỉ ghi mốc.
    """
    if not lineages:
        return 0
    rows = session.execute(
        select(Sample.id, Sample.internal_id, Sample.admin_unit_code, Sample.date_min).where(
            Sample.internal_id.in_(list(lineages)), Sample.admin_unit_code.is_not(None)
        )
    ).all()
    carriers: dict[tuple[str, str], list[Any]] = defaultdict(list)
    for row in rows:
        carriers[(row.admin_unit_code, lineages[row.internal_id])].append(row)
    if not carriers:
        return 0
    baseline = not session.scalar(select(exists().where(LineageSeen.dataset_id == dataset.id)))
    added = session.execute(
        insert(LineageSeen)
        .values(
            [
                {"dataset_id": dataset.id, "unit_code": unit, "lineage": lineage, "first_build_id": build.id}
                for unit, lineage in sorted(carriers)
            ]
        )
        .on_conflict_do_nothing()
        .returning(LineageSeen.unit_code, LineageSeen.lineage)
    ).all()
    if baseline:
        return 0
    created = 0
    for unit, lineage in sorted(added):
        if session.scalar(select(_public_signal_of(dataset.id, unit, lineage))):
            continue
        # Mẫu sớm nhất mang cặp: ngày rỗng xếp sau, hoà thì mã nội bộ nhỏ hơn.
        first = min(carriers[(unit, lineage)], key=lambda row: (row.date_min is None, row.date_min, row.internal_id))
        created += _signal(
            session,
            dataset_id=dataset.id,
            kind=SignalKind.NEW_LINEAGE,
            sample_id=first.id,
            build_id=build.id,
            unit_code=unit,
            lineage=lineage,
        )
    return created


def record_placement(
    session: Session,
    dataset: DatasetDef,
    build: Build,
    sample_id: int,
    *,
    clade: str | None,
    branch_substitutions: int,
    long_branch: bool,
) -> int:
    """Tín hiệu của một mẫu nộp vừa gắn tạm lên `build` (cùng transaction với dòng `sample_placement`); trả số đã sinh.

    Chỉ trên bản hiện hành. Không ghi `lineage_seen`: mẫu chưa công bố không được làm mất tín hiệu công khai của người
    khác. Gắn lại cùng mẫu không sinh thêm (chỉ mục duy nhất, `ON CONFLICT DO NOTHING`).
    """
    if not build.is_current:
        return 0
    created = 0
    if long_branch:
        created += _signal(
            session,
            dataset_id=dataset.id,
            kind=SignalKind.LONG_BRANCH,
            sample_id=sample_id,
            build_id=build.id,
            branch_substitutions=branch_substitutions,
        )
    column = lineage_column(dataset.pathogen)
    if column is None:
        return created
    found = session.execute(select(Sample.admin_unit_code, Sample.meta).where(Sample.id == sample_id)).one_or_none()
    if found is None or found.admin_unit_code is None:
        return created
    lineage = clade if column == CLADE else (found.meta or {}).get(column)
    if not lineage or len(str(lineage)) > MAX_LINEAGE:
        return created
    if session.scalar(select(_seen(dataset.id, found.admin_unit_code, str(lineage)))):
        return created
    return created + _signal(
        session,
        dataset_id=dataset.id,
        kind=SignalKind.NEW_LINEAGE,
        sample_id=sample_id,
        build_id=build.id,
        unit_code=found.admin_unit_code,
        lineage=str(lineage),
    )


def _signal(session: Session, *, kind: SignalKind, **values: Any) -> int:
    """Ghi một tín hiệu; đã có (chỉ mục duy nhất của loại đó) thì thôi. Trả 1 khi đã ghi."""
    result = session.execute(
        insert(SurveillanceSignal)
        .values(kind=kind.value, **values)
        .on_conflict_do_nothing()
        .returning(SurveillanceSignal.id)
    ).first()
    return 1 if result is not None else 0
