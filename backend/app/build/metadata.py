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

from app.models import Sample, SampleAlignment, SampleSequence

# Cột của file metadata; `vs_id` là `strain_id_field` của overlay.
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
    "genotype_nextclade",
    "major_lineage",
    "minor_lineage",
    "authors",
    "institution",
    "url",
    "host_type",
    "host_genus",
)
# Cột lấy nguyên từ `meta` của bản ghi GenBank (đã qua ingest của Nextstrain).
_FROM_META = (
    "region",
    "is_lab_host",
    "serotype_genbank",
    "genotype_nextclade",
    "major_lineage",
    "minor_lineage",
    "authors",
    "institution",
    "url",
    "host_type",
    "host_genus",
)
# Vùng của mẫu nộp: mọi mẫu nộp là mẫu trong nước.
SUBMITTED_REGION = "Asia"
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
        values.update(region=SUBMITTED_REGION, serotype_genbank=row.lineage)
    else:
        values.update({column: row.meta.get(column) for column in _FROM_META}, accession=row.accession)
        values["host"] = row.host
        values[lineage_column] = row.meta.get(lineage_column)
    return [_cell(values[column]) for column in METADATA_COLUMNS]
