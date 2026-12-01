"""Create company principals, sign-in attempts and revocable sessions."""

from pathlib import Path

from alembic import op

revision = "001_identity"
down_revision = None


def upgrade() -> None:
    """Apply the static identity schema."""
    migration = Path(__file__).resolve().parents[1] / "001_identity.sql"
    script = migration.read_text(encoding="utf-8").strip()
    op.execute(script.removesuffix(";"))


def downgrade() -> None:
    """Drop identity tables in dependency order."""
    op.drop_table("auth_session")
    op.drop_table("auth_attempt")
    op.drop_table("auth_principal")
    op.execute("DROP FUNCTION auth_reject_principal_id_change()")
