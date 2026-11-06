"""Metadata riêng của phòng và lý do ẩn: `submission.district`, `lab_code`, `sent_by`; `sample.hidden_reason`

Revision ID: 0024
Revises: 0023
Create Date: 2026-11-21

Phase 59. Ba trường riêng nằm ở `submission`, không ở `sample`: chỉ phòng đã nộp và admin thấy, không vào bản publish
hay hash đầu vào. Mọi giá trị cũ là rỗng. Downgrade bỏ các cột (mất giá trị đã nhập).
"""

import sqlalchemy as sa
from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("submission", sa.Column("district", sa.String(100), nullable=True))
    op.add_column("submission", sa.Column("lab_code", sa.String(60), nullable=True))
    op.add_column("submission", sa.Column("sent_by", sa.String(200), nullable=True))
    op.add_column("sample", sa.Column("hidden_reason", sa.String(500), nullable=True))


def downgrade() -> None:
    op.drop_column("sample", "hidden_reason")
    op.drop_column("submission", "sent_by")
    op.drop_column("submission", "lab_code")
    op.drop_column("submission", "district")
