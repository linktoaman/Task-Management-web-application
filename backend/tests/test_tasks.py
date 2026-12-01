"""Verify the task contract with unit and PostgreSQL integration tests."""

import asyncio
from hashlib import sha256
from importlib import import_module
from os import getenv
from secrets import token_urlsafe
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
import pytest_asyncio
from alembic.migration import MigrationContext
from alembic.operations import Operations
from httpx import ASGITransport, AsyncClient
from sqlalchemy import make_url, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.schema import CreateSchema, DropSchema

from app.auth.principals import get_store
from app.auth.sessions import SESSION_COOKIE, SessionStore
from app.main import create_app
from app.tasks.repository import TaskRepository
from app.tasks.schemas import TaskResponse

ORIGIN = "https://tasks.example.test"
TASKS = "/api/tasks"
WRITE_HEADERS = {"Origin": ORIGIN, "X-CSRF-Protection": "1"}


def _client(app, token=None):
    return AsyncClient(
        transport=ASGITransport(app=app), base_url=ORIGIN,
        cookies={SESSION_COOKIE: token} if token else None,
        headers=WRITE_HEADERS,
    )


def _key(key=None):
    return {"Idempotency-Key": str(key or uuid4())}


def _apply_migrations(connection):
    with Operations.context(MigrationContext.configure(connection)):
        for revision in ("001_company_identity", "002_owner_tasks"):
            import_module(f"migrations.versions.{revision}").upgrade()


class _UnitSessionStore:
    def __init__(self, token):
        self.token = token
        self.owner = uuid4()

    async def active_principal(self, token):
        return self.owner if token == self.token else None


@pytest.mark.asyncio
@pytest.mark.parametrize(("payload", "fields"), [
    ({"title": " \t "}, ["title"]),
    ({"title": "Private task", "priority": "private value"}, ["priority"]),
    ({"title": "Private task", "status": "Completed"}, ["status"]),
    ({"title": "Private task", "private owner data": "secret"}, ["body"]),
    ({"title": "Private task", "due_date": "2025-02-29"}, ["due_date"]),
    ({"title": "Private task", "due_date": "2024-02-29T00:00Z"}, ["due_date"]),
    ({"title": "Private task", "due_date": 1709164800}, ["due_date"]),
])
async def test_create_validation(payload, fields, checks):
    """Reject invalid fields and omit submitted values from errors.

    7415ae8993b948b0ba46207b88bb7a41 TASK-002 AC-003, AC-004.
    """
    app = create_app()
    app.state.auth_origin = ORIGIN
    token = token_urlsafe(32)
    store = _UnitSessionStore(token)
    app.dependency_overrides[get_store] = lambda: store
    try:
        async with _client(app, token) as client:
            response = await client.post(TASKS, json=payload, headers=_key())
        checks.assertEqual(response.status_code, 422)
        checks.assertEqual(response.json(), {
            "detail": "Invalid request", "fields": fields,
        })
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["POST", "PATCH"])
async def test_body_decoding_uses_session_dependency(method, checks):
    """Use the same auth override for valid and malformed task bodies.

    7415ae8993b948b0ba46207b88bb7a41 TASK-002 AC-004.
    """
    app = create_app()
    app.state.auth_origin = ORIGIN
    token = token_urlsafe(32)
    store = _UnitSessionStore(token)
    task = TaskResponse(
        id=uuid4(), title="Review", description=None, due_date=None,
        priority="Medium", status="Active",
    )
    key = uuid4()
    item = TASKS if method == "POST" else f"{TASKS}/{task.id}"
    repository = AsyncMock(spec=TaskRepository)
    mutation = repository.create if method == "POST" else repository.patch
    mutation.return_value = task
    app.state.task_repository = repository
    app.dependency_overrides[get_store] = lambda: store
    headers = {**_key(key), "Content-Type": "application/json"}
    try:
        async with _client(app, token) as client:
            malformed = await client.request(
                method, item, headers=headers, content=b'{"private":',
            )
            checks.assertEqual(malformed.status_code, 422)
            checks.assertEqual(malformed.json(), {
                "detail": "Invalid request", "fields": ["body"],
            })
            checks.assertEqual(malformed.headers["cache-control"], "no-store")
            mutation.assert_not_awaited()
            valid = await client.request(
                method, item, headers=headers, json={"title": "  Review  "},
            )
            checks.assertEqual(
                valid.status_code, 201 if method == "POST" else 200,
            )
            checks.assertEqual(valid.json(), task.model_dump(mode="json"))
            mutation.assert_awaited_once()
            checks.assertEqual(mutation.await_args.args[:2], (
                store.owner, key if method == "POST" else task.id,
            ))
        async with _client(app) as client:
            signed_out = await client.request(
                method, item, headers=headers, content=b"{",
            )
        checks.assertEqual(signed_out.status_code, 401)
        mutation.assert_awaited_once()
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_signed_out_tasks_require_authentication(checks):
    """Reject signed-out reads and writes before inspecting invalid input.

    7415ae8993b948b0ba46207b88bb7a41 TASK-002 AC-004.
    """
    item = f"{TASKS}/{uuid4()}"
    async with _client(create_app()) as client:
        responses = [
            await client.get(TASKS),
            await client.post(TASKS, json={}),
            await client.post(
                TASKS, content=b"{",
                headers={"Content-Type": "application/json"},
            ),
            await client.patch(item, json={"status": "Completed"}),
            await client.delete(item),
        ]
    for response in responses:
        checks.assertEqual(response.status_code, 401)
        checks.assertEqual(response.headers["cache-control"], "no-store")


@pytest.mark.asyncio
async def test_task_list_distinguishes_empty_and_unavailable(checks):
    """FEAT-001 TASK-004 AC-007: Preserve the owner's empty/error contract."""
    token = token_urlsafe(32)
    store = _UnitSessionStore(token)
    repository = AsyncMock(spec=TaskRepository)
    task = TaskResponse(
        id=uuid4(), title="Private task", description=None, due_date=None,
        priority="Medium", status="Active",
    )
    repository.list.side_effect = [
        [task], [], SQLAlchemyError("private marker"),
    ]
    app = create_app()
    app.state.task_repository = repository
    app.dependency_overrides[get_store] = lambda: store
    try:
        async with _client(app, token) as client:
            ready = await client.get(TASKS)
            empty = await client.get(TASKS)
            unavailable = await client.get(TASKS)
            session = await client.get("/auth/session")
        checks.assertEqual(ready.status_code, 200)
        checks.assertEqual(ready.json(), {
            "tasks": [task.model_dump(mode="json")], "has_tasks": True,
        })
        checks.assertEqual(empty.status_code, 200)
        checks.assertEqual(empty.json(), {"tasks": [], "has_tasks": False})
        checks.assertEqual(unavailable.status_code, 503)
        checks.assertEqual(unavailable.json(), {"detail": "Unavailable"})
        checks.assertEqual(session.status_code, 200)
        checks.assertEqual(session.json(), {"account_id": str(store.owner)})
        checks.assertEqual(repository.list.await_count, 3)
        for arguments in repository.list.await_args_list:
            checks.assertEqual(arguments.args, (store.owner,))
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_same_build_task_openapi(monkeypatch, checks):
    """FEAT-001 TASK-006 AC-011: Verify typed same-build API contracts."""
    monkeypatch.setenv("TASK_DOCS_ENABLED", "true")
    async with _client(create_app()) as client:
        response = await client.get("/openapi.json")

    checks.assertEqual(response.status_code, 200)
    spec = response.json()
    paths = spec["paths"]
    for route, method in (
        ("/auth/sign-in", "get"), ("/auth/callback", "get"),
        ("/auth/session", "get"), ("/auth/sign-out", "post"),
    ):
        checks.assertIn(method, paths[route])
    collection = paths[TASKS]
    item = paths[f"{TASKS}/{{task_id}}"]
    schemas = spec["components"]["schemas"]
    response_schemas = {}
    for operation, status, name in (
        (collection["get"], "200", "TaskList"),
        (collection["post"], "201", "TaskResponse"),
        (item["patch"], "200", "TaskResponse"),
        (collection["post"], "422", "TaskValidationError"),
        (item["patch"], "422", "TaskValidationError"),
    ):
        content = operation["responses"][status]["content"]
        reference = content["application/json"]["schema"]["$ref"]
        checks.assertEqual(reference, f"#/components/schemas/{name}")
        response_schemas[name] = schemas[reference.rsplit("/", 1)[-1]]

    for name, fields in (
        ("TaskResponse", {
            "id": {"type": "string", "format": "uuid"},
            "title": {"type": "string"},
            "description": {"anyOf": [
                {"type": "string"}, {"type": "null"},
            ]},
            "due_date": {"anyOf": [
                {"type": "string", "format": "date"}, {"type": "null"},
            ]},
            "priority": {
                "type": "string", "enum": ["Low", "Medium", "High"],
            },
            "status": {"type": "string", "enum": ["Active", "Completed"]},
        }),
        ("TaskList", {
            "tasks": {
                "type": "array",
                "items": {"$ref": "#/components/schemas/TaskResponse"},
            },
            "has_tasks": {"type": "boolean"},
        }),
        ("TaskValidationError", {
            "detail": {"type": "string"},
            "fields": {"type": "array", "items": {"type": "string"}},
        }),
    ):
        schema = response_schemas[name]
        checks.assertEqual(schema["type"], "object")
        checks.assertCountEqual(schema["required"], fields)
        checks.assertEqual(set(schema["properties"]), set(fields))
        for field, expected in fields.items():
            properties = schema["properties"][field]
            contract = {
                key: value for key, value in properties.items()
                if key not in {"title", "description"}
            }
            checks.assertEqual(contract, expected, f"{name}.{field}")

    create, patch = collection["post"], item["patch"]
    for operation, parameter, location in (
        (create, "Idempotency-Key", "header"),
        (patch, "task_id", "path"),
        (item["delete"], "task_id", "path"),
    ):
        field = next(value for value in operation["parameters"]
                     if value["name"] == parameter)
        checks.assertEqual(field["in"], location)
        checks.assertTrue(field["required"])
        checks.assertEqual(field["schema"]["format"], "uuid")
    for operation, required_fields in ((create, ["title"]), (patch, [])):
        body = operation["requestBody"]
        checks.assertTrue(body["required"])
        schema = body["content"]["application/json"]["schema"]
        checks.assertFalse(schema["additionalProperties"])
        checks.assertEqual(schema.get("required", []), required_fields)
        checks.assertNotIn("owner_id", schema["properties"])
    checks.assertNotIn("content", item["delete"]["responses"]["204"])


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["POST", "PATCH", "DELETE"])
async def test_task_writes_require_csrf_before_repository(method, checks):
    """FEAT-001 TASK-006 AC-011: Reject writes without same-origin CSRF."""
    token = token_urlsafe(32)
    store = _UnitSessionStore(token)
    repository = AsyncMock(spec=TaskRepository)
    app = create_app()
    app.state.auth_origin = ORIGIN
    app.state.task_repository = repository
    app.dependency_overrides[get_store] = lambda: store
    path = TASKS if method == "POST" else f"{TASKS}/{uuid4()}"
    payload = {} if method == "DELETE" else {"json": {"title": "Review"}}
    try:
        async with _client(app, token) as client:
            client.headers.clear()
            for headers in (
                {"Origin": ORIGIN},
                {"X-CSRF-Protection": "1"},
                {**WRITE_HEADERS, "Origin": "https://other.example.test"},
            ):
                denied = await client.request(
                    method, path, headers={**headers, **_key()}, **payload,
                )
                checks.assertEqual(denied.status_code, 403)
                checks.assertEqual(denied.headers["cache-control"], "no-store")
        checks.assertEqual(repository.mock_calls, [])
    finally:
        app.dependency_overrides.clear()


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
            await connection.run_sync(_apply_migrations)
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


@pytest.mark.asyncio
async def test_postgres_task_lifecycle(postgres_tasks, checks):
    """Verify defaults, date-only writes, optional clears and deletion.

    7415ae8993b948b0ba46207b88bb7a41 TASK-002 AC-003.
    """
    app, engine, (owner_token, _) = postgres_tasks
    headers = _key()
    payload = {"title": "  Review  "}
    async with _client(app, owner_token) as owner:
        invalid = await owner.post(
            TASKS, json={**payload, "due_date": "2023-02-29"}, headers=_key(),
        )
        checks.assertEqual(invalid.status_code, 422)
        checks.assertEqual((await owner.get(TASKS)).json(), {
            "tasks": [], "has_tasks": False,
        })
        created = await owner.post(TASKS, json=payload, headers=headers)
        checks.assertEqual(created.status_code, 201)
        task = created.json()
        checks.assertEqual(task, {
            "id": task["id"], "title": "Review", "description": None,
            "due_date": None, "priority": "Medium", "status": "Active",
        })
        item = f"{TASKS}/{task['id']}"
        dated = await owner.patch(item, json={
            "description": "Notes", "due_date": "2024-02-29",
            "priority": "High",
        })
        checks.assertEqual(dated.status_code, 200)
        checks.assertEqual(dated.json(), {
            **task, "description": "Notes", "due_date": "2024-02-29",
            "priority": "High",
        })
        completed = await owner.patch(item, json={"status": "Completed"})
        checks.assertEqual(completed.json(), {
            **dated.json(), "status": "Completed",
        })
        reopened = await owner.patch(item, json={
            "description": None, "due_date": None, "status": "Active",
        })
        checks.assertEqual(reopened.status_code, 200)
        checks.assertEqual(reopened.json(), {**task, "priority": "High"})
    async with _client(app, owner_token) as owner:
        checks.assertEqual((await owner.get(TASKS)).json(), {
            "tasks": [reopened.json()], "has_tasks": True,
        })
        deleted = await owner.delete(item)
        checks.assertEqual(deleted.status_code, 204)
        checks.assertEqual(deleted.content, b"")
        checks.assertEqual((await owner.get(TASKS)).json(), {
            "tasks": [], "has_tasks": False,
        })
        checks.assertEqual((await owner.delete(item)).status_code, 404)
        retry = await owner.post(TASKS, json=payload, headers=headers)
        checks.assertEqual(retry.status_code, 409)
    async with engine.connect() as connection:
        checks.assertEqual(await connection.scalar(text("""
            SELECT count(*) FROM task WHERE id = :id
        """), {"id": task["id"]}), 0)


@pytest.mark.asyncio
async def test_postgres_owner_and_retry_isolation(postgres_tasks, checks):
    """Isolate owners, reject changed retries and set status idempotently.

    7415ae8993b948b0ba46207b88bb7a41 TASK-002 AC-004.
    """
    app, _, (owner_token, other_token) = postgres_tasks
    headers = _key()
    payload = {"title": "Owner task", "description": "Private notes"}
    async with (
        _client(app, owner_token) as owner,
        _client(app, other_token) as other,
    ):
        first, retry = await asyncio.gather(
            owner.post(TASKS, json=payload, headers=headers),
            owner.post(TASKS, json=payload, headers=headers),
        )
        checks.assertEqual(first.status_code, 201)
        checks.assertEqual(retry.status_code, 201)
        task = first.json()
        checks.assertEqual(retry.json(), task)
        collision = await owner.post(
            TASKS, json={**payload, "title": "Changed task"}, headers=headers,
        )
        checks.assertEqual(collision.status_code, 409)
        checks.assertEqual(collision.json(), {
            "detail": "Submission key already used",
        })
        checks.assertEqual((await other.get(TASKS)).json(), {
            "tasks": [], "has_tasks": False,
        })
        theirs = await other.post(
            TASKS, json={"title": "Other task"}, headers=headers,
        )
        checks.assertEqual(theirs.status_code, 201)
        checks.assertNotEqual(theirs.json()["id"], task["id"])
        item = f"{TASKS}/{task['id']}"
        missing = f"{TASKS}/{uuid4()}"
        for method, kwargs in (
            ("PATCH", {"json": {"title": "Overwrite"}}), ("DELETE", {}),
        ):
            denied = await other.request(method, item, **kwargs)
            absent = await other.request(method, missing, **kwargs)
            checks.assertEqual(denied.status_code, 404)
            checks.assertEqual(denied.status_code, absent.status_code)
            checks.assertEqual(denied.json(), absent.json())
        checks.assertEqual((await owner.get(TASKS)).json(), {
            "tasks": [task], "has_tasks": True,
        })
        for _attempt in range(2):
            updated = await owner.patch(item, json={"status": "Completed"})
            checks.assertEqual(updated.status_code, 200)
            checks.assertEqual(updated.json(), {**task, "status": "Completed"})
        checks.assertEqual((await other.get(TASKS)).json(), {
            "tasks": [theirs.json()], "has_tasks": True,
        })


@pytest.mark.asyncio
@pytest.mark.parametrize(("overrides", "sqlstate"), [
    ({"title": " \t "}, "23514"),
    ({"priority": "Urgent"}, "23514"),
    ({"status": "Archived"}, "23514"),
    ({"owner": None}, "23502"),
    ({"owner": "missing"}, "23503"),
])
async def test_postgres_rejects_invalid_task_rows(
    postgres_tasks, overrides, sqlstate, checks,
):
    """FEAT-001 TASK-006 AC-011: Enforce checks outside the API layer."""
    _, engine, _ = postgres_tasks
    async with engine.connect() as connection:
        owner = await connection.scalar(text(
            "SELECT id FROM auth_principal WHERE enabled LIMIT 1",
        ))
    values = {
        "owner": owner, "title": "Review", "priority": "Medium",
        "status": "Active", **overrides,
    }
    if values["owner"] == "missing":
        values["owner"] = uuid4()
    with pytest.raises(IntegrityError) as error:
        async with engine.begin() as connection:
            await connection.execute(text("""
                INSERT INTO task (owner_id, title, priority, status)
                VALUES (:owner, :title, :priority, :status)
            """), values)
    checks.assertEqual(error.value.orig.sqlstate, sqlstate)
    async with engine.connect() as connection:
        checks.assertEqual(await connection.scalar(text(
            "SELECT count(*) FROM task",
        )), 0)
