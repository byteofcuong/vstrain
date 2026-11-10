"""Mầm bệnh và các dataset mặc định, tạo cùng lúc khởi tạo database, theo từng `pathogen.toml`."""

from collections.abc import Iterable

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import DatasetDef, PathogenDef
from app.pathogens.registry import PATHOGENS, Pathogen


def seed_pathogens(session: Session, pathogens: Iterable[Pathogen] | None = None) -> int:
    """Ghi mã và tên của mọi mầm bệnh trong cấu hình vào bảng `pathogen` (Phase 65): thêm cái chưa có, sửa tên cái đã
    có. Dòng của mầm bệnh đã bỏ khỏi cấu hình được giữ, vì mẫu và dataset cũ còn trỏ tới nó."""
    rows = [
        {"id": pathogen.id, "name_vi": pathogen.name_vi, "name_en": pathogen.name_en}
        for pathogen in (PATHOGENS.values() if pathogens is None else pathogens)
    ]
    if not rows:
        return 0
    statement = insert(PathogenDef).values(rows)
    statement = statement.on_conflict_do_update(
        index_elements=[PathogenDef.id],
        set_={"name_vi": statement.excluded.name_vi, "name_en": statement.excluded.name_en},
    )
    session.execute(statement)
    return len(rows)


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
