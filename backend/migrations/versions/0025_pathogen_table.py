"""Bảng `pathogen`; `sample.pathogen` và `dataset_def.pathogen` thành khoá ngoại tới nó

Revision ID: 0025
Revises: 0024
Create Date: 2026-11-22

Phase 65 (review 2026-11-17, Đ5). Trước đây mã mầm bệnh là chuỗi tự do, chỉ registry kiểm lúc chạy. Bảng nhận mọi mã
đã có trong hai cột, với tên tạm là chính mã đó: `init-db` ghi tên thật từ `pathogen.toml` ngay sau
(`app.build.datasets.seed_pathogens`). Downgrade bỏ khoá ngoại và bảng, dữ liệu của hai cột giữ nguyên.
"""

import sqlalchemy as sa
from alembic import op

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "pathogen",
        sa.Column("id", sa.String(40), nullable=False),
        sa.Column("name_vi", sa.String(200), nullable=False),
        sa.Column("name_en", sa.String(200), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pathogen")),
    )
    op.execute(
        "INSERT INTO pathogen (id, name_vi, name_en) "
        "SELECT p, p, p FROM (SELECT pathogen AS p FROM sample UNION SELECT pathogen FROM dataset_def) AS used"
    )
    op.create_foreign_key(
        op.f("fk_sample_pathogen_pathogen"), "sample", "pathogen", ["pathogen"], ["id"], ondelete="RESTRICT"
    )
    op.create_foreign_key(
        op.f("fk_dataset_def_pathogen_pathogen"), "dataset_def", "pathogen", ["pathogen"], ["id"], ondelete="RESTRICT"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("fk_dataset_def_pathogen_pathogen"), "dataset_def", type_="foreignkey")
    op.drop_constraint(op.f("fk_sample_pathogen_pathogen"), "sample", type_="foreignkey")
    op.drop_table("pathogen")
