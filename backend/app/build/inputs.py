"""Chuẩn bị một lần build: ghi lại mẫu được chọn và viết đầu vào cho workflow, theo schema ingest của Nextstrain.

Tên mẫu là mã nội bộ. Tên hiển thị, địa danh gốc và ngày nguyên văn của người nộp không bao giờ được ghi vào đây
(ADR-003): workflow không cần chúng, và bản publish lấy chúng từ database. Giá trị chỉ đi vào file, không bao giờ
vào lệnh (ADR-011).
"""

import calendar
import csv
import datetime as dt
import re
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.build.selection import inputs_hash, require_buildable, select_samples
from app.models import Build, BuildSample, DatasetDef, Sample, SampleAlignment, SampleSequence

# Cột của file metadata, theo schema ingest của Nextstrain; `vs_id` là `strain_id_field` của overlay.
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


def start_build(session: Session, dataset: DatasetDef, job_id: int) -> Build:
    """Chọn mẫu và ghi lại build cùng danh sách mẫu của nó."""
    choices = select_samples(session, dataset)
    if not choices:
        raise ValueError(f"No eligible samples for dataset {dataset.slug}")
    build = Build(dataset_id=dataset.id, job_id=job_id, inputs_hash=inputs_hash(session, dataset, choices))
    session.add(build)
    session.flush()
    # Truyền danh sách dòng riêng để SQLAlchemy tự chia lô: một câu lệnh chỉ nhận tối đa 65.535 tham số.
    session.execute(
        insert(BuildSample),
        [{"build_id": build.id, "sample_id": choice.sample_id, "role": choice.role} for choice in choices],
    )
    session.flush()
    return build


def write_inputs(session: Session, build_id: int, dataset: DatasetDef, folder: Path) -> int:
    """Viết `metadata_<serotype>.tsv`, `sequences_<serotype>.fasta` và hai danh sách rỗng vào `folder`.

    Trả về số mẫu. Chuỗi là chuỗi gốc: workflow tự gióng.
    """
    pathogen = require_buildable(dataset)
    rows = session.execute(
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
            SampleSequence.sequence,
        )
        .join(BuildSample, BuildSample.sample_id == Sample.id)
        .join(SampleSequence, SampleSequence.sample_id == Sample.id)
        .outerjoin(SampleAlignment, SampleAlignment.sample_id == Sample.id)
        .where(BuildSample.build_id == build_id)
        .order_by(Sample.id)
    )
    count = 0
    with (
        (folder / f"metadata_{dataset.serotype}.tsv").open("w", encoding="utf-8", newline="") as table,
        (folder / f"sequences_{dataset.serotype}.fasta").open("w", encoding="ascii", newline="\n") as fasta,
    ):
        # Ô có dấu nháy kép được đặt trong nháy (mặc định của `csv`); Augur đọc TSV theo cùng quy ước.
        metadata = csv.writer(table, delimiter="\t", lineterminator="\n")
        metadata.writerow(METADATA_COLUMNS)
        for row in rows:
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
                values[pathogen.workflow.lineage_column] = row.meta.get(pathogen.workflow.lineage_column)
            metadata.writerow([_cell(values[column]) for column in METADATA_COLUMNS])
            fasta.write(f">{row.internal_id}\n{row.sequence}\n")
            count += 1
    # Danh sách của workflow khoá theo accession; mẫu đã được loại lúc chọn (`selection.py`).
    for name in ("exclude.txt", "include.txt"):
        (folder / name).write_text("", encoding="utf-8")
    return count
