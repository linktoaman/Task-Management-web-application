"""Verify the single-origin application and request telemetry contract."""

import json
import logging
from uuid import UUID

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app


@pytest.mark.asyncio
async def test_browser_build_and_health_share_one_origin(tmp_path, checks):
    """FEAT-000 TASK-001 AC-001: Serve build and health without secrets."""
    shell = '<div id="root"></div><script src="/assets/app.js"></script>'
    (tmp_path / "index.html").write_text(shell, encoding="utf-8")
    assets = tmp_path / "assets"
    assets.mkdir()
    (assets / "app.js").write_text("export {};", encoding="utf-8")
    app = create_app(tmp_path)

    @app.get("/api/fixture")
    async def fixture_route():
        return {"fixture": True}

    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://same-origin",
    ) as client:
        root = await client.get("/")
        checks.assertEqual(root.status_code, 200)
        checks.assertEqual(root.text, shell)
        script = await client.get("/assets/app.js")
        checks.assertEqual(script.status_code, 200)
        checks.assertEqual(script.text, "export {};")
        html = {"Accept": "text/html"}
        fallback = await client.get("/browser-route", headers=html)
        checks.assertEqual(fallback.text, shell)
        api_route = await client.get("/api/fixture", headers=html)
        checks.assertEqual(api_route.status_code, 200)
        checks.assertEqual(api_route.json(), {"fixture": True})
        health = await client.get("/health", headers=html)
        checks.assertEqual(health.status_code, 200)
        checks.assertEqual(health.json(), {"status": "ok"})
        checks.assertEqual(health.headers["Cache-Control"], "no-store")
        for path in ("/api/missing", "/health/missing", "/assets/missing"):
            missing = await client.get(path, headers=html)
            checks.assertEqual(missing.status_code, 404)
            checks.assertNotEqual(missing.text, shell)


@pytest.mark.asyncio
async def test_health_and_errors_log_only_safe_metadata(
    tmp_path, caplog, checks,
):
    """FEAT-000 TASK-001 AC-002: Correlate health and redact requests."""
    app = create_app(tmp_path)

    @app.post("/api/fixture/{item}")
    async def fixture_error(item: str):
        raise ValueError(f"fixture error includes {item}")

    with caplog.at_level(logging.INFO, logger="app.requests"):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://same-origin",
        ) as client:
            health = await client.get(
                "/health?query=query-marker",
                headers={"X-Request-ID": "spoof-marker"},
            )
            failure = await client.post(
                "/api/fixture/path-marker",
                headers={
                    "Cookie": "session=cookie-marker",
                    "Authorization": "Bearer credential-marker",
                },
                json={"body": "payload-marker"},
            )

    checks.assertEqual(health.json(), {"status": "ok"})
    checks.assertEqual(failure.status_code, 500)
    checks.assertEqual(failure.json(), {"detail": "Internal Server Error"})
    records = [
        json.loads(record.message) for record in caplog.records
        if record.name == "app.requests"
    ]
    checks.assertEqual(len(records), 2)
    for record, response, route in zip(
        records, (health, failure), ("/health", "/api/fixture/{item}"),
        strict=True,
    ):
        checks.assertEqual(set(record), {
            "event", "request_id", "route", "status", "duration_ms", "error",
        })
        checks.assertEqual(
            record["request_id"], response.headers["X-Request-ID"],
        )
        checks.assertEqual(UUID(record["request_id"]).version, 4)
        checks.assertEqual(record["route"], route)
        checks.assertEqual(record["status"], response.status_code)
        checks.assertGreaterEqual(record["duration_ms"], 0)
    checks.assertFalse(records[0]["error"])
    checks.assertTrue(records[1]["error"])
    checks.assertNotEqual(records[0]["request_id"], records[1]["request_id"])
    checks.assertNotIn("-marker", caplog.text)


@pytest.mark.asyncio
async def test_health_independent_of_build_and_database(tmp_path, checks):
    """FEAT-000 TASK-001 AC-002: Keep liveness independent of the build."""
    async with AsyncClient(
        transport=ASGITransport(app=create_app(tmp_path)),
        base_url="http://same-origin",
    ) as client:
        checks.assertEqual((await client.get("/")).status_code, 503)
        checks.assertEqual(
            (await client.get("/health")).json(),
            {"status": "ok"},
        )
