"""Verify migration isolation and database configuration safeguards."""

import pytest
from pydantic import SecretStr

from app.db import (
    DatabaseSettings,
    create_migration_engine,
    create_runtime_engine,
)
from app.migrate import main


def test_offline_migration_does_not_need_credentials(
    monkeypatch, capsys, checks,
):
    """FEAT-000 TASK-001 AC-002: Run Alembic without a DB connection."""
    monkeypatch.delenv("TASK_ENV", raising=False)
    monkeypatch.delenv("TASK_DATABASE_URL", raising=False)
    checks.assertEqual(main(["upgrade", "head", "--sql"]), 0)
    output = capsys.readouterr()
    checks.assertIn("BEGIN;", output.out)
    checks.assertIn("COMMIT;", output.out)
    checks.assertEqual(output.err, "")


def test_migration_error_does_not_expose_connection_settings(
    monkeypatch, capsys, checks,
):
    """FEAT-000 TASK-001 AC-002: Never print connection error details."""
    monkeypatch.setenv("TASK_ENV", "local")
    monkeypatch.setenv("TASK_DATABASE_URL", "invalid-url-marker")
    checks.assertEqual(main(["upgrade", "head"]), 1)
    output = capsys.readouterr()
    checks.assertEqual(output.err, "Migration upgrade failed.\n")
    checks.assertEqual(output.out, "")


@pytest.mark.parametrize(
    "engine_factory", [create_runtime_engine, create_migration_engine],
)
def test_database_engines_require_explicit_environment(
    monkeypatch, engine_factory,
):
    """FEAT-000 TASK-001 AC-002: Reject missing TASK_ENV before DB use."""
    monkeypatch.delenv("TASK_ENV", raising=False)
    monkeypatch.delenv("TASK_DATABASE_CA_FILE", raising=False)
    monkeypatch.setenv("TASK_DATABASE_URL", "postgresql://app@localhost/tasks")
    with pytest.raises(ValueError, match="Invalid PostgreSQL configuration"):
        engine_factory()


def test_deployed_connection_requires_host_verifying_tls(tmp_path, checks):
    """FEAT-000 TASK-001 AC-002: Reject deployed DB links without a CA."""
    db_url = SecretStr("postgresql://runtime@db.example/tasks")
    with pytest.raises(ValueError, match="CA file is required"):
        DatabaseSettings(
            env="production", database_url=db_url, database_ca_file=None,
        ).connection_url()

    ca_file = tmp_path / "ca.pem"
    ca_file.touch()
    url = DatabaseSettings(
        env="production", database_url=db_url, database_ca_file=ca_file,
    ).connection_url()
    checks.assertEqual(url.query["sslmode"], "verify-full")
    checks.assertEqual(url.query["sslrootcert"], str(ca_file))
