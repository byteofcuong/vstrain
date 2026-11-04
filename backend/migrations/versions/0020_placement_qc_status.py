"""Trạng thái QC của Nextclade cho mỗi lần gắn tạm: cột `sample_placement.qc_status`

Revision ID: 0020
Revises: 0019
Create Date: 2026-11-19

Phase 55. `good`, `mediocre` hay `bad` theo cấu hình QC của dataset Nextclade của mầm bệnh; rỗng với dòng cũ (gắn trước
khi có cấu hình QC) và với mầm bệnh không có cấu hình đó. Dòng cũ được ghi lại ở lần gắn kế tiếp (sau lần dựng cây
sau), không tính bù.
"""

import sqlalchemy as sa
from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("sample_placement", sa.Column("qc_status", sa.String(20), nullable=True))
    op.create_check_constraint(
        op.f("ck_sample_placement_qc_status_known"), "sample_placement", "qc_status IN ('good', 'mediocre', 'bad')"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_sample_placement_qc_status_known"), "sample_placement", type_="check")
    op.drop_column("sample_placement", "qc_status")
