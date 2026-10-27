"""Tạm dừng lịch tự động trong một khoảng có hạn: bảng `schedule_hold`

Revision ID: 0017
Revises: 0016
Create Date: 2026-10-28
"""

import sqlalchemy as sa
from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "schedule_hold",
        sa.Column("id", sa.SmallInteger(), server_default=sa.text("1"), autoincrement=False, nullable=False),
        sa.Column("until", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reason", sa.String(200), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("id = 1", name=op.f("ck_schedule_hold_one_row")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_schedule_hold")),
    )


def downgrade() -> None:
    # Bỏ bảng là bỏ luôn lần tạm dừng đang có: lịch chạy lại ngay, như khi tạm dừng hết hạn.
    op.drop_table("schedule_hold")
