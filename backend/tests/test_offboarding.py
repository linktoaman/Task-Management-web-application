"""Verify offboarding policy gates and PostgreSQL state transitions."""

from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from os import getenv
from pathlib import Path
from secrets import token_urlsafe
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
import pytest_asyncio
from alembic import command
from alembic.config import Config
from alembic.migration import MigrationContext
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient
from sqlalchemy import make_url, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.schema import CreateSchema, DropSchema

from app.auth.offboarding import (
    SUPPORT,
    DatabaseAuditWriter,
    OffboardingError,
    purge_eligible_tasks,
    reconcile_isolated_restore,
    require_offboarding_operator,
)
from app.auth.principals import Principal, require_principal
from app.auth.sessions import SESSION_COOKIE, Attempt, SessionStore
from app.main import create_app
from app.tasks.repository import OwnerDisabled, TaskRepository
from app.tasks.schemas import TaskCreate

ISSUER = "https://id.example.test/company"
ORIGIN = "https://tasks.example.test"


async def _allow(_request):
    return True


def _client(app):
    return AsyncClient(transport=ASGITransport(app=app), base_url=ORIGIN)


@pytest.mark.asyncio
async def test_route_rejects_missing_privilege_and_invalid_id(
    tmp_path, checks,
):
    """7415ae8993b948b0ba46207b88bb7a41 TASK-003 AC-005.

    Require an approved verifier, privilege, and an immutable UUID.
    """
    route = f"/ops/accounts/{uuid4()}/revoke"
    writer = DatabaseAuditWriter()
    for options in (
        {"authorize_offboarding": _allow},
        {"offboarding_audit_writer": writer},
    ):
        async with _client(create_app(tmp_path, **options)) as client:
            checks.assertEqual((await client.post(route)).status_code, 404)

    engine = Mock()
    store = SessionStore(engine)
    app = create_app(
        tmp_path, authorize_offboarding=_allow,
        offboarding_audit_writer=writer,
    )

    async def deny_operator():
        raise HTTPException(403, "Request not allowed")

    try:
        app.dependency_overrides[require_offboarding_operator] = deny_operator
        async with _client(app) as client:
            checks.assertEqual((await client.post(route)).status_code, 403)
            app.dependency_overrides[require_offboarding_operator] = (
                lambda: store
            )
            invalid = await client.post("/ops/accounts/staff-email/revoke")
            checks.assertEqual(invalid.status_code, 422)
            checks.assertEqual(invalid.json(), {"detail": "Invalid request"})
    finally:
        app.dependency_overrides.clear()
    engine.begin.assert_not_called()


@pytest.mark.asyncio
async def test_operator_denial_audits_only_safe_metadata(tmp_path, checks):
    """7415ae8993b948b0ba46207b88bb7a41 TASK-003 AC-005 AC-006.

    Deny a valid account request and persist only the permitted audit fields.
    """
    connection = AsyncMock()

    @asynccontextmanager
    async def begin():
        yield connection

    writer = DatabaseAuditWriter()
    verifier = AsyncMock(return_value=False)
    app = create_app(
        tmp_path, authorize_offboarding=verifier,
        offboarding_audit_writer=writer,
    )
    app.state.session_store = SessionStore(Mock(begin=begin))
    async with _client(app) as client:
        response = await client.post(f"/ops/accounts/{uuid4()}/revoke")
    checks.assertEqual(response.status_code, 403)
    verifier.assert_awaited_once()
    connection.execute.assert_awaited_once()
    record = connection.execute.await_args.args[1]
    checks.assertEqual(set(record), {
        "id", "recorded_at", "event", "outcome", "request_id",
        "tasks_removed",
    })
    checks.assertEqual(record["event"], "account_revocation")
    checks.assertEqual(record["outcome"], "denied")
    checks.assertEqual(record["request_id"], response.headers["x-request-id"])
    checks.assertIsNone(record["tasks_removed"])


@pytest.mark.asyncio
@pytest.mark.parametrize("outcome", ["recorded", "not_found", "unavailable"])
async def test_revocation_reports_only_committed_outcomes(
    outcome, tmp_path, caplog, checks,
):
    """7415ae8993b948b0ba46207b88bb7a41 TASK-003 AC-005 AC-006.

    Audit the outcome before reporting it, and redact audit write failures.
    """
    started = datetime.now(UTC)
    row = Mock()
    row.scalar_one_or_none.return_value = (
        None if outcome == "not_found" else started
    )
    marker = "synthetic confidential audit exception"
    recorded = []

    @asynccontextmanager
    async def begin():
        pending = []
        connection = AsyncMock()

        async def execute(_statement, params):
            if "event" in params:
                if (
                    outcome == "unavailable"
                    and params["outcome"] == "recorded"
                ):
                    raise SQLAlchemyError(marker)
                pending.append(params["outcome"])
            return row

        connection.execute.side_effect = execute
        yield connection
        recorded.extend(pending)

    app = create_app(
        tmp_path, authorize_offboarding=_allow,
        offboarding_audit_writer=DatabaseAuditWriter(),
    )
    app.state.session_store = SessionStore(Mock(begin=begin))
    async with _client(app) as client:
        response = await client.post(f"/ops/accounts/{uuid4()}/revoke")
    if outcome == "recorded":
        checks.assertEqual(response.status_code, 200)
        checks.assertEqual(datetime.fromisoformat(
            response.json()["retention_started_at"],
        ), started)
    elif outcome == "not_found":
        checks.assertEqual(response.status_code, 404)
    else:
        checks.assertEqual(response.status_code, 503)
        checks.assertEqual(response.json(), {"detail": "Unavailable"})
        checks.assertNotIn(marker, caplog.text)
    checks.assertEqual(recorded, [
        "failed" if outcome == "unavailable" else outcome,
    ])


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", ["audit_write", "commit"])
async def test_purge_failure_is_redacted_and_retryable(
    failure, caplog, checks,
):
    """7415ae8993b948b0ba46207b88bb7a41 TASK-003 AC-005 AC-006.

    Reject unaudited purges and retry without reporting failed deletions.
    """
    marker = "synthetic confidential database exception"
    committed = []
    fail_next = True

    @asynccontextmanager
    async def begin():
        nonlocal fail_next
        connection = AsyncMock()
        connection.execute.return_value = Mock()
        connection.execute.return_value.scalar_one.return_value = 2
        fail = fail_next
        fail_next = False

        async def execute(_statement, params):
            if fail and failure == "audit_write" and "event" in params:
                raise SQLAlchemyError(marker)
            return connection.execute.return_value

        connection.execute.side_effect = execute
        yield connection
        if fail and failure == "commit":
            raise SQLAlchemyError(marker)
        committed.extend(
            call.args[1] for call in connection.execute.await_args_list
            if "event" in call.args[1]
        )

    engine = Mock(begin=Mock(side_effect=begin))
    interval = timedelta(seconds=12)
    with pytest.raises(OffboardingError, match="audit writer is required"):
        await purge_eligible_tasks(engine, retention=interval)
    engine.begin.assert_not_called()
    writer = DatabaseAuditWriter()
    with pytest.raises(OffboardingError, match="Task purge unavailable"):
        await purge_eligible_tasks(
            engine, retention=interval, audit_writer=writer,
        )
    checks.assertNotIn(marker, caplog.text)
    checks.assertEqual([event["outcome"] for event in committed], ["failed"])
    checks.assertIsNone(committed[0]["tasks_removed"])
    checks.assertTrue(any(
        record.name == SUPPORT.name for record in caplog.records
    ))
    checks.assertEqual(await purge_eligible_tasks(
        engine, retention=interval, audit_writer=writer,
    ), 2)
    checks.assertEqual(committed[-1]["outcome"], "committed")
    checks.assertEqual(committed[-1]["tasks_removed"], 2)


@pytest.mark.asyncio
async def test_stale_authorization_cannot_reach_task_rows(checks):
    """7415ae8993b948b0ba46207b88bb7a41 TASK-003 AC-005.

    Reject task queries when revocation follows the session check.
    """
    owner_id = uuid4()
    connection = AsyncMock()
    connection.execute.return_value = Mock()
    connection.execute.return_value.scalar_one_or_none.return_value = None

    @asynccontextmanager
    async def begin():
        yield connection

    app = create_app()
    app.state.task_repository = TaskRepository(Mock(begin=begin))
    app.dependency_overrides[require_principal] = lambda: Principal(owner_id)
    item = f"/api/tasks/{uuid4()}"
    try:
        async with _client(app) as client:
            responses = [
                await client.get("/api/tasks"),
                await client.post(
                    "/api/tasks", json={"title": "Private"},
                    headers={"Idempotency-Key": str(uuid4())},
                ),
                await client.patch(item, json={"title": "Private"}),
                await client.patch(item, json={}),
                await client.delete(item),
            ]
    finally:
        app.dependency_overrides.clear()
    checks.assertEqual([response.status_code for response in responses],
                       [401] * len(responses))
    checks.assertEqual(connection.execute.await_count, len(responses))
    for call in connection.execute.await_args_list:
        checks.assertIn("FOR SHARE", str(call.args[0]))
        checks.assertEqual(call.args[1], {"owner_id": owner_id})


def _migrate(connection, target):
    config = Config()
    migrations = Path(__file__).resolve().parents[1] / "migrations"
    config.set_main_option("script_location", str(migrations))
    config.attributes["connection"] = connection
    command.upgrade(config, target)


def _current_revision(connection):
    return MigrationContext.configure(connection).get_current_revision()


@pytest_asyncio.fixture
async def postgres_engine(request):
    """Create a fenced schema in a disposable PostgreSQL database."""
    database_url = getenv("TASK_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("Set TASK_TEST_DATABASE_URL to a disposable PostgreSQL DB")
    url = make_url(database_url).set(drivername="postgresql+psycopg")
    schema = f"offboarding_test_{uuid4().hex}"
    admin = create_async_engine(url, hide_parameters=True)
    engine = create_async_engine(
        url, connect_args={"options": f"-csearch_path={schema}"},
        hide_parameters=True,
    )
    try:
        async with admin.begin() as connection:
            await connection.execute(CreateSchema(schema))
        async with engine.begin() as connection:
            await connection.run_sync(
                _migrate, getattr(request, "param", "head"),
            )
        yield engine
    finally:
        await engine.dispose()
        try:
            async with admin.begin() as connection:
                await connection.execute(
                    DropSchema(schema, cascade=True, if_exists=True),
                )
        finally:
            await admin.dispose()


async def _insert_owner(engine, *, enabled=True):
    principal_id, task_id = uuid4(), uuid4()
    async with engine.begin() as connection:
        await connection.execute(text("""
            INSERT INTO auth_principal (id, issuer, subject, enabled)
            VALUES (:id, :issuer, :subject, :enabled)
        """), {
            "id": principal_id, "issuer": ISSUER, "subject": str(principal_id),
            "enabled": enabled,
        })
        await connection.execute(text("""
            INSERT INTO task (id, owner_id, title)
            VALUES (:task_id, :owner, 'Confidential task marker')
        """), {"task_id": task_id, "owner": principal_id})
    return principal_id, task_id


async def _prepare_session(store):
    state, browser, token = (token_urlsafe(32) for _ in range(3))
    attempt = Attempt.for_browser(token_urlsafe(32), token_urlsafe(48), None)
    await store.save_attempt(state, browser, attempt, 60)
    await store.consume_attempt(state, browser)
    return state, browser, token


@pytest.mark.asyncio
@pytest.mark.parametrize("postgres_engine", ["002_tasks"], indirect=True)
async def test_retention_upgrade_preserves_prior_task_data(
    postgres_engine, checks,
):
    """FEAT-001 TASK-006 AC-011: Preserve prior tasks and sessions."""
    engine = postgres_engine
    async with engine.connect() as connection:
        previous = await connection.run_sync(_current_revision)
    checks.assertEqual(previous, "002_tasks")
    owner, task_id = await _insert_owner(engine)
    store = SessionStore(engine)
    state, browser, token = await _prepare_session(store)
    checks.assertEqual(await store.rotate(
        ISSUER, str(owner), state, browser, token, 600,
    ), owner)
    repository = TaskRepository(engine)
    submission = uuid4()
    draft = TaskCreate(title="Existing submission")
    before = await repository.create(owner, submission, draft)

    async with engine.begin() as connection:
        await connection.run_sync(_migrate, "head")
    async with engine.connect() as connection:
        current = await connection.run_sync(_current_revision)
    checks.assertEqual(current, "003_offboarding_retention")

    checks.assertEqual(await store.active_principal(token), owner)
    checks.assertCountEqual(
        [task.id for task in (await repository.list(owner)).tasks],
        [task_id, before.id],
    )
    checks.assertEqual(
        await repository.create(owner, submission, draft), before,
    )
    checks.assertEqual(await purge_eligible_tasks(
        engine,
        retention=timedelta(days=1),
        audit_writer=DatabaseAuditWriter(),
    ), 0)
    async with engine.connect() as connection:
        checks.assertEqual((await connection.execute(text("""
            SELECT enabled, retention_started_at
            FROM auth_principal WHERE id = :owner
        """), {"owner": owner})).one(), (True, None))


def test_revoke_openapi_requires_operator_integration(checks):
    """FEAT-001 TASK-006 AC-011: Publish the opt-in revoke contract only."""
    route = "/ops/accounts/{principal_id}/revoke"
    checks.assertNotIn(route, create_app().openapi()["paths"])
    app = create_app(
        authorize_offboarding=_allow,
        offboarding_audit_writer=DatabaseAuditWriter(),
    )
    operation = app.openapi()["paths"][route]["post"]
    parameter = operation["parameters"][0]
    checks.assertEqual(parameter["name"], "principal_id")
    checks.assertEqual(parameter["schema"]["format"], "uuid")
    checks.assertTrue(
        {"200", "403", "404", "422", "503"} <= operation["responses"].keys(),
    )


@pytest.mark.asyncio
async def test_revocation_and_scoped_purge(postgres_engine, tmp_path, checks):
    """7415ae8993b948b0ba46207b88bb7a41 TASK-003 AC-005.

    Block existing and fresh sessions, retain the clock, and scope purges.
    """
    engine = postgres_engine
    store = SessionStore(engine)
    repository = TaskRepository(engine)
    old, old_task = await _insert_owner(engine)
    recent, _ = await _insert_owner(engine)
    staff, _ = await _insert_owner(engine)
    disabled, _ = await _insert_owner(engine, enabled=False)
    state, browser, token = await _prepare_session(store)
    checks.assertEqual(
        await store.rotate(ISSUER, str(old), state, browser, token, 60), old,
    )
    writer = DatabaseAuditWriter()
    app = create_app(
        tmp_path, authorize_offboarding=_allow,
        offboarding_audit_writer=writer,
    )
    app.state.session_store = store
    app.state.task_repository = repository
    async with _client(app) as client:
        client.cookies.set(SESSION_COOKIE, token)
        checks.assertEqual((await client.get("/api/tasks")).status_code, 200)
        route = f"/ops/accounts/{old}/revoke"
        async with engine.begin() as connection:
            await connection.execute(text("""
                ALTER TABLE offboarding_audit RENAME TO unavailable_audit
            """))
        failed = await client.post(route)
        checks.assertEqual(failed.status_code, 503)
        checks.assertEqual(await store.active_principal(token), old)
        async with engine.begin() as connection:
            await connection.execute(text("""
                ALTER TABLE unavailable_audit RENAME TO offboarding_audit
            """))
        first = await client.post(route)
        checks.assertEqual(first.status_code, 200)
        checks.assertEqual((await client.post(route)).json(), first.json())
        checks.assertEqual((await client.get("/api/tasks")).status_code, 401)
        try:
            app.dependency_overrides[require_principal] = (
                lambda: Principal(old)
            )
            item = f"/api/tasks/{old_task}"
            checks.assertEqual((await client.get("/api/tasks")).status_code,
                               401)
            denied = await client.patch(item, json={"title": "Not applied"})
            checks.assertEqual(denied.status_code, 401)
            checks.assertEqual((await client.delete(item)).status_code, 401)
        finally:
            app.dependency_overrides.clear()
        checks.assertEqual((await client.post(
            f"/ops/accounts/{recent}/revoke",
        )).status_code, 200)
    fresh_state, fresh_browser, fresh_token = await _prepare_session(store)
    checks.assertIsNone(await store.rotate(
        ISSUER, str(old), fresh_state, fresh_browser, fresh_token, 60,
    ))
    async with engine.begin() as connection:
        revoked = await connection.execute(text("""
            SELECT revoked_at FROM auth_session WHERE principal_id = :id
        """), {"id": old})
        checks.assertIsNotNone(revoked.scalar_one())
        await connection.execute(text("""
            UPDATE auth_principal
            SET retention_started_at = CURRENT_TIMESTAMP - INTERVAL '2 days'
            WHERE id = :id
        """), {"id": old})
    with pytest.raises(OwnerDisabled):
        await repository.create(old, uuid4(), TaskCreate(title="Private"))
    interval = timedelta(days=1)
    for expected_count in (1, 0):
        checks.assertEqual(await purge_eligible_tasks(
            engine, retention=interval, audit_writer=writer,
        ), expected_count)
    async with engine.connect() as connection:
        result = await connection.execute(text("SELECT owner_id FROM task"))
        checks.assertEqual(set(result.scalars()), {recent, staff, disabled})
        result = await connection.execute(text("""
            SELECT tasks_removed FROM offboarding_audit
            WHERE event = 'task_retention_purge' AND outcome = 'committed'
        """))
        checks.assertCountEqual(result.scalars(), [1, 0])


@pytest.mark.asyncio
async def test_fenced_restore_checks(postgres_engine, caplog, checks):
    """7415ae8993b948b0ba46207b88bb7a41 TASK-003 AC-006.

    Reject a mismatched owner; remove resurrected rows, attempts and access.
    """
    engine = postgres_engine
    store = SessionStore(engine)
    repository = TaskRepository(engine)
    revoked_owner, removed_task = await _insert_owner(engine)
    staff_owner, staff_task = await _insert_owner(engine)
    state, browser, token = await _prepare_session(store)
    checks.assertEqual(await store.rotate(
        ISSUER, str(revoked_owner), state, browser, token, 60,
    ), revoked_owner)
    pending, pending_browser, pending_token = await _prepare_session(store)
    started = datetime.now(UTC)
    revocations = {revoked_owner: started}
    writer = DatabaseAuditWriter()
    with pytest.raises(
        OffboardingError, match="Deletion record does not match",
    ):
        await reconcile_isolated_restore(
            engine, revocations=revocations, audit_writer=writer,
            deletions=[(staff_owner, removed_task)],
        )
    checks.assertEqual(await store.active_principal(token), revoked_owner)
    for _retry in range(2):
        await reconcile_isolated_restore(
            engine, revocations=revocations, audit_writer=writer,
            deletions=[(revoked_owner, removed_task)],
        )
    checks.assertIsNone(await store.active_principal(token))
    checks.assertIsNone(await store.rotate(
        ISSUER, str(staff_owner), pending, pending_browser, pending_token, 60,
    ))
    fresh_state, fresh_browser, fresh_token = await _prepare_session(store)
    checks.assertIsNone(await store.rotate(
        ISSUER, str(revoked_owner), fresh_state, fresh_browser,
        fresh_token, 60,
    ))
    async with engine.connect() as connection:
        result = await connection.execute(text("""
            SELECT id FROM task WHERE owner_id = :owner
        """), {"owner": revoked_owner})
        checks.assertIsNone(result.scalar_one_or_none())
        result = await connection.execute(text("""
            SELECT event, outcome, request_id, tasks_removed
            FROM offboarding_audit
        """))
        events = result.all()
    checks.assertCountEqual(events, [
        ("restore_reconciliation", "failed", None, None),
        ("restore_reconciliation", "committed", None, None),
        ("restore_reconciliation", "committed", None, None),
    ])
    checks.assertEqual(
        [task.id for task in (await repository.list(staff_owner)).tasks],
        [staff_task],
    )
    for value in (token, ISSUER, str(revoked_owner), str(removed_task),
                  "Confidential task marker"):
        checks.assertNotIn(value, caplog.text)
