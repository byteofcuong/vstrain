"""Dataset trỏ tới một đích của workflow: serotype, gen, độ dài tối thiểu; `lineage` thành tuỳ chọn

Revision ID: 0014
Revises: 0013
Create Date: 2026-10-23
"""

import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None

_LINEAGE_CHECK = "ck_dataset_def_lineage_is_the_serotype_of_a_genome_tree"


def upgrade() -> None:
    op.add_column("dataset_def", sa.Column("serotype", sa.String(40), nullable=True))
    op.add_column("dataset_def", sa.Column("gene", sa.String(40), nullable=True))
    op.add_column("dataset_def", sa.Column("min_length", sa.Integer(), nullable=True))
    # Mọi dataset có trước là cây genome của serotype ghi ở `lineage`; 5.000 là `filter.min_length` của workflow.
    op.execute("UPDATE dataset_def SET serotype = lineage, gene = 'genome', min_length = 5000")
    for column in ("serotype", "gene", "min_length"):
        op.alter_column("dataset_def", column, nullable=False)
    op.alter_column("dataset_def", "lineage", nullable=True)
    # `lineage` chỉ còn để tương thích: là serotype của cây genome một serotype, trống với cây khác.
    op.create_check_constraint(
        op.f(_LINEAGE_CHECK), "dataset_def", "lineage IS NULL OR (lineage = serotype AND gene = 'genome')"
    )


def downgrade() -> None:
    # Schema cũ bắt buộc mỗi dataset có một lineage. Xoá dataset là xoá theo mọi build của nó: đó là quyết định
    # của người vận hành, không phải của migration.
    without = op.get_bind().scalar(sa.text("SELECT count(*) FROM dataset_def WHERE lineage IS NULL"))
    if without:
        raise RuntimeError(
            f"{without} datasets have no lineage (an E gene tree or a tree of all serotypes) and cannot exist in the "
            "older schema; delete them first"
        )
    op.drop_constraint(op.f(_LINEAGE_CHECK), "dataset_def", type_="check")
    op.alter_column("dataset_def", "lineage", nullable=False)
    for column in ("min_length", "gene", "serotype"):
        op.drop_column("dataset_def", column)
