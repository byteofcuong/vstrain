"""Phòng xét nghiệm: bảng `lab`, `app_user.lab_id`, `submission.lab_id`

Revision ID: 0023
Revises: 0022
Create Date: 2026-11-20

Phase 58. Mẫu nộp thuộc về một phòng, không thuộc về tài khoản đã gửi nó. Mỗi người nộp, và mỗi admin đã từng nộp,
thành một phòng riêng tên "Phòng <id của tài khoản>": tên phòng là thông tin công khai trên cây, nên không lấy tên hay
email của người dùng. Mẫu đã nộp thuộc phòng của người nộp. Downgrade bỏ phòng; `submission.submitter_id` vẫn còn nên
quyền về lại theo người như trước.
"""

import unicodedata

import sqlalchemy as sa
from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def _key(name: str) -> str:
    # Cùng luật với `app.accounts.labs.name_key`; viết lại ở đây để migration không đổi theo mã của app.
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", name).casefold())


def upgrade() -> None:
    op.create_table(
        "lab",
        sa.Column("id", sa.BigInteger(), sa.Identity(), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("name_key", sa.String(400), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_lab")),
        sa.UniqueConstraint("name_key", name=op.f("uq_lab_name_key")),
    )
    op.add_column("app_user", sa.Column("lab_id", sa.BigInteger(), nullable=True))
    op.create_foreign_key(op.f("fk_app_user_lab_id_lab"), "app_user", "lab", ["lab_id"], ["id"], ondelete="RESTRICT")
    op.create_index(op.f("ix_app_user_lab_id"), "app_user", ["lab_id"])
    op.add_column("submission", sa.Column("lab_id", sa.BigInteger(), nullable=True))
    op.create_foreign_key(
        op.f("fk_submission_lab_id_lab"), "submission", "lab", ["lab_id"], ["id"], ondelete="RESTRICT"
    )
    op.create_index(op.f("ix_submission_lab_id"), "submission", ["lab_id"])

    connection = op.get_bind()
    needing = connection.execute(
        sa.text(
            "SELECT id FROM app_user WHERE role = 'submitter' "
            "OR id IN (SELECT submitter_id FROM submission) ORDER BY id"
        )
    ).scalars()
    for user_id in list(needing):
        name = f"Phòng {user_id}"
        lab_id = connection.execute(
            sa.text("INSERT INTO lab (name, name_key) VALUES (:n, :k) RETURNING id"), {"n": name, "k": _key(name)}
        ).scalar_one()
        connection.execute(sa.text("UPDATE app_user SET lab_id = :l WHERE id = :u"), {"l": lab_id, "u": user_id})
    connection.execute(
        sa.text(
            "UPDATE submission SET lab_id = app_user.lab_id FROM app_user WHERE app_user.id = submission.submitter_id"
        )
    )

    op.alter_column("submission", "lab_id", nullable=False)
    op.create_check_constraint(op.f("ck_app_user_lab_required"), "app_user", "role = 'admin' OR lab_id IS NOT NULL")


def downgrade() -> None:
    op.drop_constraint(op.f("ck_app_user_lab_required"), "app_user", type_="check")
    op.drop_index(op.f("ix_submission_lab_id"), table_name="submission")
    op.drop_constraint(op.f("fk_submission_lab_id_lab"), "submission", type_="foreignkey")
    op.drop_column("submission", "lab_id")
    op.drop_index(op.f("ix_app_user_lab_id"), table_name="app_user")
    op.drop_constraint(op.f("fk_app_user_lab_id_lab"), "app_user", type_="foreignkey")
    op.drop_column("app_user", "lab_id")
    op.drop_table("lab")
