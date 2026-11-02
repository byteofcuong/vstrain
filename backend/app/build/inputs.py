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
from app.build.selection import SUBMISSION, Selection, choose, inputs_hash, require_buildable
from app.build.workflow import adapter_for, input_names
from app.models import Build, BuildSample, DatasetDef, Sample, SampleSequence
from app.pathogens import get_pathogen


def start_build(session: Session, dataset: DatasetDef, job_id: int, selection: Selection | None = None) -> Build:
    """Ghi lại build cùng danh sách mẫu của nó: mẫu của `selection`, hay chọn mới khi không có."""
    choices = (selection or choose(session, dataset)).choices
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


def _listed(path: Path) -> set[str]:
    """Mục của một danh sách của workflow: mỗi dòng "<mục> [# chú thích]"; dòng trống và chú thích bị bỏ."""
    if not path.is_file():
        return set()
    entries = (line.split("#", 1)[0].strip() for line in path.read_text(encoding="utf-8").splitlines())
    return {entry for entry in entries if entry}


def _include(session: Session, build_id: int, dataset: DatasetDef, folder: Path) -> list[str]:
    """Mã nội bộ của mẫu mà workflow phải giữ: mẫu nộp được chọn (Phase 52), cộng mẫu của build có trong danh sách
    include của upstream (đổi từ accession hay tên mẫu sang mã nội bộ, vì tên mẫu trong workflow là mã nội bộ)."""
    upstream = adapter_for(get_pathogen(dataset.pathogen)).upstream_include(dataset)
    listed = _listed(folder.parent / upstream[0]) if upstream else set()
    key = Sample.accession if upstream and upstream[1] == "accession" else Sample.display_name
    members = session.execute(
        select(Sample.internal_id, Sample.source, key)
        .join(BuildSample, BuildSample.sample_id == Sample.id)
        .where(BuildSample.build_id == build_id)
    )
    return sorted(internal_id for internal_id, source, value in members if source == SUBMISSION or value in listed)


def write_inputs(session: Session, build_id: int, dataset: DatasetDef, folder: Path) -> int:
    """Viết file metadata, file chuỗi (tên theo kiểu workflow, `input_names`), `include.txt` và `exclude.txt` rỗng
    vào `folder` (thư mục `data/` trong thư mục chạy của workflow).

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
    # Mẫu bị loại đã bị loại lúc chọn (`selection.py`). `augur filter --include` giữ mẫu bất kể các bộ lọc khác.
    (folder / "exclude.txt").write_text("", encoding="utf-8")
    include = _include(session, build_id, dataset, folder)
    (folder / "include.txt").write_text("".join(f"{name}\n" for name in include), encoding="utf-8", newline="\n")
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
