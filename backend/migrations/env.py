"""Run static PostgreSQL revisions in an isolated Alembic process."""

from alembic import context

from app.db import create_migration_engine, metadata


def _run_offline() -> None:
    context.configure(dialect_name="postgresql", target_metadata=metadata)
    with context.begin_transaction():
        context.run_migrations()


def _run_online() -> None:
    engine = create_migration_engine()
    try:
        with engine.connect() as connection:
            context.configure(connection=connection, target_metadata=metadata)
            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()


if context.is_offline_mode():
    _run_offline()
else:
    _run_online()
