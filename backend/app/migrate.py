"""Run Alembic separately without printing database exception details."""

import argparse
import sys
from pathlib import Path

from alembic import command
from alembic.config import Config


def main(argv: list[str] | None = None) -> int:
    """Dispatch schema operations without importing the web application."""
    parser = argparse.ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest="action", required=True)
    for action in ("upgrade", "downgrade"):
        subcommand = subcommands.add_parser(action)
        subcommand.add_argument("target")
        subcommand.add_argument("--sql", action="store_true")
    subcommands.add_parser("heads")
    revision = subcommands.add_parser("revision")
    revision.add_argument("--message", "-m", required=True)
    options = parser.parse_args(argv)

    config = Config()
    migrations = Path(__file__).resolve().parents[1] / "migrations"
    config.set_main_option("script_location", str(migrations))
    config.set_main_option(
        "file_template",
        "%%(year)d%%(month).2d%%(day).2d_%%(slug)s_%%(rev)s",
    )
    try:
        if options.action == "heads":
            command.heads(config)
        elif options.action == "revision":
            command.revision(config, message=options.message)
        elif options.action == "upgrade":
            command.upgrade(config, options.target, sql=options.sql)
        else:
            command.downgrade(config, options.target, sql=options.sql)
    except Exception:
        print(f"Migration {options.action} failed.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
