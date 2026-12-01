# PostgreSQL migrations

From `backend/`, install the package dependencies and run migrations separately
from the HTTP server. The scaffold has no domain tables or revisions; future
schema tasks add static, reviewed revisions under `migrations/versions/`.

```sh
python -m app.migrate heads
python -m app.migrate upgrade head --sql  # No database credentials needed
python -m app.migrate revision -m 'describe the schema change'
python -m app.migrate upgrade head       # Uses the migration job's settings
```

Set `TASK_ENV` explicitly for online migrations. Use `TASK_ENV=local` for an
isolated local database, and select the matching environment for CI or deployed
migration jobs. Offline SQL generation does not require `TASK_ENV`.

Write both `upgrade()` and `downgrade()`, and use descriptive revision filenames.
Review the offline SQL in a restricted workspace. Never embed application data
or credentials in migration files. Apply with an isolated job and a dedicated
schema-changing role scoped to the application database/schema. Use the same
TLS policy as the server, but inject the migration credentials only into the
job. Never give the runtime role schema-changing privileges. Do not run
migrations at app startup. For future nonempty revisions, rehearse upgrade,
prior-build compatibility, and any safe downgrade on disposable PostgreSQL
before promotion; prefer additive changes to preserve rollback compatibility.
