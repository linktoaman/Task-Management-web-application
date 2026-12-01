"""Exercise the real identity migration and store on PostgreSQL."""

import asyncio
from importlib import import_module
from os import getenv
from secrets import token_urlsafe
from uuid import uuid4

import pytest
import pytest_asyncio
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import make_url, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.schema import CreateSchema, DropSchema

from app.auth.sessions import Attempt, SessionStore

ISSUER = "https://id.example.test/company"
SUBJECT = "staff-subject"


def _apply_identity_migration(connection):
    migration = import_module("migrations.versions.001_company_identity")
    with Operations.context(MigrationContext.configure(connection)):
        migration.upgrade()


@pytest_asyncio.fixture
async def postgres_identity():
    """Provision a temporary schema in the disposable test database."""
    database_url = getenv("TASK_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("Set TASK_TEST_DATABASE_URL to a disposable PostgreSQL DB")
    url = make_url(database_url).set(drivername="postgresql+psycopg")
    schema = f"identity_test_{uuid4().hex}"
    admin = create_async_engine(url, hide_parameters=True)
    engine = create_async_engine(
        url, connect_args={"options": f"-csearch_path={schema}"},
        hide_parameters=True,
    )
    principal = uuid4()
    try:
        async with admin.begin() as connection:
            await connection.execute(CreateSchema(schema))
        async with engine.begin() as connection:
            await connection.run_sync(_apply_identity_migration)
            await connection.execute(text("""
                INSERT INTO auth_principal (id, issuer, subject, enabled)
                VALUES (:id, :issuer, :subject, true)
            """), {"id": principal, "issuer": ISSUER, "subject": SUBJECT})
        yield SessionStore(engine), principal
    finally:
        await engine.dispose()
        try:
            async with admin.begin() as connection:
                await connection.execute(
                    DropSchema(schema, cascade=True, if_exists=True),
                )
        finally:
            await admin.dispose()


@pytest.mark.asyncio
async def test_postgres_consumption_expiry_and_revocation(
    postgres_identity, checks,
):
    """Reject reuse after consumption, expiry, or revocation.

    7415ae8993b948b0ba46207b88bb7a41 TASK-001 AC-002.
    """
    store, principal = postgres_identity
    browser = token_urlsafe(32)
    attempt = Attempt.for_browser(token_urlsafe(32), token_urlsafe(48), None)
    expired = token_urlsafe(32)
    await store.save_attempt(expired, browser, attempt, -1)
    checks.assertIsNone(await store.consume_attempt(expired, browser))

    state = token_urlsafe(32)
    await store.save_attempt(state, browser, attempt, 60)
    results = await asyncio.gather(
        store.consume_attempt(state, browser),
        store.consume_attempt(state, browser),
    )
    checks.assertCountEqual(results, [attempt, None])
    expired_session = token_urlsafe(32)
    checks.assertEqual(
        await store.rotate(
            ISSUER, SUBJECT, state, browser, expired_session, -1,
        ),
        principal,
    )
    checks.assertIsNone(await store.active_principal(expired_session))

    state = token_urlsafe(32)
    active = token_urlsafe(32)
    await store.save_attempt(state, browser, attempt, 60)
    checks.assertEqual(await store.consume_attempt(state, browser), attempt)
    checks.assertEqual(
        await store.rotate(ISSUER, SUBJECT, state, browser, active, 60),
        principal,
    )
    checks.assertEqual(await store.active_principal(active), principal)
    await store.revoke(active)
    checks.assertIsNone(await store.active_principal(active))


@pytest.mark.asyncio
async def test_postgres_only_current_callback_can_issue(
    postgres_identity, checks,
):
    """Keep only the winning session when callbacks overlap.

    7415ae8993b948b0ba46207b88bb7a41 TASK-001 AC-001.
    """
    store, principal = postgres_identity
    browser, older, newer = (token_urlsafe(32) for _ in range(3))
    attempt = Attempt.for_browser(token_urlsafe(32), token_urlsafe(48), None)
    await store.save_attempt(older, browser, attempt, 60)
    checks.assertEqual(await store.consume_attempt(older, browser), attempt)
    await store.save_attempt(newer, browser, attempt, 60)
    checks.assertEqual(await store.consume_attempt(newer, browser), attempt)
    losing_session, winning_session = token_urlsafe(32), token_urlsafe(32)
    checks.assertIsNone(
        await store.rotate(
            ISSUER, SUBJECT, older, browser, losing_session, 60,
        ),
    )
    checks.assertEqual(
        await store.rotate(
            ISSUER, SUBJECT, newer, browser, winning_session, 60,
        ),
        principal,
    )
    checks.assertIsNone(await store.active_principal(losing_session))
    checks.assertEqual(
        await store.active_principal(winning_session), principal,
    )

    latest, latest_session = token_urlsafe(32), token_urlsafe(32)
    await store.save_attempt(latest, browser, attempt, 60)
    checks.assertEqual(await store.consume_attempt(latest, browser), attempt)
    checks.assertEqual(
        await store.rotate(
            ISSUER, SUBJECT, latest, browser, latest_session, 60,
        ),
        principal,
    )
    checks.assertIsNone(await store.active_principal(winning_session))
    checks.assertEqual(await store.active_principal(latest_session), principal)


@pytest.mark.asyncio
async def test_postgres_principal_id_cannot_change(postgres_identity, checks):
    """Keep provisioned IDs immutable even before session issuance.

    7415ae8993b948b0ba46207b88bb7a41 TASK-001 AC-001.
    """
    store, principal = postgres_identity
    with pytest.raises(IntegrityError) as failure:
        async with store.engine.begin() as connection:
            await connection.execute(text("""
                UPDATE auth_principal SET id = :new_id WHERE id = :id
            """), {"new_id": uuid4(), "id": principal})
    checks.assertEqual(failure.value.orig.sqlstate, "23514")
