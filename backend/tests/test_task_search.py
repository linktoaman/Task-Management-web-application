"""Verify the owner-scoped task search API and its PostgreSQL predicates."""

import json
import logging
from secrets import token_urlsafe
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine
from task_support import TASKS, submission_headers, task_client

from app.auth.principals import get_store
from app.auth.sessions import SessionStore
from app.main import create_app
from app.tasks.repository import TaskRepository
from app.tasks.routes import get_task_repository
from app.tasks.schemas import TaskList


@pytest.fixture
def search_app():
    """Use the real route with an enabled session and a mock repository."""
    app = create_app()
    token = token_urlsafe(32)
    owner = uuid4()
    store = AsyncMock(spec=SessionStore)
    store.active_principal.return_value = owner
    app.dependency_overrides[get_store] = lambda: store
    repository = AsyncMock(spec=TaskRepository)
    app.dependency_overrides[get_task_repository] = lambda: repository
    yield app, repository, token, owner
    app.dependency_overrides.clear()


@pytest.mark.asyncio
@pytest.mark.parametrize(("params", "query", "status", "priority"), [
    ({}, "", "All", None),
    ({"query": " \t ", "status": "Active"}, "", "Active", None),
    (
        {"query": "  MiXeD%_\\  ", "status": "Completed", "priority": "High"},
        "MiXeD%_\\", "Completed", "High",
    ),
    ({"query": "MiXeD", "priority": "Low"}, "MiXeD", "All", "Low"),
])
async def test_search_filters_reach_repository(
    search_app, params, query, status, priority, checks,
):
    """Trim only search whitespace and forward literal text and filters.

    e70813cfccdf4a9db6960cd7995b5973 TASK-001 AC-001.
    """
    app, repository, token, owner = search_app
    repository.list.return_value = TaskList(
        tasks=[], has_tasks=False, total_count=0, matching_count=0,
    )
    async with task_client(app, token) as client:
        response = await client.get(TASKS, params=params)
    checks.assertEqual(response.status_code, 200)
    repository.list.assert_awaited_once_with(
        owner, query=query, status=status, priority=priority,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(("params", "fields"), [
    ({"status": "private-marker", "priority": ""}, ["priority", "status"]),
    ({"query": "private-marker\0"}, ["query"]),
    ({"priority": "All"}, ["priority"]),
    ([("status", "private-marker"), ("status", "Active")], ["status"]),
    ([("priority", "private-marker"), ("priority", "High")], ["priority"]),
    ([("status", "All"), ("status", "All")], ["status"]),
])
async def test_search_filter_errors(
    search_app, params, fields, caplog, checks,
):
    """Reject invalid filters without returning or logging their values.

    e70813cfccdf4a9db6960cd7995b5973 TASK-001 AC-001.
    FEAT-002 TASK-003 AC-006: Verify sanitized validation and telemetry.
    """
    app, repository, token, _owner = search_app
    with caplog.at_level(logging.INFO, logger="app.requests"):
        async with task_client(app, token) as client:
            response = await client.get(TASKS, params=params)
    checks.assertEqual(response.status_code, 422)
    checks.assertEqual(response.json(), {
        "detail": "Invalid request", "fields": fields,
    })
    checks.assertNotIn("private-marker", response.text)
    checks.assertEqual(response.headers["cache-control"], "no-store")
    messages = [
        record.getMessage() for record in caplog.records
        if record.name == "app.requests"
    ]
    checks.assertEqual(len(messages), 1)
    checks.assertIn('"route": "/api/tasks"', messages[0])
    checks.assertNotIn("private-marker", messages[0])
    repository.list.assert_not_awaited()


@pytest.mark.asyncio
async def test_search_database_error_is_redacted(search_app, caplog, checks):
    """Do not disclose search parameters or database diagnostics on error.

    e70813cfccdf4a9db6960cd7995b5973 TASK-001 AC-001.
    FEAT-002 TASK-003 AC-006: Verify sanitized dependency failures.
    """
    app, repository, token, _owner = search_app
    repository.list.side_effect = SQLAlchemyError("private-database-marker")
    with caplog.at_level(logging.INFO, logger="app.requests"):
        async with task_client(app, token) as client:
            response = await client.get(
                TASKS, params={"query": "private-text"},
            )
    checks.assertEqual(response.status_code, 503)
    checks.assertEqual(response.json(), {"detail": "Unavailable"})
    checks.assertEqual(response.headers["cache-control"], "no-store")
    for record in caplog.records:
        if record.name == "app.requests":
            checks.assertNotIn("private-", record.getMessage())


@pytest.mark.asyncio
async def test_search_success_and_denial_log_only_route(
    search_app, caplog, checks,
):
    """FEAT-002 TASK-003 AC-006: Redact successful and denied reads."""
    app, repository, token, owner = search_app
    repository.list.return_value = TaskList(
        tasks=[], has_tasks=False, total_count=0, matching_count=0,
    )
    marker = "synthetic-private %_"
    params = {"query": marker, "priority": "High"}
    with caplog.at_level(logging.INFO, logger="app.requests"):
        async with task_client(app, token) as client:
            success = await client.get(TASKS, params=params)
        async with task_client(app) as client:
            denied = await client.get(TASKS, params=params)

    repository.list.assert_awaited_once_with(
        owner, query=marker, status="All", priority="High",
    )
    events = [
        json.loads(record.getMessage()) for record in caplog.records
        if record.name == "app.requests"
    ]
    checks.assertEqual(len(events), 2)
    for response, status, event in zip(
        (success, denied), (200, 401), events, strict=True,
    ):
        checks.assertEqual(response.status_code, status)
        checks.assertEqual(response.headers["cache-control"], "no-store")
        checks.assertEqual(response.headers["referrer-policy"], "no-referrer")
        checks.assertNotIn("synthetic-private", response.text)
        checks.assertEqual(set(event), {
            "event", "request_id", "route", "status", "duration_ms", "error",
        })
        checks.assertEqual(event["route"], TASKS)
        checks.assertEqual(event["status"], status)
        checks.assertEqual(
            event["request_id"], response.headers["x-request-id"],
        )
        checks.assertNotIn("synthetic-private", json.dumps(event))


@pytest.mark.asyncio
async def test_search_openapi_matches_request_and_list(search_app, checks):
    """FEAT-002 TASK-003 AC-006: Pin UI fields to the candidate schema."""
    app, repository, token, _owner = search_app
    repository.list.return_value = TaskList(
        tasks=[], has_tasks=True, total_count=3, matching_count=0,
    )
    spec = app.openapi()
    operation = spec["paths"][TASKS]["get"]
    params = {
        entry["name"]: entry for entry in operation["parameters"]
        if entry["in"] == "query"
    }
    checks.assertEqual(set(params), {"query", "status", "priority"})
    for parameter in params.values():
        checks.assertFalse(parameter["required"])
    checks.assertEqual(params["query"]["schema"]["type"], "string")
    checks.assertEqual(params["query"]["schema"]["default"], "")
    status_schema = params["status"]["schema"]
    checks.assertEqual(status_schema["default"], "All")
    checks.assertCountEqual(
        status_schema["enum"], ["All", "Active", "Completed"],
    )
    priority_variants = params["priority"]["schema"]["anyOf"]
    priorities = next(
        item["enum"] for item in priority_variants if "enum" in item
    )
    checks.assertCountEqual(priorities, ["Low", "Medium", "High"])

    content = operation["responses"]["200"]["content"]["application/json"]
    schemas = spec["components"]["schemas"]
    result_schema = schemas[content["schema"]["$ref"].rsplit("/", 1)[-1]]
    async with task_client(app, token) as client:
        response = await client.get(TASKS, params={
            "query": "Review %_", "status": "Completed", "priority": "High",
        })
    checks.assertEqual(response.status_code, 200)
    checks.assertEqual(set(response.json()), set(result_schema["required"]))
    checks.assertEqual(response.json(), {
        "tasks": [], "has_tasks": True, "total_count": 3, "matching_count": 0,
    })


@pytest.mark.asyncio
@pytest.mark.parametrize("total", [0, 4])
async def test_no_match_metadata_uses_owned_total(total, checks):
    """Distinguish no owned tasks from an owned list with no matches.

    e70813cfccdf4a9db6960cd7995b5973 TASK-001 AC-002.
    """
    owner = uuid4()
    engine = MagicMock(spec=AsyncEngine)
    connection = AsyncMock(spec=AsyncConnection)
    engine.begin.return_value.__aenter__.return_value = connection
    principal_result = MagicMock()
    principal_result.scalar_one_or_none.return_value = owner
    list_result = MagicMock()
    list_result.mappings.return_value.all.return_value = [
        {"total_count": total, "id": None},
    ]
    connection.execute.side_effect = [principal_result, list_result]

    result = await TaskRepository(engine).list(owner, query="unmatched")

    checks.assertEqual(result.model_dump(), {
        "tasks": [], "has_tasks": total > 0,
        "total_count": total, "matching_count": 0,
    })
    checks.assertEqual(connection.execute.await_count, 2)
    principal_call, list_call = connection.execute.await_args_list
    checks.assertEqual(principal_call.args[1], {"owner_id": owner})
    checks.assertEqual(list_call.args[1], {
        "owner_id": owner, "query": "unmatched", "status": "All",
        "priority": None,
    })


@pytest.mark.asyncio
async def test_postgres_search_matches_and_counts(postgres_tasks, checks):
    """Check literal title-only SQL, combined filters and owner isolation.

    e70813cfccdf4a9db6960cd7995b5973 TASK-001 AC-001, AC-002.
    FEAT-002 TASK-003 AC-006: Verify independent and combined predicates.
    """
    app, _, (owner_token, other_token) = postgres_tasks
    async with (
        task_client(app, owner_token) as owner,
        task_client(app, other_token) as other,
    ):
        owned = []
        for title, description, priority in (
            ("Review %_\\ draft", None, "High"),
            ("Second review", None, "Low"),
            ("Plan", "Review %_\\ draft", "High"),
            ("Review %_\\ old", None, "High"),
            ("Budget 100%", None, "Medium"),
            ("Release_notes", None, "Low"),
        ):
            payload = {
                "title": title, "description": description,
                "priority": priority,
            }
            created = await owner.post(
                TASKS, headers=submission_headers(), json=payload,
            )
            checks.assertEqual(created.status_code, 201)
            owned.append(created.json())
        completed = await owner.patch(
            f"{TASKS}/{owned[3]['id']}", json={"status": "Completed"},
        )
        checks.assertEqual(completed.status_code, 200)
        owned[3] = completed.json()

        empty = await other.get(TASKS, params={"query": "review"})
        checks.assertEqual(empty.status_code, 200)
        checks.assertEqual(empty.json(), {
            "tasks": [], "has_tasks": False,
            "total_count": 0, "matching_count": 0,
        })
        created = await other.post(TASKS, headers=submission_headers(), json={
            "title": "Review %_\\ external", "priority": "High",
        })
        checks.assertEqual(created.status_code, 201)

        all_owned = list(range(len(owned)))
        for params, matches in (
            ({}, all_owned),
            ({"query": ""}, all_owned),
            ({"query": " \t "}, all_owned),
            ({"query": "  rEvIeW  "}, [0, 1, 3]),
            ({"query": "%"}, [0, 3, 4]),
            ({"query": "_"}, [0, 3, 5]),
            ({"query": "\\"}, [0, 3]),
            ({"status": "Active"}, [0, 1, 2, 4, 5]),
            ({"priority": "High"}, [0, 2, 3]),
            ({"query": "review", "status": "All", "priority": "High"}, [0, 3]),
            ({"query": "%_\\", "status": "Active", "priority": "High"}, [0]),
            ({"query": "review", "status": "Completed"}, [3]),
            ({"query": "external"}, []),
            ({"query": "no such task"}, []),
        ):
            response = await owner.get(TASKS, params=params)
            checks.assertEqual(response.status_code, 200)
            expected = sorted(
                (owned[index] for index in matches),
                key=lambda task: task["id"],
            )
            checks.assertEqual(response.json(), {
                "tasks": expected, "has_tasks": True,
                "total_count": len(owned), "matching_count": len(expected),
            }, params)

        response = await other.get(TASKS, params={"query": "review"})
        checks.assertEqual(response.status_code, 200)
        checks.assertEqual(response.json(), {
            "tasks": [created.json()], "has_tasks": True,
            "total_count": 1, "matching_count": 1,
        })
