"""Chuẩn bị một lần build: ghi lại mẫu được chọn và viết đầu vào cho workflow, theo schema ingest của Nextstrain.

Tên mẫu là mã nội bộ. Tên hiển thị, địa danh gốc và ngày nguyên văn của người nộp không bao giờ được ghi vào đây
(ADR-003): workflow không cần chúng, và bản publish lấy chúng từ database. Giá trị chỉ đi vào file, không bao giờ
vào lệnh (ADR-011).
"""

import csv
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.build.metadata import input_rows, table
from app.build.selection import inputs_hash, require_buildable, select_samples
from app.build.workflow import input_names
from app.models import Build, BuildSample, DatasetDef, Sample, SampleSequence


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
    """Viết file metadata, file chuỗi (tên theo kiểu workflow, `input_names`) và hai danh sách rỗng vào `folder`.

    Trả về số mẫu. Chuỗi là chuỗi gốc: workflow tự gióng.
    """
    pathogen = require_buildable(dataset)
    columns, row_cells = table(pathogen)
    metadata_name, sequences_name = input_names(dataset)
    rows = session.execute(
        input_rows(SampleSequence.sequence)
        .join(BuildSample, BuildSample.sample_id == Sample.id)
        .where(BuildSample.build_id == build_id)
        .order_by(Sample.id)
    )
    count = 0
    with (
        (folder / metadata_name).open("w", encoding="utf-8", newline="") as handle,
        (folder / sequences_name).open("w", encoding="ascii", newline="\n") as fasta,
    ):
        # Ô có dấu nháy kép được đặt trong nháy (mặc định của `csv`); Augur đọc TSV theo cùng quy ước.
        metadata = csv.writer(handle, delimiter="\t", lineterminator="\n")
        metadata.writerow(columns)
        for row in rows:
            metadata.writerow(row_cells(row))
            fasta.write(f">{row.internal_id}\n{row.sequence}\n")
            count += 1
    # Danh sách của workflow khoá theo accession; mẫu đã được loại lúc chọn (`selection.py`).
    for name in ("exclude.txt", "include.txt"):
        (folder / name).write_text("", encoding="utf-8")
    return count


def root_sample(session: Session, build_id: int, dataset: DatasetDef) -> str | None:
    """Mã nội bộ của mẫu làm gốc cây (mẫu bắt buộc đầu tiên của cấu hình, ví dụ `Wuhan-Hu-1/2019` của ncov) nếu nó
    có trong build; `None` khi mầm bệnh không có mẫu bắt buộc."""
    names = require_buildable(dataset).always_include
    if not names:
        return None
    return session.scalar(
        select(Sample.internal_id)
        .join(BuildSample, BuildSample.sample_id == Sample.id)
        .where(BuildSample.build_id == build_id, Sample.display_name == names[0])
        .limit(1)
    )
