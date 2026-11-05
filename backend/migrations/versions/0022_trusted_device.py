"""Trình duyệt quen và chuỗi lần sai mật khẩu: bảng `trusted_device`; `app_user.failed_since` thành `last_failed_at`

Revision ID: 0022
Revises: 0021
Create Date: 2026-11-20

Phase 57. Khoá cứng 15 phút được thay bằng thời gian chờ tăng dần, và chuỗi lần sai về 0 sau 24 giờ không sai nên
cột cần giờ của lần sai gần nhất. Cột cũ là giờ bắt đầu chuỗi: đổi tên giữ nguyên giá trị, nên một chuỗi đang dở bị
coi là cũ hơn thật; nhiều nhất là chờ ít hơn một lần. Downgrade xoá bảng và đổi tên cột lại.
"""

import sqlalchemy as sa
from alembic import op

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("app_user", "failed_since", new_column_name="last_failed_at")
    op.create_table(
        "trusted_device",
        sa.Column("id", sa.BigInteger(), sa.Identity(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("failed_logins", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("last_failed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["user_id"], ["app_user.id"], name=op.f("fk_trusted_device_user_id_app_user"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_trusted_device")),
        sa.UniqueConstraint("token_hash", name=op.f("uq_trusted_device_token_hash")),
    )
    op.create_index(op.f("ix_trusted_device_user_id"), "trusted_device", ["user_id"])


def downgrade() -> None:
    op.drop_table("trusted_device")
    op.alter_column("app_user", "last_failed_at", new_column_name="failed_since")
