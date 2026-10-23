"""Số A, C, G, T của mỗi chuỗi, do database tính, để chọn mẫu theo `min_length` của workflow

Revision ID: 0015
Revises: 0014
Create Date: 2026-10-23
"""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Cột sinh tự động: PostgreSQL tính cho mọi dòng có sẵn khi thêm cột (viết lại bảng một lần), và cho mọi lần ghi
    # về sau. Trùng với cách `augur filter --min-length` đếm: chỉ A, C, G, T.
    op.add_column(
        "sample_sequence",
        sa.Column(
            "acgt_count",
            sa.Integer(),
            sa.Computed("length(regexp_replace(sequence, '[^ACGTacgt]', '', 'g'))", persisted=True),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("sample_sequence", "acgt_count")
