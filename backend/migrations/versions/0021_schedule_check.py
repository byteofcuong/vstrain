"""Lượt xét lịch build gần nhất của mỗi dataset: bảng `schedule_check`; quên vai cũ của worker nhanh

Revision ID: 0021
Revises: 0020
Create Date: 2026-11-20

Phase 56. Mỗi lượt xét lịch ghi kết quả cho từng dataset có lịch (`queued`, `unchanged`, `no_samples`, `too_soon`,
`waiting`, `not_buildable`); dataset vừa được thấy là không đổi thì một giờ sau lịch mới tính lại tập mẫu.

Worker nhanh đổi vai từ `ingest_sample` sang `fast` (làn nhanh nhận thêm `publish_build`, `place_pending`). Dòng
`worker_presence` của vai cũ bị xoá: để lại thì nó im lặng và làm `/api/health` báo "degraded" suốt một tuần. Downgrade
không dựng lại dòng đó: worker cũ tự ghi lại khi chạy.
"""

import sqlalchemy as sa
from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None

OUTCOMES = ("queued", "unchanged", "no_samples", "too_soon", "waiting", "not_buildable")


def upgrade() -> None:
    op.create_table(
        "schedule_check",
        sa.Column("dataset_id", sa.BigInteger(), nullable=False),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("computed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("outcome", sa.String(20), nullable=False),
        sa.Column("inputs_hash", sa.String(64), nullable=True),
        sa.CheckConstraint(
            "outcome IN (" + ", ".join(f"'{outcome}'" for outcome in OUTCOMES) + ")",
            name=op.f("ck_schedule_check_outcome_known"),
        ),
        sa.ForeignKeyConstraint(
            ["dataset_id"],
            ["dataset_def.id"],
            name=op.f("fk_schedule_check_dataset_id_dataset_def"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("dataset_id", name=op.f("pk_schedule_check")),
    )
    op.execute("DELETE FROM worker_presence WHERE role = 'ingest_sample'")


def downgrade() -> None:
    op.drop_table("schedule_check")
