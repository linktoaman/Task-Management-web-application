"""Track account revocation time and persist restricted audit events."""

import sqlalchemy as sa
from alembic import op

revision = "003_offboarding_retention"
down_revision = "002_tasks"


def upgrade() -> None:
    """Add the retention start and the transactional audit table."""
    op.add_column(
        "auth_principal",
        sa.Column("retention_started_at", sa.DateTime(timezone=True)),
    )
    op.create_check_constraint(
        op.f("ck_auth_principal_revocation_disabled"),
        "auth_principal",
        "retention_started_at IS NULL OR NOT enabled",
    )
    op.create_table(
        "offboarding_audit",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("event", sa.String(32), nullable=False),
        sa.Column("outcome", sa.String(16), nullable=False),
        sa.Column("request_id", sa.String(32)),
        sa.Column("tasks_removed", sa.BigInteger()),
    )
    op.create_index(
        "ix_offboarding_audit_recorded_at", "offboarding_audit",
        ["recorded_at"],
    )


def downgrade() -> None:
    """Remove the retention schema; do not use for deployment rollback."""
    op.drop_table("offboarding_audit")
    op.drop_constraint(
        op.f("ck_auth_principal_revocation_disabled"),
        "auth_principal",
        type_="check",
    )
    op.drop_column("auth_principal", "retention_started_at")
