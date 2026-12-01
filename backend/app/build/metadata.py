"""Bảng metadata mà workflow đọc, theo schema ingest của Nextstrain: cột, cách viết ngày, và dòng của từng mẫu.

Dùng chung cho file đầu vào (`inputs.py`) và hash của đầu vào (`selection.py`): hash tính trên đúng các ô sẽ được
ghi, nên đổi một ô (nước, vùng, vật chủ, serotype) là dựng lại, còn đổi thứ không vào file thì không.

Tên mẫu là mã nội bộ. Tên hiển thị, địa danh gốc và ngày nguyên văn của người nộp không bao giờ có ở đây (ADR-003).
"""

import calendar
import datetime as dt
import re
from typing import Any

from sqlalchemy import Select, select

from app.config import settings
from app.models import Sample, SampleAlignment, SampleSequence
from app.pathogens import Pathogen

# Cột của file metadata; `vs_id` là `strain_id_field` của overlay. Chỉ cột mà workflow dengue đọc (test ở
# `test_build_inputs.py`): cột thừa chỉ làm hash đầu vào đổi, tức dựng lại cây, mà cây không khác gì (Phase 52, B11).
METADATA_COLUMNS = (
    "vs_id",
    "strain",
    "accession",
    "date",
    "region",
    "country",
    "host",
    "is_lab_host",
    "serotype_genbank",
    "major_lineage",
    "minor_lineage",
    "authors",
    "url",
    "host_type",
    "host_genus",
)
# Cột lấy nguyên từ `meta` của bản ghi GenBank (đã qua ingest của Nextstrain).
_FROM_META = (
    "region",
    "is_lab_host",
    "serotype_genbank",
    "major_lineage",
    "minor_lineage",
    "authors",
    "url",
    "host_type",
    "host_genus",
)
# Cột genotype mà hệ thống gán cho mẫu nộp bằng Nextclade, như ingest gán cho bản ghi GenBank (Phase 72,
# `app/submissions/genotype.py`). `major_lineage` là cột clade của cây gen E.
_SUBMISSION_GENOTYPE = ("major_lineage", "minor_lineage")
_CONTROL = re.compile(r"[\t\r\n]")


def augur_date(date_min: dt.date, date_max: dt.date) -> str:
    """Khoảng ngày viết theo dạng Augur hiểu: một ngày, trọn tháng ("2019-03-XX"), trọn năm ("2019-XX-XX"), hoặc
    "đầu/cuối" cho khoảng khác (Augur 34 đọc được, kể cả khoảng vắt qua hai năm)."""
    if date_min == date_max:
        return date_min.isoformat()
    last_day = calendar.monthrange(date_max.year, date_max.month)[1]
    whole_month = date_min.day == 1 and date_max.day == last_day
    if whole_month and (date_min.year, date_min.month) == (date_max.year, date_max.month):
        return f"{date_min.year:04d}-{date_min.month:02d}-XX"
    same_year = date_min.year == date_max.year
    if same_year and (date_min.month, date_min.day, date_max.month, date_max.day) == (1, 1, 12, 31):
        return f"{date_min.year:04d}-XX-XX"
    return f"{date_min.isoformat()}/{date_max.isoformat()}"


def _cell(value: object) -> str:
    """Giá trị một ô: tab và xuống dòng thành dấu cách, để một giá trị không làm lệch cột hay thêm dòng."""
    return "" if value is None else _CONTROL.sub(" ", str(value))


def input_rows(*extra: Any) -> Select:
    """Câu truy vấn các trường làm nên một dòng metadata, cộng `extra`; bên gọi thêm điều kiện chọn mẫu."""
    return (
        select(
            Sample.internal_id,
            Sample.source,
            Sample.accession,
            Sample.date_min,
            Sample.date_max,
            Sample.country,
            Sample.division_raw,
            Sample.location_raw,
            Sample.host,
            Sample.meta,
            SampleAlignment.lineage,
            *extra,
        )
        .join(SampleSequence, SampleSequence.sample_id == Sample.id)
        .outerjoin(SampleAlignment, SampleAlignment.sample_id == Sample.id)
    )


def metadata_row(row: Any, lineage_column: str) -> list[str]:
    """Các ô của một mẫu, theo thứ tự `METADATA_COLUMNS`; `row` là một dòng của `input_rows`."""
    values = dict.fromkeys(METADATA_COLUMNS, "")
    values.update(
        vs_id=row.internal_id,
        strain=row.internal_id,
        date=augur_date(row.date_min, row.date_max),
        country=row.country,
    )
    if row.source == "submission":
        # Chỉ thứ hệ thống tự xác định; mọi thứ người nộp gõ (tên, nơi lấy mẫu, vật chủ) ở lại database.
        # Mọi mẫu nộp là mẫu trong nước: vùng của nước nhà. Genotype do Nextclade gán (Phase 72); chưa gán thì trống.
        values.update(region=settings.home_region, serotype_genbank=row.lineage)
        values.update({column: (row.meta or {}).get(column) for column in _SUBMISSION_GENOTYPE})
    else:
        values.update({column: row.meta.get(column) for column in _FROM_META}, accession=row.accession)
        values["host"] = row.host
        values[lineage_column] = row.meta.get(lineage_column)
    return [_cell(values[column]) for column in METADATA_COLUMNS]


def source_columns(pathogen: Pathogen) -> tuple[str, ...]:
    """Cột của bảng metadata cho mầm bệnh không phải dengue: mọi cột của nguồn, cột tên mẫu đứng đầu."""
    strain = pathogen.source.columns["strain"]
    others = [name for name in (*pathogen.source.required_columns, *pathogen.source.known_columns) if name != strain]
    return (strain, *others)


def source_row(row: Any, pathogen: Pathogen) -> list[str]:
    """Các ô của một mẫu theo `source_columns`: cột của nguồn chuyển nguyên từ `meta`; tên mẫu là mã nội bộ; các
    trường webapp tách ra khi nạp (accession, ngày, nơi lấy mẫu, vật chủ) viết lại vào đúng cột của nguồn."""
    columns = pathogen.source.columns
    values = {name: row.meta.get(name) for name in source_columns(pathogen)}
    values.update(
        {
            columns["strain"]: row.internal_id,
            columns["accession"]: row.accession,
            columns["date"]: augur_date(row.date_min, row.date_max),
            columns["country"]: row.country,
            columns["division"]: row.division_raw,
            columns["location"]: row.location_raw,
            columns["host"]: row.host,
        }
    )
    return [_cell(values.get(name)) for name in source_columns(pathogen)]


def table(pathogen: Pathogen) -> tuple[tuple[str, ...], Any]:
    """Cột và hàm viết dòng của file metadata cho một mầm bệnh, theo adapter của workflow của nó."""
    # Import lúc gọi: `workflow` dùng các hàm viết dòng ở module này.
    from app.build.workflow import adapter_for

    return adapter_for(pathogen).table(pathogen)
