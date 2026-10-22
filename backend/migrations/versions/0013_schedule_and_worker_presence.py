"""Lịch mặc định 24 giờ cho dataset chưa có lịch; bảng dấu hiệu còn sống của worker

Revision ID: 0013
Revises: 0012
Create Date: 2026-10-23
"""

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Lịch chỉ dựng lại khi đầu vào đổi (ADR-010), nên 24 giờ là trần độ trễ chứ không phải một lần dựng mỗi ngày.
    op.execute("UPDATE dataset_def SET build_interval_hours = 24 WHERE build_interval_hours IS NULL")
    op.create_table(
        "worker_presence",
        sa.Column("role", sa.String(200), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("seen_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("role", name=op.f("pk_worker_presence")),
    )


def downgrade() -> None:
    op.drop_table("worker_presence")
    # Lịch không được đặt lại thành trống: không biết dòng nào vốn trống. Admin tắt lịch được như cũ.
