"""Create owner-scoped task storage and a submission key ledger."""

from pathlib import Path

from alembic import op

revision = "002_tasks"
down_revision = "001_identity"


def upgrade() -> None:
    """Apply the static task schema."""
    migration = Path(__file__).resolve().parents[1] / "002_tasks.sql"
    script = migration.read_text(encoding="utf-8").strip()
    op.execute(script.removesuffix(";"))


def downgrade() -> None:
    """Drop task storage without changing identity tables."""
    op.drop_table("task_submission")
    op.drop_table("task")
