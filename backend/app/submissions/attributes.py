"""Giá trị một mẫu tạm sẽ mang trong các cột của bản publish khi nó đã thành tip chính thức (Phase 34).

Tip tạm phải lọc đúng như tip chính thức của lần dựng sau, nên giá trị lấy từ đúng nguồn mà bản publish dùng: các ô
của file metadata mà build ghi cho mẫu (`app/build/metadata.py`, cùng hàm với file đầu vào của workflow), các cột của
webapp (`app/build/publish.py`), và clade Nextclade gán lúc gắn tạm. Cột không có ở đây là cột hệ thống không biết
tip tạm sẽ mang giá trị gì (cột do workflow tính trên cây).
"""

from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.build.metadata import input_rows, table
from app.models import DatasetDef, Lab, Sample, Submission
from app.pathogens import Pathogen

# Ô của file metadata không phải cột của bản publish: mã mẫu và ngày.
NOT_COLUMNS = frozenset({"vs_id", "strain", "accession", "date"})


def provisional_attributes(
    session: Session,
    dataset: DatasetDef,
    pathogen: Pathogen,
    samples: Sequence[tuple[Sample, str | None]],
) -> dict[int, dict[str, str | None]]:
    """Giá trị theo cột của từng mẫu tạm; `samples` là các cặp (mẫu, clade lúc gắn). Ô trống là `None` ("thiếu")."""
    if not samples:
        return {}
    columns, cells = table(pathogen)
    labs = dict(
        session.execute(
            select(Submission.sample_id, Lab.name)
            .join(Lab, Lab.id == Submission.lab_id)
            .where(Submission.sample_id.in_([sample.id for sample, _ in samples]))
        ).all()
    )
    rows = session.execute(input_rows(Sample.id).where(Sample.id.in_([sample.id for sample, _ in samples]))).all()
    written = {
        row.id: {name: cell or None for name, cell in zip(columns, cells(row), strict=True) if name not in NOT_COLUMNS}
        for row in rows
    }
    return {
        sample.id: {
            **written.get(sample.id, {}),
            # Cột của webapp, như `WEBAPP_COLUMNS` của bản publish; vai trò như lúc chọn mẫu (`selection.py`).
            "unit": sample.admin_unit_code,
            "vn_region": sample.region_code,
            "role": "home" if sample.country == dataset.home_country else "context",
            # Phòng đã nộp mẫu (Phase 58), như cột `lab` của bản publish.
            "lab": labs.get(sample.id),
            # `clade_membership` của workflow có tên cột `clade` trong bản publish.
            "clade": clade,
        }
        for sample, clade in samples
    }
