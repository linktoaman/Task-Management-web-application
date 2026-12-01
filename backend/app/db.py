"""Configure PostgreSQL connections without logging database details."""

import logging
from pathlib import Path
from typing import Literal

from pydantic import SecretStr, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL, MetaData, create_engine
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import ArgumentError
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine
from sqlalchemy.pool import NullPool

metadata = MetaData(
    naming_convention={
        "ix": "ix_%(table_name)s_%(column_0_name)s",
        "uq": "uq_%(table_name)s_%(column_0_name)s",
        "ck": "ck_%(table_name)s_%(constraint_name)s",
        "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
        "pk": "pk_%(table_name)s",
    },
)


class DatabaseSettings(BaseSettings):
    """Read backend-only PostgreSQL settings from the environment."""

    model_config = SettingsConfigDict(
        env_prefix="TASK_",
        hide_input_in_errors=True,
    )

    env: Literal["local", "ci", "staging", "production"]
    database_url: SecretStr
    database_ca_file: Path | None = None

    def connection_url(self) -> URL:
        """Return a PostgreSQL URL with centrally controlled TLS settings."""
        try:
            url = make_url(self.database_url.get_secret_value())
        except (ArgumentError, ValueError):
            raise ValueError("Invalid PostgreSQL configuration") from None

        if (
            url.drivername not in {"postgresql", "postgresql+psycopg"}
            or not url.host
            or not url.username
            or not url.database
            or "," in url.host
            or url.query
        ):
            raise ValueError("Expected a single-host PostgreSQL URL")

        url = url.set(drivername="postgresql+psycopg")
        url = url.update_query_dict({"client_encoding": "UTF8"})
        if self.env in {"staging", "production"} or self.database_ca_file:
            if not (self.database_ca_file and self.database_ca_file.is_file()):
                raise ValueError("A PostgreSQL CA file is required for TLS")
            return url.update_query_dict({
                "sslmode": "verify-full",
                "sslrootcert": str(self.database_ca_file.resolve()),
                "gssencmode": "disable",
            })
        return url.update_query_dict({"sslmode": "prefer"})


def _database_url() -> URL:
    try:
        return DatabaseSettings().connection_url()
    except ValidationError:
        raise ValueError("Invalid PostgreSQL configuration") from None


def _disable_database_diagnostics() -> None:
    for name in ("sqlalchemy", "psycopg", "alembic"):
        logger = logging.getLogger(name)
        logger.handlers = [logging.NullHandler()]
        logger.propagate = False


def create_runtime_engine() -> AsyncEngine:
    """Create an async engine using the restricted application role."""
    _disable_database_diagnostics()
    return create_async_engine(
        _database_url(),
        echo=False,
        echo_pool=False,
        hide_parameters=True,
        pool_pre_ping=True,
    )


def create_migration_engine() -> Engine:
    """Create an unpooled engine for the separate migration process."""
    _disable_database_diagnostics()
    return create_engine(
        _database_url(),
        echo=False,
        echo_pool=False,
        hide_parameters=True,
        poolclass=NullPool,
    )
