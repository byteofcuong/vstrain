"""Vì sao một cây không có mẫu nộp: bảng `submission_outcome` thay khoá `dropped_from` trong `sample.meta`

Revision ID: 0019
Revises: 0018
Create Date: 2026-11-19

Phase 52. Khoá cũ chỉ là danh sách slug, không nói bước nào bỏ mẫu hay lần dựng nào. Ghi chú cũ thành dòng có lý do
`unknown`, gắn với build hiện hành của dataset (nếu có); slug của dataset đã bị xoá thì bỏ. Downgrade dựng lại danh
sách slug từ bảng.
"""

import sqlalchemy as sa
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None

REASONS = ("no_room", "gene_cut", "filtered", "clock_filter", "unknown")


def upgrade() -> None:
    op.create_table(
        "submission_outcome",
        sa.Column("sample_id", sa.BigInteger(), nullable=False),
        sa.Column("dataset_id", sa.BigInteger(), nullable=False),
        sa.Column("build_id", sa.BigInteger(), nullable=True),
        sa.Column("reason", sa.String(20), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "reason IN (" + ", ".join(f"'{reason}'" for reason in REASONS) + ")",
            name=op.f("ck_submission_outcome_reason_known"),
        ),
        sa.ForeignKeyConstraint(
            ["sample_id"], ["sample.id"], name=op.f("fk_submission_outcome_sample_id_sample"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["dataset_id"],
            ["dataset_def.id"],
            name=op.f("fk_submission_outcome_dataset_id_dataset_def"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["build_id"], ["build.id"], name=op.f("fk_submission_outcome_build_id_build"), ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("sample_id", "dataset_id", name=op.f("pk_submission_outcome")),
    )
    op.create_index(op.f("ix_submission_outcome_dataset_id"), "submission_outcome", ["dataset_id"])
    op.create_index(op.f("ix_submission_outcome_build_id"), "submission_outcome", ["build_id"])
    op.execute(
        """
        INSERT INTO submission_outcome (sample_id, dataset_id, build_id, reason)
        SELECT sample.id, dataset_def.id, build.id, 'unknown'
        FROM sample
        CROSS JOIN LATERAL jsonb_array_elements_text(sample.meta -> 'dropped_from') AS noted(slug)
        JOIN dataset_def ON dataset_def.slug = noted.slug
        LEFT JOIN build ON build.dataset_id = dataset_def.id AND build.is_current
        WHERE jsonb_typeof(sample.meta -> 'dropped_from') = 'array'
        ON CONFLICT DO NOTHING
        """
    )
    op.execute("UPDATE sample SET meta = meta - 'dropped_from' WHERE meta ? 'dropped_from'")


def downgrade() -> None:
    op.execute(
        """
        UPDATE sample SET meta = sample.meta || jsonb_build_object('dropped_from', noted.slugs)
        FROM (
            SELECT submission_outcome.sample_id, jsonb_agg(dataset_def.slug ORDER BY dataset_def.slug) AS slugs
            FROM submission_outcome JOIN dataset_def ON dataset_def.id = submission_outcome.dataset_id
            GROUP BY submission_outcome.sample_id
        ) AS noted
        WHERE sample.id = noted.sample_id
        """
    )
    op.drop_table("submission_outcome")
