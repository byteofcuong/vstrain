"""Mẫu không còn mặc định công khai: bỏ mặc định của `sample.status` và `sample.published_at`

Revision ID: 0018
Revises: 0017
Create Date: 2026-11-19

Từ 0016, một câu INSERT quên hai cột này cho ra mẫu `accepted` đã công bố, tức công khai mà không gì báo (Phase 53, A2).
Bỏ mặc định thì quên `status` là lỗi (`NOT NULL`), quên `published_at` là mẫu chưa công bố. Dữ liệu có sẵn không đổi.
"""

import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("sample", "status", server_default=None)
    op.alter_column("sample", "published_at", server_default=None)


def downgrade() -> None:
    op.alter_column("sample", "status", server_default="accepted")
    op.alter_column("sample", "published_at", server_default=sa.func.now())
