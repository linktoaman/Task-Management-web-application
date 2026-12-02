"""Define request and response contracts for the tasks API."""

import re
from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
)
from typing_extensions import TypedDict

Priority = Literal["Low", "Medium", "High"]
Status = Literal["Active", "Completed"]
ListStatus = Literal["All", "Active", "Completed"]


def _validate_text(value: str) -> str:
    if "\0" in value:
        raise ValueError("Invalid text")
    try:
        value.encode("utf-8")
    except UnicodeError:
        raise ValueError("Invalid text") from None
    return value


def _parse_date(value: object) -> date:
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value,
    ):
        raise ValueError("Use YYYY-MM-DD")
    return date.fromisoformat(value)


Title = Annotated[
    str,
    StringConstraints(strict=True, strip_whitespace=True, min_length=1),
    AfterValidator(_validate_text),
]
Description = Annotated[
    str, StringConstraints(strict=True), AfterValidator(_validate_text),
]
SearchQuery = Annotated[
    str, StringConstraints(strip_whitespace=True),
    AfterValidator(_validate_text),
]
DueDate = Annotated[date, BeforeValidator(_parse_date)]


class TaskCreate(BaseModel):
    """Accept only client-editable fields for a new active task."""

    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    title: Title
    description: Description | None = None
    due_date: DueDate | None = None
    priority: Priority = "Medium"


class TaskPatch(TypedDict, total=False):
    """Allow omissions for every field, but null for optional values only."""

    __pydantic_config__ = ConfigDict(extra="forbid", hide_input_in_errors=True)

    title: Title
    description: Description | None
    due_date: DueDate | None
    priority: Priority
    status: Status


class TaskResponse(BaseModel):
    """Expose the persisted task without its owner or submission metadata."""

    id: UUID
    title: str
    description: str | None
    due_date: date | None
    priority: Priority
    status: Status


class TaskList(BaseModel):
    """Return matches and counts from the current owner's task list."""

    tasks: list[TaskResponse]
    has_tasks: bool = Field(description="Whether the owner has any tasks.")
    total_count: int = Field(ge=0, description="Owned tasks before filtering.")
    matching_count: int = Field(
        ge=0, description="Owned tasks after filtering.",
    )


class TaskError(BaseModel):
    """Describe an error without echoing request data."""

    detail: str


class TaskValidationError(TaskError):
    """Identify invalid fields only by their allowlisted names."""

    fields: list[str]
