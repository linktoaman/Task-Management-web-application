"""Serve the browser build and operational routes from one origin."""

import json
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from time import perf_counter
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import MutableHeaders
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.auth.offboarding import DatabaseAuditWriter, OperatorAuthorization
from app.auth.offboarding import router as offboarding_router
from app.auth.oidc import AuthSettings, OIDCProvider
from app.auth.routes import router as auth_router
from app.auth.sessions import SessionStore
from app.db import create_runtime_engine
from app.tasks.repository import TaskRepository
from app.tasks.routes import router as task_router

BUILD_DIR = Path(__file__).resolve().parents[2] / "frontend" / "dist"
PRIVATE_PREFIXES = {"api", "auth", "ops"}
RESERVED = PRIVATE_PREFIXES | {
    "assets", "health", "docs", "redoc", "openapi.json",
}
REQUEST_LOG = logging.getLogger("app.requests")


class WebSettings(BaseSettings):
    """Read settings for the HTTP application."""

    model_config = SettingsConfigDict(env_prefix="TASK_")
    docs_enabled: bool = False
    auth_enabled: bool = False


class HealthResponse(BaseModel):
    """Public liveness response with no dependency information."""

    status: str


class RequestTelemetry:
    """Collect only allowlisted request metadata and redact errors."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(
        self, scope: Scope, receive: Receive, send: Send,
    ) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        started_at = perf_counter()
        request_id = uuid4().hex
        scope.setdefault("state", {})["request_id"] = request_id
        first_segment = scope["path"].lstrip("/").split("/", 1)[0]
        status_code = None
        failed = False

        async def send_with_correlation(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
                headers = MutableHeaders(scope=message)
                headers["X-Request-ID"] = request_id
                if (
                    first_segment in PRIVATE_PREFIXES
                    or scope.get("task.private")
                ):
                    headers["Cache-Control"] = "no-store"
                    headers["Referrer-Policy"] = "no-referrer"
            await send(message)

        try:
            await self.app(scope, receive, send_with_correlation)
        except Exception:
            failed = True
            if status_code is not None:
                raise RuntimeError("Response interrupted") from None
            response = JSONResponse(
                {"detail": "Internal Server Error"}, status_code=500,
            )
            await response(scope, receive, send_with_correlation)
        finally:
            route = scope.get("route")
            template = scope.get(
                "task.route_template", getattr(route, "path", "unmatched"),
            )
            REQUEST_LOG.info(json.dumps({
                "event": "request.completed",
                "request_id": request_id,
                "route": template,
                "status": status_code,
                "duration_ms": round((perf_counter() - started_at) * 1000, 3),
                "error": failed,
            }))


class BuildAssets(StaticFiles):
    """Attach a fixed route template to the mounted build assets."""

    async def __call__(
        self, scope: Scope, receive: Receive, send: Send,
    ) -> None:
        scope["task.route_template"] = "/assets/{asset_path:path}"
        await super().__call__(scope, receive, send)


def create_app(
    build_dir: Path = BUILD_DIR, *,
    authorize_offboarding: OperatorAuthorization | None = None,
    offboarding_audit_writer: DatabaseAuditWriter | None = None,
) -> FastAPI:
    """Create the application without opening a database connection."""
    settings = WebSettings()

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        if not settings.auth_enabled:
            yield
            return
        try:
            auth_settings = AuthSettings()
            engine = create_runtime_engine()
        except (ValidationError, ValueError):
            raise RuntimeError("Invalid identity configuration") from None
        try:
            for name in ("authlib", "httpx", "httpcore"):
                logger = logging.getLogger(name)
                logger.handlers = [logging.NullHandler()]
                logger.propagate = False
            application.state.auth_origin = auth_settings.origin
            application.state.oidc_provider = OIDCProvider(auth_settings)
            application.state.session_store = SessionStore(engine)
            application.state.task_repository = TaskRepository(engine)
            yield
        finally:
            await engine.dispose()

    app = FastAPI(
        lifespan=lifespan,
        docs_url="/docs" if settings.docs_enabled else None,
        redoc_url="/redoc" if settings.docs_enabled else None,
        openapi_url="/openapi.json" if settings.docs_enabled else None,
        redirect_slashes=False,
    )
    app.state.auth_origin = None
    app.add_middleware(RequestTelemetry)
    app.include_router(auth_router)
    app.include_router(task_router)
    if (
        authorize_offboarding is not None
        and offboarding_audit_writer is not None
    ):
        app.state.authorize_offboarding = authorize_offboarding
        app.state.offboarding_audit_writer = offboarding_audit_writer
        app.include_router(offboarding_router)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(
        _request: Request, _error: RequestValidationError,
    ) -> JSONResponse:
        return JSONResponse({"detail": "Invalid request"}, status_code=422)

    @app.get(
        "/health",
        response_model=HealthResponse,
        summary="Process liveness",
        description="Reports only whether the HTTP service can respond.",
        tags=["operations"],
    )
    async def health(response: Response) -> HealthResponse:
        response.headers["Cache-Control"] = "no-store"
        return HealthResponse(status="ok")

    assets_dir = build_dir / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", BuildAssets(directory=assets_dir), name="assets")

    def browser_index() -> FileResponse:
        index = build_dir / "index.html"
        if not index.is_file():
            raise HTTPException(status_code=503, detail="Build unavailable")
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    @app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
    def index() -> FileResponse:
        return browser_index()

    default_handler = app.router.default

    async def browser_fallback(
        scope: Scope, receive: Receive, send: Send,
    ) -> None:
        if scope["type"] == "http" and scope["method"] in {"GET", "HEAD"}:
            request = Request(scope)
            first_segment = scope["path"].lstrip("/").split("/", 1)[0]
            accept = request.headers.get("accept", "")
            if first_segment not in RESERVED and "text/html" in accept:
                scope["task.route_template"] = "/{browser_path:path}"
                response = await run_in_threadpool(browser_index)
                await response(scope, receive, send)
                return
        await default_handler(scope, receive, send)

    app.router.default = browser_fallback
    return app


app = create_app()
