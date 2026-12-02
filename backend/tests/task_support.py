"""Share HTTP helpers across task API tests."""

from uuid import uuid4

from httpx import ASGITransport, AsyncClient

from app.auth.sessions import SESSION_COOKIE

ORIGIN = "https://tasks.example.test"
TASKS = "/api/tasks"
WRITE_HEADERS = {"Origin": ORIGIN, "X-CSRF-Protection": "1"}


def task_client(app, token=None):
    """Build a same-origin client with an optional task session."""
    return AsyncClient(
        transport=ASGITransport(app=app), base_url=ORIGIN,
        cookies={SESSION_COOKIE: token} if token else None,
        headers=WRITE_HEADERS,
    )


def submission_headers(key=None):
    """Provide an idempotency key for task creation."""
    return {"Idempotency-Key": str(key or uuid4())}
