"""Mẫu nộp có thể chưa công bố: cột `sample.published_at`

Revision ID: 0016
Revises: 0015
Create Date: 2026-10-27
"""

import sqlalchemy as sa
from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Mặc định `now()` điền mọi dòng có sẵn: bản ghi GenBank và mẫu nộp trước Phase 38 vẫn công khai như trước.
    op.add_column(
        "sample",
        sa.Column("published_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True),
    )


def downgrade() -> None:
    # Schema cũ không có chỗ ghi "chưa công bố": bỏ cột thì mẫu chưa công bố hiện ra ở API công khai và vào build.
    # Công bố hay xoá chúng là quyết định của người vận hành, không phải của migration.
    private = op.get_bind().scalar(sa.text("SELECT count(*) FROM sample WHERE published_at IS NULL"))
    if private:
        raise RuntimeError(
            f"{private} sample(s) are not published and would become public without the published_at column; "
            "publish or delete them first"
        )
    op.drop_column("sample", "published_at")
