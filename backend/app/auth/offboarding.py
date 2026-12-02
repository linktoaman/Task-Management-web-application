"""Run policy-gated account revocation, retention, and restore operations."""

import json
import logging
from collections.abc import Awaitable, Callable, Iterable, Mapping
from datetime import UTC, datetime, timedelta
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import AwareDatetime, BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.auth.principals import Store
from app.auth.sessions import SessionStore

OperatorAuthorization = Callable[[Request], Awaitable[bool]]
SUPPORT = logging.getLogger("app.auth.offboarding.support")
router = APIRouter(prefix="/ops/accounts", tags=["operations"])

_INSERT_AUDIT = text("""
    INSERT INTO offboarding_audit
        (id, recorded_at, event, outcome, request_id, tasks_removed)
    VALUES (:id, :recorded_at, :event, :outcome, :request_id, :tasks_removed)
""")
_DISABLE = text("""
    UPDATE auth_principal
    SET enabled = false,
        retention_started_at = COALESCE(retention_started_at,
                                        clock_timestamp())
    WHERE id = :principal_id
    RETURNING retention_started_at
""")
_REVOKE = text("""
    UPDATE auth_session SET revoked_at = clock_timestamp()
    WHERE principal_id = :principal_id AND revoked_at IS NULL
      AND expires_at > clock_timestamp()
""")
_PURGE = text("""
    WITH eligible AS MATERIALIZED (
        SELECT id FROM auth_principal
        WHERE NOT enabled AND retention_started_at IS NOT NULL
          AND retention_started_at <= CURRENT_TIMESTAMP
              - make_interval(secs => :seconds)
        ORDER BY id FOR UPDATE
    ), removed_tasks AS (
        DELETE FROM task USING eligible WHERE task.owner_id = eligible.id
        RETURNING 1
    ), removed_submissions AS (
        DELETE FROM task_submission USING eligible
        WHERE task_submission.owner_id = eligible.id
    )
    SELECT count(*) FROM removed_tasks
""")
_RESTORE_REVOCATION = text("""
    UPDATE auth_principal
    SET enabled = false, retention_started_at = :started
    WHERE id = :principal_id
      AND (retention_started_at IS NULL OR retention_started_at = :started)
    RETURNING id
""")
_RESTORE_TASK_OWNER = text("""
    SELECT owner_id FROM task WHERE id = :task_id FOR UPDATE
""")
_RESTORE_DELETE = text("""
    DELETE FROM task WHERE id = :task_id AND owner_id = :owner_id
""")


class OffboardingError(Exception):
    """Indicate a failed operation without exposing database details."""


class RevocationResult(BaseModel):
    """Confirm the original start of retention for the revoked account."""

    retention_started_at: AwareDatetime


class OperationError(BaseModel):
    """Describe a sanitized operation error."""

    detail: str


class DatabaseAuditWriter:
    """Write sanitized events to the restricted audit table."""

    async def record(
        self, connection: AsyncConnection, event: str, outcome: str, *,
        request_id: str | None = None, tasks_removed: int | None = None,
    ) -> None:
        """Persist an event in the caller's transaction."""
        await connection.execute(_INSERT_AUDIT, {
            "id": uuid4(),
            "recorded_at": datetime.now(UTC),
            "event": event,
            "outcome": outcome,
            "request_id": request_id,
            "tasks_removed": tasks_removed,
        })


def _alert(operation: str) -> None:
    SUPPORT.warning(json.dumps({"event": operation, "outcome": "failed"}))


async def _record_outcome(
    engine: AsyncEngine, writer: DatabaseAuditWriter, operation: str,
    outcome: str, request_id: str | None,
) -> None:
    async with engine.begin() as connection:
        await writer.record(
            connection, operation, outcome, request_id=request_id,
        )


async def _failure(
    engine: AsyncEngine, writer: DatabaseAuditWriter, operation: str,
    request_id: str | None = None,
) -> None:
    _alert(operation)
    try:
        await _record_outcome(engine, writer, operation, "failed", request_id)
    except SQLAlchemyError:
        _alert("offboarding_audit_unavailable")


async def _revoke_account(
    engine: AsyncEngine, principal_id: UUID,
    writer: DatabaseAuditWriter, request_id: str,
) -> datetime | None:
    async with engine.begin() as connection:
        params = {"principal_id": principal_id}
        result = await connection.execute(_DISABLE, params)
        started = result.scalar_one_or_none()
        if started is not None:
            await connection.execute(_REVOKE, params)
        await writer.record(
            connection, "account_revocation",
            "recorded" if started is not None else "not_found",
            request_id=request_id,
        )
    return started


async def require_offboarding_operator(
    request: Request, store: Store,
) -> SessionStore:
    """Require the configured IT privilege before resolving the account."""
    operation = "account_revocation"
    if store is None:
        _alert(operation)
        raise HTTPException(503, "Unavailable")
    writer = request.app.state.offboarding_audit_writer
    request_id = request.state.request_id
    authorize = request.app.state.authorize_offboarding
    try:
        allowed = await authorize(request)
    except Exception:
        await _failure(store.engine, writer, operation, request_id)
        raise HTTPException(503, "Unavailable") from None
    if allowed is not True:
        try:
            await _record_outcome(
                store.engine, writer, operation, "denied", request_id,
            )
        except SQLAlchemyError:
            _alert("offboarding_audit_unavailable")
        raise HTTPException(403, "Request not allowed")
    return store


@router.post(
    "/{principal_id}/revoke",
    response_model=RevocationResult,
    summary="Revoke an account and its active sessions",
    description="Requires the separately approved IT operator privilege.",
    responses={
        status: {"model": OperationError} for status in (403, 404, 422, 503)
    },
)
async def revoke_account(
    request: Request, principal_id: UUID,
    store: Annotated[SessionStore, Depends(require_offboarding_operator)],
) -> RevocationResult:
    """Revoke the account identified by its stable principal ID."""
    request_id = request.state.request_id
    writer = request.app.state.offboarding_audit_writer
    try:
        started = await _revoke_account(
            store.engine, principal_id, writer, request_id,
        )
    except SQLAlchemyError:
        await _failure(store.engine, writer, "account_revocation", request_id)
        raise HTTPException(503, "Unavailable") from None
    if started is None:
        raise HTTPException(404, "Account not found")
    return RevocationResult(retention_started_at=started)


async def purge_eligible_tasks(
    engine: AsyncEngine, *, retention: timedelta,
    audit_writer: DatabaseAuditWriter | None = None,
) -> int:
    """Run one scheduler invocation with the explicitly approved interval."""
    operation = "task_retention_purge"
    if audit_writer is None:
        _alert(operation)
        raise OffboardingError("A restricted audit writer is required")
    if retention <= timedelta(0):
        await _failure(engine, audit_writer, operation)
        raise OffboardingError("A positive approved retention is required")
    try:
        async with engine.begin() as connection:
            result = await connection.execute(
                _PURGE, {"seconds": retention.total_seconds()},
            )
            removed = result.scalar_one()
            await audit_writer.record(
                connection, operation, "committed", tasks_removed=removed,
            )
    except SQLAlchemyError:
        await _failure(engine, audit_writer, operation)
        raise OffboardingError("Task purge unavailable") from None
    return removed


async def reconcile_isolated_restore(
    engine: AsyncEngine, *,
    revocations: Mapping[UUID, datetime],
    deletions: Iterable[tuple[UUID, UUID]],
    audit_writer: DatabaseAuditWriter,
) -> None:
    """Apply authoritative facts to a fenced target, not a live database.

    Deletion pairs contain owner ID then task ID. The caller must verify
    completeness and provenance before invoking this operation.
    """
    operation = "restore_reconciliation"
    try:
        async with engine.begin() as connection:
            for principal_id, started in revocations.items():
                if started.utcoffset() is None:
                    raise OffboardingError("Unqualified revocation timestamp")
                result = await connection.execute(_RESTORE_REVOCATION, {
                    "principal_id": principal_id, "started": started,
                })
                if result.scalar_one_or_none() is None:
                    raise OffboardingError("Revocation record does not match")
            for owner_id, task_id in deletions:
                params = {"owner_id": owner_id, "task_id": task_id}
                result = await connection.execute(_RESTORE_TASK_OWNER, params)
                restored_owner = result.scalar_one_or_none()
                if restored_owner is None:
                    continue
                if restored_owner != owner_id:
                    raise OffboardingError("Deletion record does not match")
                await connection.execute(_RESTORE_DELETE, params)
            await connection.execute(text("DELETE FROM auth_session"))
            await connection.execute(text("DELETE FROM auth_attempt"))
            await audit_writer.record(connection, operation, "committed")
    except SQLAlchemyError:
        await _failure(engine, audit_writer, operation)
        raise OffboardingError("Restore reconciliation unavailable") from None
    except OffboardingError:
        await _failure(engine, audit_writer, operation)
        raise
