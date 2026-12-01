# PostgreSQL migrations

From `backend/`, install the package dependencies and run migrations separately
from the HTTP server. The first revision applies `001_identity.sql` for company
principals, single-use sign-in attempts, and revocable sessions.
The second revision applies `002_tasks.sql` for tasks and create retry keys.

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

For identity, grant the runtime role `SELECT` on `auth_principal` and
`UPDATE (id)` only for the issuance row lock. The migration installs a trigger
that rejects any change to the identifier, even before the principal has
sessions. Do not grant the runtime role ownership, schema-changing privileges,
or permission to enable or provision principals. The runtime also needs
`SELECT`, `INSERT` and `UPDATE` on `auth_attempt`, and `SELECT`, `INSERT` and
`UPDATE (revoked_at)` on `auth_session`. Leave cleanup of expired auth rows and
offboarding to the separately approved operator workflow.

For tasks, grant the runtime role `SELECT`, `INSERT` and `DELETE` on `task`,
`UPDATE` on only its editable columns, and `SELECT` and `INSERT` on
`task_submission`. The latter retains only the owner, key, task ID, and
payload digest, including after a task is deleted, so a retry cannot recreate
it. Do not configure a key expiry or purge schedule before ARC-OQ-006 is
resolved.

Task creation requires a fresh UUID in `Idempotency-Key` for each submission.
An unchanged retry returns the current persisted task if it still exists;
using that key with changed fields or after deletion returns `409`. Mutations
acknowledge committed writes independently of list loading. If a subsequent
list load fails, retry the load only. If a delete has an uncertain outcome,
re-read the authenticated owner's list before deciding whether to retry. A
`404` alone does not confirm deletion.

Set `TASK_TEST_DATABASE_URL` to a disposable PostgreSQL database to include the
identity and task integration tests in the backend test run. The test role
needs schema creation privileges in that database; each fixture applies the
relevant migrations in an isolated schema and drops the schema afterward.
Never point this setting at a development or deployed application database.
