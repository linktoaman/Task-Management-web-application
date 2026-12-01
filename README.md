# Task Management web application

FastAPI serves the React production build at `/` and JSON process liveness at
`GET /health` on the same origin. Company sign-in is opt-in; task APIs are not
implemented yet. The browser shell and liveness probe do not query PostgreSQL.

## Local Build And Run

Scaffold tooling uses Node 20.19+ on the 20.x line or Node 22.12+, and Python
3.11+. Confirm the supported deployment versions under ARC-OQ-003.

```sh
(cd frontend && npm ci && npm run build)
(cd backend && python -m venv .venv)
cd backend
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m app.serve
```

Open `http://127.0.0.1:8000/` or request `/health` on that same origin.
Rebuild the frontend after UI changes, and restart the server if it started
before the build existed. Deploy with `frontend/dist/`, `backend/app/`, and
`backend/migrations/` in their repository layout. Use `python -m app.serve`
from `backend/` (set `--host` and `--port` for the platform's private listener).
Swagger UI, ReDoc, and OpenAPI are disabled by default. Set
`TASK_DOCS_ENABLED=true` before starting the server to expose them.
Terminate public HTTPS at the managed edge. Keep application secrets out of
the frontend build job; Vite neither loads dotenv files nor exposes env prefixes.

## Local And CI Checks

Run the following after installing dependencies as above. Run CI migrations
against disposable PostgreSQL, never a shared production database.

```sh
# From frontend/
npm run build
npm run lint
npm test -- --ci

# From backend/, with the virtual environment active
python -m pip wheel --no-deps --wheel-dir dist .
ruff check .
pytest
python -m app.migrate upgrade head --sql
# With disposable PostgreSQL settings injected into the migration job:
python -m app.migrate upgrade head
```

## Database Configuration

- `TASK_ENV`: required when creating a database engine. Set `TASK_ENV=local`
  for local development, or explicitly select `ci`, `staging`, or `production`.
  HTTP liveness and offline migrations do not require this setting.
- `TASK_DATABASE_URL`: inject a single-host PostgreSQL URL with no query
  options using the platform secret facility. Use separate credentials for the
  runtime and migration job. Do not pass credentials as command-line arguments.
- `TASK_DATABASE_CA_FILE`: path to the trusted PostgreSQL CA bundle. Required
  in staging and production; libpq verifies the certificate and hostname.
  Use the certificate's DNS hostname and a private or network-restricted endpoint.
  Without an explicit CA, local and CI use libpq `sslmode=prefer`; use only an
  isolated, disposable database with that setting.

See `backend/migrations/README.md` for schema workflow and role separation.
Provision a UTF-8 database. The runtime role should receive only required data
grants. Limit database traffic to the application and migration identities and
networks. Verify managed encryption at rest for both database and backups as
part of ARC-OQ-002.

## Company Identity

Leave `TASK_AUTH_ENABLED` unset until Company IT approves the OIDC test tenant,
staff provisioning and registered HTTPS callback (`/auth/callback`). Apply the
identity migration first. Provision each eligible account with its verified
issuer and subject, a stable UUID, and `enabled=true`; email is not an identity
key. Ordinary staff cannot provision or revoke other accounts.

To enable the provisional integration, set `TASK_AUTH_ENABLED=true`, database
settings, and the following approved settings (all prefixed `TASK_AUTH_`):

- `ISSUER`, `CLIENT_ID`, `CLIENT_SECRET` and `CALLBACK_URL`; inject the secret
  through the platform secret facility.
- `TOKEN_AUTH_METHOD` (`client_secret_basic` or `client_secret_post`) and
  `SIGNING_ALGORITHM` (`RS256`, `PS256` or `ES256`).
- `ATTEMPT_SECONDS`, `SESSION_SECONDS` and `SESSION_SAME_SITE` (`lax` or
  `strict`). The short-lived callback binding uses `Lax` for the top-level GET.

The browser signs in at `/auth/sign-in`. Session-backed writes, including
`POST /auth/sign-out`, require the exact application `Origin` and the
`X-CSRF-Protection: 1` header; do not enable cross-origin access to these routes.
The confirmed cleanup, secret rotation, operators and retention policies remain
deployment gates. Restrict access to the structured identity audit stream.

## Diagnostics And Deployment Gates

`/health` returns only `{"status":"ok"}`; it does not signal database readiness.
The application generates its own `X-Request-ID` and logs one JSON record per
HTTP request with the ID, a fixed route template (or `unmatched`), status,
duration in milliseconds, and an error flag. It does not collect request URLs,
query strings, headers, cookies, credentials, payloads, or raw exception details.
Use the documented server entry point, which disables Uvicorn raw access logs.

Before provisioning or enabling any managed collectors (ARC-OQ-002):

- At the edge, load balancer, platform, and any other proxy, disable raw access
  logging, or collect only allowlisted metadata. Do not collect raw paths,
  queries, headers (including cookies and authorization), bodies, or IPs.
- Keep error collectors and auto-instrumentation off until collection itself
  excludes raw URLs, headers, bodies, SQL, exception messages, locals and
  breadcrumbs. Forward sanitized metadata only; never rely on display masking.
- SQLAlchemy echo/parameter logging is disabled in the app. On managed
  PostgreSQL, disable statement, slow-query, bind parameter, and error statement
  capture (including managed query-insight and tracing add-ons). Keep raw
  server diagnostics out of collection if the provider cannot remove SQL,
  input values, and connection details at the source. Use aggregate metrics and
  restrict operator access.
- Verify each enabled sink with synthetic markers in the path, query, headers,
  and payload; check that only the approved metadata is collected, including on
  errors. These platform controls cannot be verified until provider selection.

Confirm probe criteria/window, the latency percentile and workload, recovery
objectives, alert thresholds and routing, support and escalation ownership, and
the approval owner under ARC-OQ-005/008 before launch validation.

See the [CI release gates](ci/README.md), [infrastructure requirements](infra/README.md),
and [release and recovery runbook](docs/release-and-recovery.md). Local build and
liveness checks do not authorize deployment. Managed release and recovery evidence
is pending the architecture decisions and rehearsals listed in the runbook.
