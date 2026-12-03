"""Tín hiệu giám sát: bảng `lineage_seen` và `surveillance_signal`

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-03

Phase 75 (`specs/SPEC-tin-hieu-giam-sat.md`). `lineage_seen` giữ các cặp (tỉnh, dòng) đã có trong bản hiện hành của mỗi
dataset; `surveillance_signal` giữ tín hiệu "dòng lần đầu ở tỉnh" và "mẫu nộp trên cành dài". Bảng mới, rỗng: lần
publish đầu tiên sau nâng cấp của mỗi dataset chỉ ghi mốc. Downgrade xoá cả hai bảng.
"""

import sqlalchemy as sa
from alembic import op

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None

KINDS = ("new_lineage", "long_branch")


def upgrade() -> None:
    op.create_table(
        "lineage_seen",
        sa.Column("dataset_id", sa.BigInteger(), nullable=False),
        sa.Column("unit_code", sa.String(60), nullable=False),
        sa.Column("lineage", sa.String(60), nullable=False),
        sa.Column("first_build_id", sa.BigInteger(), nullable=True),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(
            ["dataset_id"], ["dataset_def.id"], name=op.f("fk_lineage_seen_dataset_id_dataset_def"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["unit_code"], ["admin_unit.code"], name=op.f("fk_lineage_seen_unit_code_admin_unit")),
        sa.ForeignKeyConstraint(
            ["first_build_id"], ["build.id"], name=op.f("fk_lineage_seen_first_build_id_build"), ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("dataset_id", "unit_code", "lineage", name=op.f("pk_lineage_seen")),
    )
    op.create_index(op.f("ix_lineage_seen_first_build_id"), "lineage_seen", ["first_build_id"])
    op.create_table(
        "surveillance_signal",
        sa.Column("id", sa.BigInteger(), sa.Identity(), nullable=False),
        sa.Column("dataset_id", sa.BigInteger(), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("sample_id", sa.BigInteger(), nullable=False),
        sa.Column("build_id", sa.BigInteger(), nullable=True),
        sa.Column("unit_code", sa.String(60), nullable=True),
        sa.Column("lineage", sa.String(60), nullable=True),
        sa.Column("branch_substitutions", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint(
            "kind IN (" + ", ".join(f"'{kind}'" for kind in KINDS) + ")",
            name=op.f("ck_surveillance_signal_kind_known"),
        ),
        sa.ForeignKeyConstraint(
            ["dataset_id"],
            ["dataset_def.id"],
            name=op.f("fk_surveillance_signal_dataset_id_dataset_def"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["sample_id"], ["sample.id"], name=op.f("fk_surveillance_signal_sample_id_sample"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["build_id"], ["build.id"], name=op.f("fk_surveillance_signal_build_id_build"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["unit_code"], ["admin_unit.code"], name=op.f("fk_surveillance_signal_unit_code_admin_unit")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_surveillance_signal")),
    )
    for column in ("dataset_id", "sample_id", "build_id"):
        op.create_index(op.f(f"ix_surveillance_signal_{column}"), "surveillance_signal", [column])
    op.create_index(
        "uq_surveillance_signal_long_branch",
        "surveillance_signal",
        ["dataset_id", "sample_id"],
        unique=True,
        postgresql_where=sa.text("kind = 'long_branch'"),
    )
    op.create_index(
        "uq_surveillance_signal_new_lineage",
        "surveillance_signal",
        ["dataset_id", "unit_code", "lineage", "sample_id"],
        unique=True,
        postgresql_where=sa.text("kind = 'new_lineage'"),
    )


def downgrade() -> None:
    op.drop_table("surveillance_signal")
    op.drop_table("lineage_seen")
