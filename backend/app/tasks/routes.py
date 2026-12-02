"""Expose authenticated task reads and committed mutation outcomes."""

from collections.abc import Awaitable, Callable
from typing import Annotated, TypeVar
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
)
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import TypeAdapter, ValidationError
from sqlalchemy.exc import SQLAlchemyError
from starlette.requests import ClientDisconnect

from app.auth.principals import CurrentPrincipal
from app.tasks.repository import (
    OwnerDisabled,
    SubmissionConflict,
    TaskRepository,
)
from app.tasks.schemas import (
    ListStatus,
    Priority,
    SearchQuery,
    TaskCreate,
    TaskError,
    TaskList,
    TaskPatch,
    TaskResponse,
    TaskValidationError,
)

_BODY_FIELDS = {"title", "description", "due_date", "priority", "status"}
_REQUEST_FIELDS = {
    ("path", "task_id"), ("header", "Idempotency-Key"),
    ("query", "query"), ("query", "status"), ("query", "priority"),
}
_TaskBody = TypeVar("_TaskBody", TaskCreate, TaskPatch)
_CREATE_BODY = TypeAdapter(TaskCreate)
_PATCH_BODY = TypeAdapter(TaskPatch)


class TaskRoute(APIRoute):
    """Normalize errors without exposing raw task inputs or database errors."""

    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        """Sanitize task validation and database errors."""
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as error:
                fields = set()
                for issue in error.errors():
                    location = tuple(issue["loc"])
                    if location in _REQUEST_FIELDS or (
                        len(location) == 2 and location[0] == "body"
                        and location[1] in _BODY_FIELDS
                    ):
                        fields.add(location[1])
                    else:
                        fields.add("body")
                return JSONResponse(
                    {"detail": "Invalid request", "fields": sorted(fields)},
                    status_code=422,
                )
            except SQLAlchemyError:
                raise HTTPException(503, "Unavailable") from None
            except OwnerDisabled:
                raise HTTPException(401, "Sign-in required") from None

        return handle


async def _read_body(
    request: Request, adapter: TypeAdapter[_TaskBody],
) -> _TaskBody:
    media_type = request.headers.get("content-type", "").split(";", 1)[0]
    major, _, subtype = media_type.strip().lower().partition("/")
    if major != "application" or not (
        subtype == "json" or subtype.endswith("+json")
    ):
        raise RequestValidationError([{"loc": ("body",)}])
    try:
        payload = await request.json()
    except (ValueError, ClientDisconnect):
        raise RequestValidationError([{"loc": ("body",)}]) from None
    try:
        return adapter.validate_python(payload)
    except ValidationError as error:
        raise RequestValidationError([
            {"loc": ("body", *issue["loc"])}
            for issue in error.errors(include_input=False)
        ]) from None


async def _create_body(
    request: Request, _principal: CurrentPrincipal,
) -> TaskCreate:
    return await _read_body(request, _CREATE_BODY)


async def _patch_body(
    request: Request, _principal: CurrentPrincipal,
) -> TaskPatch:
    return await _read_body(request, _PATCH_BODY)


def _body_openapi(adapter: TypeAdapter[_TaskBody]) -> dict:
    return {"requestBody": {
        "required": True,
        "content": {"application/json": {"schema": adapter.json_schema()}},
    }}


def get_task_repository(request: Request) -> TaskRepository:
    """Return the task repository configured for this application."""
    repository = getattr(request.app.state, "task_repository", None)
    if repository is None:
        raise HTTPException(503, "Unavailable")
    return repository


Repository = Annotated[TaskRepository, Depends(get_task_repository)]
SubmissionKey = Annotated[
    UUID, Header(alias="Idempotency-Key", description="UUID for this create."),
]
_NOT_FOUND = {404: {"model": TaskError}}
_VALIDATION = {422: {"model": TaskValidationError}}

router = APIRouter(
    prefix="/api/tasks",
    tags=["tasks"],
    route_class=TaskRoute,
    responses={
        401: {"model": TaskError},
        403: {"model": TaskError},
        503: {"model": TaskError},
    },
)


@router.get(
    "", response_model=TaskList, summary="List owned tasks",
    description=(
        "Applies all supplied filters together. Tasks remain ordered by ID. "
        "The total and has_tasks describe the unfiltered owned list, "
        "even when no tasks match."
    ),
    responses=_VALIDATION,
)
async def list_tasks(
    request: Request, principal: CurrentPrincipal, repository: Repository,
    query: Annotated[SearchQuery, Query(description=(
        "Case-insensitive literal title substring. Surrounding whitespace "
        "is trimmed; an empty query does not restrict the title."
    ))] = "",
    status: Annotated[ListStatus, Query(
        description="Specify once. All removes only the status restriction.",
    )] = "All",
    priority: Annotated[Priority | None, Query(
        description="Specify once or omit to include all priorities.",
    )] = None,
) -> TaskList:
    """Read filtered tasks and counts for the verified principal."""
    repeated_filters = [
        {"loc": ("query", field)}
        for field in ("status", "priority")
        if len(request.query_params.getlist(field)) > 1
    ]
    if repeated_filters:
        raise RequestValidationError(repeated_filters)
    return await repository.list(
        principal.id, query=query, status=status, priority=priority,
    )


@router.post(
    "", status_code=201, response_model=TaskResponse,
    summary="Create an active task",
    description="Reuse the same key only for an unchanged submission.",
    responses={409: {"model": TaskError}, **_VALIDATION},
    openapi_extra=_body_openapi(_CREATE_BODY),
)
async def create_task(
    principal: CurrentPrincipal,
    payload: Annotated[TaskCreate, Depends(_create_body)],
    repository: Repository, submission_key: SubmissionKey,
) -> TaskResponse:
    """Return a committed task without duplicating an unchanged retry."""
    try:
        return await repository.create(principal.id, submission_key, payload)
    except SubmissionConflict:
        raise HTTPException(409, "Submission key already used") from None


@router.patch(
    "/{task_id}", response_model=TaskResponse, summary="Update an owned task",
    responses={**_NOT_FOUND, **_VALIDATION},
    openapi_extra=_body_openapi(_PATCH_BODY),
)
async def patch_task(
    principal: CurrentPrincipal,
    changes: Annotated[TaskPatch, Depends(_patch_body)],
    repository: Repository, task_id: UUID,
) -> TaskResponse:
    """Edit supplied fields, including an explicit desired status."""
    task = await repository.patch(principal.id, task_id, changes)
    if task is None:
        raise HTTPException(404, "Task not found")
    return task


@router.delete(
    "/{task_id}", status_code=204, response_class=Response,
    summary="Permanently delete an owned task",
    responses={**_NOT_FOUND, **_VALIDATION},
)
async def delete_task(
    principal: CurrentPrincipal, repository: Repository, task_id: UUID,
) -> Response:
    """Acknowledge only a deletion this request committed."""
    if not await repository.delete(principal.id, task_id):
        raise HTTPException(404, "Task not found")
    return Response(status_code=204)
