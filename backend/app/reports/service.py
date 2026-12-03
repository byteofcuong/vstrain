"""Số của báo cáo theo tỉnh và theo tuần ISO (Phase 76, `specs/SPEC-bao-cao-tinh-tuan.md`).

Module này không có route: đường đọc ở `app/reports/api.py`. Mọi truy vấn mẫu đi qua `public_or`, nên người hỏi chỉ
đếm được mẫu mình được thấy, và `tests/test_public_reads.py` không có gì phải phân loại ở đây.

Báo cáo đọc thẳng từ database, không đọc bản publish của cây: cây có trần `max_samples` và dành một phần cho mẫu bối
cảnh thế giới, nên đếm trên cây là đếm thiếu.
"""

import datetime as dt
from collections import defaultdict
from contextlib import suppress
from dataclasses import dataclass

from sqlalchemy import ColumnElement, case, func, null, select
from sqlalchemy.orm import Session

from app.build.selection import ALL_SEROTYPES, SUBMISSION
from app.geo.resolve import PlaceResolver
from app.models import AdminUnit, DatasetDef, Sample, SampleAlignment
from app.pathogens.registry import PATHOGENS
from app.samples.queries import public_or
from app.signals.service import lineage_column

MAX_WEEKS = 104
DEFAULT_WEEKS = 12


@dataclass(frozen=True)
class Cells:
    """Số mẫu từng tuần của cửa sổ, theo thứ tự `Report.weeks`, và tổng của chúng."""

    counts: list[int]
    total: int


@dataclass(frozen=True)
class UnitRow(Cells):
    unit_code: str


@dataclass(frozen=True)
class LineageRow:
    lineage: str
    total: int
    last_week: str  # tuần gần nhất của cửa sổ có mẫu mang dòng này


@dataclass(frozen=True)
class Report:
    weeks: list[str]  # nhãn tuần ISO, cũ trước; mọi tuần của cửa sổ đều có, kể cả tuần không mẫu
    rows: list[UnitRow]
    lineages: list[LineageRow]
    total: int  # mẫu đặt được vào một tuần của cửa sổ: Σ ô của `rows` + `no_unit`
    no_unit: Cells  # trong số đó, mẫu không có tỉnh (chỉ ra được vùng, hay không phân giải được)
    no_lineage: int  # trong số đó, mẫu chưa có giá trị ở cột dòng
    undated: int  # mẫu chỉ biết tháng hay năm, khoảng ngày giao với cửa sổ: không đặt được vào tuần nào


def iso_label(day: dt.date) -> str:
    """Nhãn tuần ISO 8601 của một ngày: `2026-W01` cho 29/12/2025 (tuần vắt qua năm thuộc năm ISO của nó)."""
    year, week, _ = day.isocalendar()
    return f"{year}-W{week:02d}"


def _monday(day: dt.date) -> dt.date:
    return day - dt.timedelta(days=day.isoweekday() - 1)


def _in_scope(dataset: DatasetDef) -> list[ColumnElement[bool]]:
    """Mẫu của báo cáo này: mầm bệnh của dataset, lấy ở nước nhà, và đúng serotype của dataset.

    Serotype đọc như lúc chọn mẫu cho cây (`app/build/selection.py`): mẫu nộp lấy kết quả gióng, bản ghi GenBank lấy
    cột serotype của nguồn. Mầm bệnh không khai cột đó thì không lọc.
    """
    conditions: list[ColumnElement[bool]] = [
        Sample.pathogen == dataset.pathogen,
        Sample.country == dataset.home_country,
    ]
    pathogen = PATHOGENS.get(dataset.pathogen)
    column = pathogen.workflow.lineage_column if pathogen else None
    if column is not None and dataset.serotype != ALL_SEROTYPES:
        serotype = case((Sample.source == SUBMISSION, SampleAlignment.lineage), else_=Sample.meta[column].astext)
        conditions.append(serotype == dataset.serotype)
    return conditions


def weekly_report(
    session: Session,
    dataset: DatasetDef,
    also_visible: ColumnElement[bool],
    *,
    weeks: int = DEFAULT_WEEKS,
    today: dt.date | None = None,
) -> Report:
    """Báo cáo của một dataset trên `weeks` tuần ISO liên tiếp.

    `also_visible` là điều kiện chọn thêm mẫu chưa công bố mà người hỏi được thấy (`false()` cho phần công khai), đúng
    như đường đọc tín hiệu của Phase 75.

    Cửa sổ kết thúc ở tuần của **mẫu mới nhất người hỏi thấy**, không phải tuần hiện tại: dữ liệu công khai của GenBank
    trễ hàng tháng tới hàng năm, nên cửa sổ neo vào hôm nay thì báo cáo nào cũng trống. Không mẫu nào thì cửa sổ kết
    thúc ở tuần hôm nay.
    """
    scope = _in_scope(dataset)
    exact_day = Sample.date_min == Sample.date_max  # chỉ mẫu biết ngày mới đặt được vào một tuần
    newest = session.scalar(
        public_or(also_visible, func.max(Sample.date_min))
        .select_from(Sample)
        .outerjoin(SampleAlignment, SampleAlignment.sample_id == Sample.id)
        .where(*scope, exact_day)
    )
    first = _monday(newest or today or dt.date.today()) - dt.timedelta(weeks=weeks - 1)
    last = first + dt.timedelta(days=7 * weeks - 1)
    labels = [iso_label(first + dt.timedelta(weeks=index)) for index in range(weeks)]

    column = lineage_column(dataset.pathogen)
    lineage = Sample.meta[column].astext if column else null()
    placed = session.execute(
        public_or(also_visible, Sample.admin_unit_code, Sample.date_min, lineage.label("lineage"))
        .select_from(Sample)
        .outerjoin(SampleAlignment, SampleAlignment.sample_id == Sample.id)
        .where(*scope, exact_day, Sample.date_min >= first, Sample.date_min <= last)
    ).all()
    undated = (
        session.scalar(
            public_or(also_visible, func.count())
            .select_from(Sample)
            .outerjoin(SampleAlignment, SampleAlignment.sample_id == Sample.id)
            .where(*scope, Sample.date_min != Sample.date_max, Sample.date_max >= first, Sample.date_min <= last)
        )
        or 0
    )

    resolver = PlaceResolver(session.scalars(select(AdminUnit)).all(), [])
    counts: dict[str, list[int]] = defaultdict(lambda: [0] * weeks)
    nowhere = [0] * weeks
    by_lineage: dict[str, int] = defaultdict(int)
    seen_week: dict[str, int] = {}
    total = no_lineage = 0
    for unit_code, day, value in placed:
        index = (_monday(day) - first).days // 7
        total += 1
        if unit_code is None:
            nowhere[index] += 1
        else:
            counts[_current_unit(resolver, unit_code, day)][index] += 1
        if value:
            by_lineage[value] += 1
            seen_week[value] = max(seen_week.get(value, index), index)
        else:
            no_lineage += 1

    rows = [UnitRow(unit_code=code, counts=list(cells), total=sum(cells)) for code, cells in counts.items()]
    rows.sort(key=lambda row: (-row.total, row.unit_code))
    lineages = [
        LineageRow(lineage=value, total=number, last_week=labels[seen_week[value]])
        for value, number in by_lineage.items()
    ]
    lineages.sort(key=lambda row: (-row.total, row.lineage))
    return Report(
        weeks=labels,
        rows=rows,
        lineages=lineages,
        total=total,
        no_unit=Cells(counts=nowhere, total=sum(nowhere)),
        no_lineage=no_lineage,
        undated=undated,
    )


def _current_unit(resolver: PlaceResolver, code: str, day: dt.date) -> str:
    """Đơn vị đang hiệu lực vào ngày lấy mẫu (`PlaceResolver.current_unit`, Phase 68): tỉnh cũ đã gộp và tỉnh kế thừa
    nó không thành hai dòng. Mã không còn trong danh mục thì giữ nguyên, để một dòng dữ liệu không bị mất."""
    with suppress(KeyError):
        return resolver.current_unit(code, day)
    return code
