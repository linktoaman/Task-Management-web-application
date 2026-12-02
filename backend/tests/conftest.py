"""Provide shared assertions and task database fixtures."""

from hashlib import sha256
from importlib import import_module
from os import getenv
from secrets import token_urlsafe
from unittest import TestCase
from uuid import uuid4

import pytest
import pytest_asyncio
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import make_url, text
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.schema import CreateSchema, DropSchema
from task_support import ORIGIN

from app.auth.sessions import SessionStore
from app.main import create_app
from app.tasks.repository import TaskRepository


@pytest.fixture
def checks() -> TestCase:
    """Return standard-library assertion methods for pytest tests."""
    return TestCase()


def _apply_task_migrations(connection):
    with Operations.context(MigrationContext.configure(connection)):
        for revision in ("001_company_identity", "002_owner_tasks"):
            import_module(f"migrations.versions.{revision}").upgrade()


@pytest_asyncio.fixture
async def postgres_tasks():
    """Provision two enabled principals and sessions in a disposable schema."""
    database_url = getenv("TASK_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("Set TASK_TEST_DATABASE_URL to a disposable PostgreSQL DB")
    url = make_url(database_url).set(drivername="postgresql+psycopg")
    schema = f"tasks_test_{uuid4().hex}"
    admin = create_async_engine(url, hide_parameters=True)
    engine = create_async_engine(
        url, connect_args={"options": f"-csearch_path={schema}"},
        hide_parameters=True,
    )
    tokens = [token_urlsafe(32), token_urlsafe(32)]
    try:
        async with admin.begin() as connection:
            await connection.execute(CreateSchema(schema))
        async with engine.begin() as connection:
            await connection.run_sync(_apply_task_migrations)
            for token in tokens:
                principal = uuid4()
                await connection.execute(text("""
                    INSERT INTO auth_principal (id, issuer, subject, enabled)
                    VALUES (:id, :issuer, :subject, true)
                """), {
                    "id": principal, "issuer": "https://identity.example.test",
                    "subject": str(principal),
                })
                await connection.execute(text("""
                    INSERT INTO auth_session
                        (token_digest, principal_id, expires_at)
                    VALUES (:digest, :id, now() + interval '10 minutes')
                """), {
                    "digest": sha256(token.encode()).digest(), "id": principal,
                })
        app = create_app()
        app.state.auth_origin = ORIGIN
        app.state.session_store = SessionStore(engine)
        app.state.task_repository = TaskRepository(engine)
        yield app, engine, tokens
    finally:
        await engine.dispose()
        try:
            async with admin.begin() as connection:
                await connection.execute(
                    DropSchema(schema, cascade=True, if_exists=True),
                )
        finally:
            await admin.dispose()
