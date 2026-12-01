# PostgreSQL migrations

From `backend/`, install the package dependencies and run migrations separately
from the HTTP server. The first revision applies `001_identity.sql` for company
principals, single-use sign-in attempts, and revocable sessions.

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

Set `TASK_TEST_DATABASE_URL` to a disposable PostgreSQL database to include the
identity integration tests in the backend test run. The test role needs schema
creation privileges in that database; each fixture applies the identity
migration in an isolated schema and drops the schema afterward. Never point
this setting at a development or deployed application database.
