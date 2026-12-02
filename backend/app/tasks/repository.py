"""Persist tasks and create submissions in owner-scoped transactions."""

from hashlib import sha256
from uuid import UUID, uuid4

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.tasks.schemas import (
    ListStatus,
    Priority,
    TaskCreate,
    TaskList,
    TaskPatch,
    TaskResponse,
)


class SubmissionConflict(Exception):
    """Indicate that a submission key cannot be reused for this create."""


class OwnerDisabled(Exception):
    """Indicate that the account is not enabled for task access."""


_LOCK_OWNER = text("""
    SELECT id FROM auth_principal WHERE id = :owner_id AND enabled FOR SHARE
""")
_LIST = text("""
    WITH totals AS (
        SELECT count(*) AS total_count FROM task WHERE owner_id = :owner_id
    )
    SELECT totals.total_count, task.id, task.title, task.description,
           task.due_date, task.priority, task.status
    FROM totals
    LEFT JOIN task ON task.owner_id = :owner_id
        AND (:query = '' OR strpos(lower(task.title), lower(:query)) > 0)
        AND (:status = 'All' OR task.status = :status)
        AND (CAST(:priority AS text) IS NULL OR task.priority = :priority)
    ORDER BY task.id
""")
_GET = text("""
    SELECT id, title, description, due_date, priority, status FROM task
    WHERE owner_id = :owner_id AND id = :task_id
""")
_CLAIM = text("""
    INSERT INTO task_submission
        (owner_id, submission_key, payload_digest, task_id)
    VALUES (:owner_id, :submission_key, :payload_digest, :task_id)
    ON CONFLICT (owner_id, submission_key) DO NOTHING
    RETURNING task_id
""")
_SUBMISSION = text("""
    SELECT payload_digest, task_id FROM task_submission
    WHERE owner_id = :owner_id AND submission_key = :submission_key
""")
_INSERT = text("""
    INSERT INTO task (id, owner_id, title, description, due_date, priority)
    VALUES (:task_id, :owner_id, :title, :description, :due_date, :priority)
    RETURNING id, title, description, due_date, priority, status
""")
_UPDATE = text("""
    UPDATE task SET
        title = CASE WHEN :set_title THEN :title ELSE title END,
        description = CASE WHEN :set_description THEN :description
                           ELSE description END,
        due_date = CASE WHEN :set_due_date THEN :due_date ELSE due_date END,
        priority = CASE WHEN :set_priority THEN :priority ELSE priority END,
        status = CASE WHEN :set_status THEN :status ELSE status END
    WHERE owner_id = :owner_id AND id = :task_id
    RETURNING id, title, description, due_date, priority, status
""")
_DELETE = text("""
    DELETE FROM task WHERE owner_id = :owner_id AND id = :task_id RETURNING id
""")


async def _require_enabled_owner(
    connection: AsyncConnection, owner_id: UUID,
) -> None:
    owner = await connection.execute(_LOCK_OWNER, {"owner_id": owner_id})
    if owner.scalar_one_or_none() is None:
        raise OwnerDisabled


async def _get(
    connection: AsyncConnection, owner_id: UUID, task_id: UUID,
) -> TaskResponse | None:
    result = await connection.execute(
        _GET, {"owner_id": owner_id, "task_id": task_id},
    )
    row = result.mappings().one_or_none()
    return TaskResponse.model_validate(row) if row is not None else None


class TaskRepository:
    """Access only the task rows belonging to the supplied principal."""

    def __init__(self, engine: AsyncEngine) -> None:
        self.engine = engine

    async def list(
        self, owner_id: UUID, *, query: str = "", status: ListStatus = "All",
        priority: Priority | None = None,
    ) -> TaskList:
        """Read ordered matches and the unfiltered total in one snapshot."""
        async with self.engine.begin() as connection:
            await _require_enabled_owner(connection, owner_id)
            result = await connection.execute(_LIST, {
                "owner_id": owner_id, "query": query, "status": status,
                "priority": priority,
            })
            rows = result.mappings().all()
            total_count = rows[0]["total_count"]
            tasks = [
                TaskResponse.model_validate(row)
                for row in rows if row["id"] is not None
            ]
            return TaskList(
                tasks=tasks, has_tasks=total_count > 0,
                total_count=total_count, matching_count=len(tasks),
            )

    async def create(
        self, owner_id: UUID, submission_key: UUID, payload: TaskCreate,
    ) -> TaskResponse:
        """Claim a key and insert a task atomically, or resolve a retry."""
        params = {
            "owner_id": owner_id,
            "submission_key": submission_key,
            "payload_digest": sha256(
                payload.model_dump_json().encode(),
            ).digest(),
            "task_id": uuid4(),
        }
        async with self.engine.begin() as connection:
            await _require_enabled_owner(connection, owner_id)
            claim = await connection.execute(_CLAIM, params)
            if claim.scalar_one_or_none() is not None:
                result = await connection.execute(
                    _INSERT, {**params, **payload.model_dump()},
                )
                return TaskResponse.model_validate(result.mappings().one())

            result = await connection.execute(_SUBMISSION, params)
            previous = result.one()
            if previous.payload_digest != params["payload_digest"]:
                raise SubmissionConflict
            task = await _get(connection, owner_id, previous.task_id)
            if task is None:
                raise SubmissionConflict
            return task

    async def patch(
        self, owner_id: UUID, task_id: UUID, changes: TaskPatch,
    ) -> TaskResponse | None:
        """Apply only supplied fields and return the committed result."""
        async with self.engine.begin() as connection:
            await _require_enabled_owner(connection, owner_id)
            if not changes:
                return await _get(connection, owner_id, task_id)
            params = {"owner_id": owner_id, "task_id": task_id}
            for field in (
                "title", "description", "due_date", "priority", "status",
            ):
                params[f"set_{field}"] = field in changes
                params[field] = changes.get(field)
            result = await connection.execute(_UPDATE, params)
            row = result.mappings().one_or_none()
            return (
                TaskResponse.model_validate(row) if row is not None else None
            )

    async def delete(self, owner_id: UUID, task_id: UUID) -> bool:
        """Permanently remove the owner's row and acknowledge after commit."""
        async with self.engine.begin() as connection:
            await _require_enabled_owner(connection, owner_id)
            result = await connection.execute(
                _DELETE, {"owner_id": owner_id, "task_id": task_id},
            )
            return result.scalar_one_or_none() is not None
