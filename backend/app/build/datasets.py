"""Các dataset mặc định, tạo cùng lúc khởi tạo database, theo `[[datasets]]` của từng `pathogen.toml`."""

from collections.abc import Iterable

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import DatasetDef
from app.pathogens.registry import PATHOGENS, Pathogen


def seed_datasets(session: Session, pathogens: Iterable[Pathogen] | None = None) -> int:
    """Tạo các dataset trong cấu hình nếu chưa có; dataset đã có được giữ nguyên, kể cả khi đã bị chỉnh."""
    rows = [
        {
            "slug": spec.slug,
            "title": spec.title_vi,
            "pathogen": pathogen.id,
            "serotype": spec.serotype,
            "gene": spec.gene,
            "min_length": spec.min_length,
            "lineage": pathogen.lineage_of(spec),
            "max_samples": spec.max_samples,
            "min_context_share": spec.min_context_share,
            # Lịch chỉ dựng lại khi đầu vào đổi (ADR-010): là độ trễ tối đa để mẫu mới thành tip chính thức.
            "build_interval_hours": spec.interval_hours,
        }
        for pathogen in (PATHOGENS.values() if pathogens is None else pathogens)
        for spec in pathogen.datasets
    ]
    if not rows:
        return 0
    statement = insert(DatasetDef).values(rows).on_conflict_do_nothing(index_elements=[DatasetDef.slug])
    # Đếm bằng RETURNING: rowcount không đáng tin với lệnh chèn nhiều dòng.
    return len(session.execute(statement.returning(DatasetDef.id)).all())
