"""Run static PostgreSQL revisions in an isolated Alembic process."""

from alembic import context
from sqlalchemy.engine import Connection

from app.db import create_migration_engine, metadata


def _run_offline() -> None:
    context.configure(dialect_name="postgresql", target_metadata=metadata)
    with context.begin_transaction():
        context.run_migrations()


def _run_on_connection(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=metadata)
    with context.begin_transaction():
        context.run_migrations()


def _run_online() -> None:
    supplied_connection = context.config.attributes.get("connection")
    if supplied_connection is not None:
        _run_on_connection(supplied_connection)
        return

    engine = create_migration_engine()
    try:
        with engine.connect() as connection:
            _run_on_connection(connection)
    finally:
        engine.dispose()


if context.is_offline_mode():
    _run_offline()
else:
    _run_online()
