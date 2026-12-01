# Architecture Requirements Document (ARD)

## Document Metadata

- **Product/Application:** Task Management Web Application
- **Document ID:** ARD-TASK
- **Version:** TBD (ARC-OQ-009)
- **Status:** Draft
- **Architecture Owner:** TBD (ARC-OQ-009)
- **Contributors:** TBD (ARC-OQ-009)
- **Last Updated:** TBD (ARC-OQ-009)
- **Reference PRD:** `PRD.md` (PRD-TASK)

---

## 1. Architecture Summary

Deploy one full-stack application: a responsive React frontend and a FastAPI backend under one public HTTPS origin, backed by managed PostgreSQL. PostgreSQL stores the canonical task list so staff see saved changes across devices. FastAPI owns validation, task access, and search and filter behavior; React never receives another user's tasks or identity-provider tokens.

The release contains only Task Management and Search & Filter. Company sign-in, offboarding, monitoring, and recovery support those features; they are not additional product features. The company identity provider is not yet known. OpenID Connect is provisional until company IT confirms support and provides a test tenant.

## 2. Architecture Drivers

- PRD-FR-001 — Existing company sign-in and durable, cross-device access to private lists.
- PRD-FR-002, PRD-FR-003, PRD-FR-004 — Validated task writes, reversible completion, and confirmed permanent deletion.
- PRD-FR-005 — Case-insensitive title substring search combined with status and priority restrictions.
- PRD-FR-006 — Distinguishable load and write failures, actionable retries, and preserved form input.
- PRD-NFR-001 — Deny unauthenticated and cross-account access on every task read and write.
- PRD-NFR-002 — Keep core journeys usable on mobile and desktop and operable by keyboard.
- CON-001, CON-002, CON-003 — Two feature specs, existing company accounts, and no identified fixed delivery, budget, platform, or specific compliance constraint.
- KPI-001 — Support comparable before-and-after task-finding tests. Capture baseline timing and agree on the improvement target before app testing; API latency is a separate measure.

## 3. Architecture Principles

1. Keep the first release operable as one application; add infrastructure only when a verified need justifies it.
2. Enforce privacy at the server boundary; browser controls are not authorization controls.
3. Reuse established repository and platform patterns where appropriate.
4. Keep presentation, orchestration, domain, integration, and persistence concerns separated.

## 4. System Context

### 4.1 Actors

- **Staff member** — Signs in and manages or searches their own task list from a desktop or mobile browser.
- **Company IT** — Confirms the identity provider, enables integration and test access, and triggers app-side revocation during offboarding.
- **Data owner** — Sets task retention after account disablement and approves how deletion is handled through backup expiry and recovery.
- **App support owner** — Responds to alerts and runs deployment, rollback, and recovery procedures; assignee TBD (ARC-OQ-008).

### 4.2 External Systems

| ID | System | Purpose | Interface | Owner |
|---|---|---|---|---|
| EXT-001 | Company identity provider; provider and tenant TBD (ARC-OQ-001) | Authenticate eligible company accounts | OIDC browser redirect and HTTPS token exchange (provisional) | Company IT |
| EXT-002 | Managed application platform; vendor TBD (ARC-OQ-002) | Serve the application and provide managed logs, metrics, and uptime probes | Platform deployment, configuration, and monitoring interfaces | Platform vendor operates the service; app support owns application configuration (assumption) |
| EXT-003 | Managed PostgreSQL; vendor TBD (ARC-OQ-002) | Durable application storage and database recovery | PostgreSQL over TLS; managed backup and restore interfaces | Database vendor operates the service; app support owns schema and recovery procedures (assumption) |

## 5. Technology Stack

| Layer | Technology | Version/Constraint | Rationale |
|---|---|---|---|
| Frontend | React | Supported version and build tooling TBD (ARC-OQ-003) | Responsive forms, list states, search, and filters in a single browser UI. |
| Backend | FastAPI on Python | Supported runtime and framework versions TBD (ARC-OQ-003) | Centralizes typed request validation, session checks, and task operations. |
| Data | PostgreSQL | Managed; engine version TBD (ARC-OQ-003) | Supports durable cross-device reads, owner-scoped queries, constraints, and transactional writes. |
| Hosting | Managed application platform and managed PostgreSQL | One public HTTPS origin; provider and region TBD (ARC-OQ-002) | Simplifies browser session handling and reduces infrastructure maintenance. |

## 6. Logical Architecture

### 6.1 Components

#### COMP-001 — React Web UI

- **Responsibility:** Render the responsive task list, forms, confirmation, search and filters, and distinct loading, empty, no-match, and error states. Preserve create or edit input on failure.
- **Inputs:** Staff interactions; task and error responses; authentication state.
- **Outputs:** Same-origin API requests and accessible user feedback.
- **Dependencies:** COMP-002 and COMP-003.
- **Repository Area:** `TBD` (ARC-OQ-003).

#### COMP-002 — FastAPI Task Service

- **Responsibility:** Validate inputs, enforce authorized task actions, and execute owner-scoped task reads and writes. Apply search and filters in PostgreSQL.
- **Inputs:** Authenticated task requests; verified session principal; task fields or search criteria.
- **Outputs:** Owner-scoped task data and empty-state metadata, mutation results, or sanitized errors.
- **Dependencies:** COMP-003 and COMP-004.
- **Repository Area:** `TBD` (ARC-OQ-003).

#### COMP-003 — FastAPI Identity, Session, and Offboarding Module

- **Responsibility:** Integrate with EXT-001, manage browser sessions, and provide a privileged operational path for account revocation and retention processing.
- **Inputs:** Sign-in callbacks, session cookies, authorized offboarding requests, and scheduled retention runs.
- **Outputs:** Verified app principals or denials, session invalidation, and security audit events.
- **Dependencies:** EXT-001, COMP-004, and EXT-002.
- **Repository Area:** `TBD` (ARC-OQ-003).

#### COMP-004 — PostgreSQL Persistence

- **Responsibility:** Store tasks, app principal mappings, and revocable sessions; enforce relational constraints and support transactional writes.
- **Inputs:** Parameterized, owner-scoped task queries and authorized identity lifecycle operations.
- **Outputs:** Committed writes, authorized records, and query results.
- **Dependencies:** EXT-003.
- **Repository Area:** `TBD` for persistence and migrations (ARC-OQ-003).

### 6.2 Data Flow

1. Staff start sign-in in React. FastAPI redirects the browser to the configured company identity provider, validates the OIDC callback, resolves the app principal, and issues a session cookie only if access is allowed.
2. React sends task requests to FastAPI under the same origin. FastAPI checks the session and account state, derives the owner from the verified principal, and validates the request. The browser does not supply an authoritative owner ID.
3. A list request applies title, status, and priority predicates together inside the owner's task scope. The response distinguishes zero owned tasks from zero matches without exposing counts or data for any other account. The initial view has no title query, All statuses, and no priority restriction, following PRD assumption ASM-001.
4. FastAPI commits a valid write before reporting success. React refreshes the current results so completed, reopened, or deleted tasks appear only where they belong. On failure, React does not present the attempted change as saved. Another device sees committed data when its owner next opens or reloads the list; live push synchronization is not part of this design.
5. Company IT triggers app-side revocation as part of its offboarding checklist. The app marks the principal disabled, revokes sessions, blocks new sessions, and records when retention starts. An operational purge removes eligible tasks after the data owner's retention period.

## 7. Architecture Decisions

### ARD-DEC-001 — One Managed Full-Stack Application

- **Status:** Accepted
- **Related Requirements:** PRD-FR-001, PRD-NFR-002

**Decision**

Deploy React and FastAPI as one full-stack application under a single public origin on a managed application platform. Use managed PostgreSQL for durable storage.

**Rationale**

The two-feature scope does not require independently deployed services. A shared origin simplifies browser sessions, while managed services reduce the small team's operating burden.

**Consequences**

- The frontend and backend share a release artifact and rollback boundary. Platform and database vendor selection remain open.

**Alternatives Considered**

- Separately hosted frontend and API: more deployment and cross-origin coordination without an identified need.
- Company-managed infrastructure: more patching, backup, and recovery responsibility for the company.

### ARD-DEC-002 — Company Sign-In With Server-Side Sessions

- **Status:** Accepted; OIDC is provisional pending ARC-OQ-001.
- **Related Requirements:** PRD-FR-001, PRD-NFR-001

**Decision**

Use OIDC as the provisional company identity integration. Authenticate browser requests with a Secure, HttpOnly session cookie and keep identity-provider tokens server-side. Company IT triggers app-side session revocation and retention through its offboarding checklist.

**Rationale**

Staff reuse company accounts, and the app can block access without waiting for a browser-held token to expire or relying on an unverified provider lifecycle event.

**Consequences**

- Offboarding depends on company IT completing the app-side checklist step. The app must check current account status alongside session validity.

**Alternatives Considered**

- SAML as the provisional interface: not selected while company IT verifies OIDC support.
- Browser-held bearer tokens: not selected because provider tokens can remain on the server.
- Provider lifecycle events or periodic account checks: not selected because support and detection behavior are not established.

### ARD-DEC-003 — Owner-Scoped Search, Filters, and Writes

- **Status:** Accepted
- **Related Requirements:** PRD-FR-002, PRD-FR-003, PRD-FR-004, PRD-FR-005, PRD-FR-006, PRD-NFR-001

**Decision**

Scope every read and change to the authenticated owner in FastAPI and PostgreSQL. Use a case-insensitive, literal title substring match AND the selected status AND the selected priority. All statuses, no priority restriction, and an empty query each remove only their own restriction. Prove the owner-scoped query meets the launch workload before adding a specialized search index.

**Rationale**

One authoritative query path preserves privacy and consistent results without downloading the full list or introducing a separate search service.

**Consequences**

- Empty-state metadata must use the same owner scope. Test common and no-match queries with representative per-user list sizes.

**Alternatives Considered**

- Browser-side filtering: rejected because it requires sending the full list even when the user wants only a subset.

### ARD-DEC-004 — Confidential Data and Retention-Based Offboarding

- **Status:** Accepted
- **Related Requirements:** PRD-FR-004, PRD-NFR-001

**Decision**

Treat task titles and descriptions as Confidential and exclude them from logs and telemetry. Block access when IT triggers offboarding and delete remaining tasks after the data owner's retention period. Audit sign-in outcomes, access denials, and revocation and retention actions without logging task content. Do not audit routine task changes.

**Rationale**

Private tasks can contain sensitive company information. Security events need an audit trail, but that trail does not need task content or routine changes.

**Consequences**

- Release readiness depends on a retention policy and a recovery procedure that does not restore access or republish deleted data (ARC-OQ-004).

**Alternatives Considered**

- Immediate task deletion at offboarding or indefinite retention pending manual approval: neither matches the chosen retention policy.
- Auditing every task change: unnecessary for the agreed security trail.

### ARD-DEC-005 — Gated Releases and Application Rollback

- **Status:** Accepted
- **Related Requirements:** PRD-FR-006, PRD-NFR-001, PRD-NFR-002

**Decision**

Require CI checks, separate staging, and approval before promoting the same build to production. Use version-controlled infrastructure as code. Keep schema changes compatible with the previous build; redeploy that build to roll back the application, fix schema issues forward, and reserve database restore for data loss or corruption.

**Rationale**

Staging verifies the build before promotion. Compatible schema changes let operators recover application service without reverting valid staff writes.

**Consequences**

- Review migrations for backward compatibility. Defer destructive schema cleanup until the prior build no longer needs the affected schema.

**Alternatives Considered**

- Direct or automatic production deployment: rejected in favor of staging verification and explicit approval.
- Fix-forward-only releases with schema changes: rejected as the default because compatibility preserves the option to redeploy the previous build.

### ARD-DEC-006 — Verify Operational Targets Before Launch

- **Status:** Accepted
- **Related Requirements:** PRD-FR-001, PRD-FR-005, PRD-FR-006

**Decision**

Set availability, task-list latency, and recovery targets from expected staff usage and tolerable downtime and data loss. Validate them before launch using load tests, uptime probes, and a restore drill. Use managed-platform logs and metrics, request IDs, and alert routing to app support. Defer distributed tracing.

**Rationale**

The team can verify launch readiness without adding a separate monitoring stack or setting unsupported target values.

**Consequences**

- Target values and test conditions are launch decisions, not defaults (ARC-OQ-005).

**Alternatives Considered**

- Setting targets only after the pilot or adding distributed tracing immediately: neither matches the agreed launch verification and operational scope.

## 8. API and Integration Architecture

### ARD-API-001 — Company Sign-In and Browser Session

- **Type:** REST (HTTPS browser endpoints and OIDC integration)
- **Operation/Topic:** `GET /auth/sign-in`, `GET /auth/callback`, `POST /auth/sign-out` (proposed routes; assumption)
- **Provider:** COMP-003; EXT-001 supplies OIDC identity endpoints.
- **Consumers:** COMP-001 and the staff browser.
- **Authentication:** Provisional OIDC authorization code flow with PKCE; app session cookie after callback validation (assumption for flow details).
- **Versioning:** Same-build browser contract; use the provider's registered callback and discovery configuration (assumption).

**Request/Input Contract**

Accept a provider callback only for a tracked sign-in attempt. Validate issuer, audience, signature, expiry, state, and nonce using a maintained library; map the verified issuer and subject to the app principal. Tenant eligibility and provider-specific claim rules are TBD (ARC-OQ-001).

**Response/Output Contract**

On successful validation for an eligible, enabled account, issue a fresh session cookie and redirect to the private list. Sign-out invalidates the app session and clears the cookie. Provider tokens are never returned to React.

**Error Handling**

Invalid, expired, disabled-account, or failed provider callbacks produce a safe sign-in error and a fresh sign-in path; no task data is returned. Do not retry a consumed authorization code.

### ARD-API-002 — Private Task List and Mutations

- **Type:** REST
- **Operation/Topic:** `GET /api/tasks`, `POST /api/tasks`, `PATCH /api/tasks/{task_id}`, `DELETE /api/tasks/{task_id}` (proposed routes; assumption)
- **Provider:** COMP-002.
- **Consumers:** COMP-001.
- **Authentication:** Valid app session for every request and CSRF protection for mutations.
- **Versioning:** Internal same-build API documented in FastAPI's OpenAPI contract; coordinate browser and API changes (assumption).

**Request/Input Contract**

List accepts an optional title query, status (`All`, `Active`, `Completed`), and optional priority (`Low`, `Medium`, `High`). Create requires a nonblank title, defaults to Medium priority and Active status, and accepts optional description and due date. Edit can change supplied fields, clear optional fields, or explicitly set status to complete or reopen; omitted fields remain unchanged. Validate supplied due dates as calendar dates and permit past dates under PRD assumption ASM-002. Delete is called only after explicit UI confirmation. FastAPI rejects unsupported values and derives ownership from the authenticated principal.

**Response/Output Contract**

Return matching owned tasks and an owner-scoped indication of whether any tasks exist before filtering. Successful mutations return the persisted result or a deletion acknowledgement. Errors identify the invalid field or failed action and may include a request ID; they do not echo confidential inputs.

**Error Handling**

Treat signed-out requests as unauthenticated and give indistinguishable not-found responses for missing and non-owned task IDs. Distinguish validation, load, and mutation failures from empty results. Preserve form values and allow safe retries. Use explicit desired status rather than toggles; reconcile ambiguous delete outcomes by re-reading the list. For create, retain one idempotency key per submission and reuse it if the outcome is uncertain (assumption; retry contract in ARC-OQ-006).

### ARD-API-003 — IT Offboarding and Retention Operations

- **Type:** REST (proposed restricted operational interface; assumption)
- **Operation/Topic:** `POST /ops/accounts/{principal_id}/revoke` (proposed route; assumption)
- **Provider:** COMP-003.
- **Consumers:** Authorized company IT operators; a scheduled app task performs eligible purges.
- **Authentication:** Privileged operator access separate from ordinary staff permissions; exact mechanism TBD (ARC-OQ-004).
- **Versioning:** Internal operational contract maintained with the offboarding runbook (assumption).

**Request/Input Contract**

Accept a stable app principal identifier. Verify operator privileges and resolve the identity unambiguously before mutating account state. Do not accept task content.

**Response/Output Contract**

Confirm the recorded revocation or report failure. Invalidate active sessions and record the original revocation time used to determine purge eligibility. Report purge outcomes without exposing task content.

**Error Handling**

A repeated revocation must not restart retention. Report failed revocations or purges to support, and make retries safe. Recheck eligibility before deleting tasks; do not report successful deletion until it commits.

## 9. Data Architecture

### DATA-001 — Task

- **Purpose:** Stores the title, optional description, priority, optional date-only due date, and status of each private task.
- **System of Record:** PostgreSQL.
- **Classification:** Confidential. Title and description are explicitly Confidential; applying the same handling to the full task record is an assumption.
- **Retention:** Keep tasks while the user owns them unless permanently deleted. After offboarding, delete remaining tasks after the data owner's retention period. Backup lifetime and restore handling are TBD (ARC-OQ-004).
- **Key Relationships:** Each task has one app principal owner. Task ID is stable; database constraints enforce owner references and allowed priority and status values.

### DATA-002 — App Principal and Session

- **Purpose:** Map a verified company identity to an app owner, track enabled or disabled state, and support revocable sessions and the offboarding clock.
- **System of Record:** EXT-001 for company identity; PostgreSQL for the app mapping, access state, and sessions (assumption for session storage).
- **Classification:** Confidential (assumption).
- **Retention:** Invalidate sessions at sign-out, expiry, or revocation. Expiry, revoked session cleanup, and disabled-principal retention are TBD (ARC-OQ-004 and ARC-OQ-006).
- **Key Relationships:** A stable verified issuer-and-subject pair maps to one app principal; the principal can own multiple tasks and sessions.

### DATA-003 — Security Audit Event

- **Purpose:** Record sign-in outcomes, access denials, IT-triggered revocation, and retention actions without task content.
- **System of Record:** Access-restricted managed-platform logging (assumption).
- **Classification:** Confidential (assumption).
- **Retention:** TBD (ARC-OQ-004).
- **Key Relationships:** Correlate by request ID and minimal actor or principal references when available. Do not include provider tokens, session secrets, or task text.

### Data Migration

- **Required:** No.
- **Approach:** Staff manually recreate only tasks they still need. No import, synchronization, or automated migration from current tools. Deployment-time database schema migrations are separate from product data migration.

## 10. Security Architecture

### ARD-SEC-001 — Authenticate and Enforce Ownership on the Server

- **Related Requirements:** PRD-FR-001, PRD-NFR-001

The implementation must:

- Validate the company identity, check the app session and current account state, and derive ownership on the server for every task operation.
- Scope every task query and write by the verified owner, including direct lookup by ID, search, empty-state checks, status transitions, and deletion.
- Protect session-backed mutations against CSRF, invalidate revoked sessions, and reject requests authorized after revocation.

The implementation must not:

- Trust a browser-supplied owner, expose whether another account's task exists, or place identity-provider tokens in browser storage.

### ARD-SEC-002 — Protect Confidential Data and the Security Trail

- **Related Requirements:** PRD-FR-004, PRD-FR-005, PRD-FR-006, PRD-NFR-001

The implementation must:

- Restrict operator privileges and audit access; redact at the point of collection, including managed access logs, error collectors, and database diagnostics.
- Limit retention processing to accounts eligible under the data owner's policy. Verify that recovered data does not restore revoked access or republish tasks already deleted under the applicable policy.

The implementation must not:

- Record task titles, descriptions, raw search text, task payloads, credentials, provider tokens, or session secrets in logs, audit events, or telemetry. Do not emit routine task changes as security audit events.

### Security Controls

- **Authentication:** Provisional OIDC; Secure, HttpOnly session cookie with an appropriate SameSite policy, session rotation at sign-in, server-side expiry and revocation, and no shared caching of private responses. Session policy details are TBD (ARC-OQ-006).
- **Authorization:** Deny by default; enforce owner predicates and separate company IT privileges from staff access. Limit database and platform identities to their operational responsibilities.
- **Secrets Management:** Use the managed platform's secret facility or an integrated secret manager (assumption). Keep provider credentials, database credentials, and session secrets out of source, browser builds, and logs. Rotation details are TBD (ARC-OQ-002 and ARC-OQ-006).
- **Encryption:** Require HTTPS for browser and identity traffic, TLS for database connections, and managed encryption at rest for database data and backups (assumption; verify provider capabilities in ARC-OQ-002).
- **Audit Logging:** Record the agreed event types with minimal actor or principal reference, timestamp, outcome, and request ID when available; restrict access and apply the agreed retention policy.
- **Dependency/CVE Scanning:** Scan frontend and backend dependencies; High and Critical findings block promotion (ARD-SEC-003).
- **SBOM:** Publish an SBOM for each release build and retain its association with the promoted artifact (ARD-SEC-003).

### ARD-SEC-003 — Release Supply-Chain Gate

- **Related Requirements:** PRD-NFR-001

The implementation must:

- Block promotion when dependency scanning reports a High or Critical finding and publish an SBOM for the release build.

The implementation must not:

- Promote an artifact that has not passed the dependency gate or lacks its associated SBOM.

No specific compliance regime has been identified in the approved PRD. These controls protect the agreed confidentiality and access requirements; they do not claim regulatory certification.

## 11. Reliability, Performance, and Scalability

### ARD-OPS-001 — Availability

- **Target:** TBD (ARC-OQ-005). Define a minimum percentage of successful service probes over a stated measurement window, with an agreed observation point and probe success criteria.
- **Validation Method:** Run managed uptime probes before launch against a non-sensitive health endpoint. Verify a service failure is detected and the alert reaches the app support owner; compare the measured result to the agreed target.

### ARD-OPS-002 — Task-List Response Time

- **Target:** TBD (ARC-OQ-005). Set a maximum latency at an agreed percentile for authenticated list and search requests at agreed concurrency and per-user task volume. Define where latency is measured.
- **Validation Method:** Load-test unfiltered lists, combined filters, and substring searches with hits and misses against representative staging data. Measure latency and error rate, inspect slow queries, and compare against the approved target and workload.

### ARD-OPS-003 — Database Recovery

- **Target:** TBD (ARC-OQ-005). Set maximum tolerable data loss (RPO) and maximum time to restore usable service (RTO).
- **Validation Method:** Restore a managed backup into an isolated environment. Measure elapsed recovery time and recoverable data age. Verify ownership, revocation, and deletion handling before making restored data available.

Scale the application and database using measured load. Adopt additional query indexes or result pagination only if warranted by the expected workload; release sizing and pagination are open (ARC-OQ-005 and ARC-OQ-006).

## 12. Observability

- **Logging:** Use managed-platform structured logs. Capture sanitized route names, status, latency, and request IDs for diagnosis. Keep security audit access restricted.
- **Metrics:** Track uptime-probe success, request latency, error rate, database health, and offboarding or purge failures without task data or per-user labels.
- **Tracing:** Correlate requests by ID across application logs. Defer distributed tracing for the first release.
- **Alerting:** Route service, database, and purge failures to the app support owner. Set thresholds and verify routing before release (ARC-OQ-005 and ARC-OQ-008).
- **Sensitive Data Restrictions:** Do not log raw request URLs that contain search text, task payloads, or secrets. Use route templates and redacted error fields. Verify that platform access logging and database diagnostics follow the same rules (ARD-SEC-002).

## 13. Deployment Architecture

- **Environments:** Development and CI test environments, plus separate staging and production. Staging uses isolated data, secrets, and identity configuration; use test accounts and synthetic task data (assumption).
- **Deployment Model:** One managed React/FastAPI application behind a public HTTPS origin. FastAPI connects to managed PostgreSQL over a restricted network path (assumption; verify with chosen platform).
- **CI/CD:** Run build, lint, tests, critical-workflow checks, dependency scans, and SBOM generation. Deploy the passing build to staging, verify it, and require approval to promote that same build to production.
- **Configuration Management:** Version nonsecret configuration. Inject environment-specific secrets at deploy or runtime and keep them out of frontend artifacts.
- **Rollback:** Redeploy the previous application build against a compatible schema. Fix schema issues forward; reserve database restore for data loss or corruption. Rehearse both application rollback and the separate restore path before launch.
- **Infrastructure as Code:** Version application platform, database, networking, and monitoring definitions. Select tooling after provider selection (ARC-OQ-002).

## 14. Testing Architecture

Required test levels:

- **Unit tests:** Required title, optional fields, valid and invalid dates, priorities, query semantics, status transitions, and form error behavior.
- **Integration tests:** PostgreSQL persistence, owner-scoped queries and writes, combined filters, distinct empty states, revocation, purge eligibility, retry behavior, and migration compatibility with the prior build.
- **Contract tests:** Validate the React/FastAPI OpenAPI contract and OIDC assumptions against the company test tenant. Verify callback failures and sanitized API errors.
- **End-to-end tests:** Use two company test accounts to verify private access, cross-device persistence, task actions, delete confirmation, search and filters, and retry behavior. Exercise mobile and desktop layouts and keyboard navigation, focus, and labels. Browser and viewport matrix TBD (ARC-OQ-007).
- **Security tests:** Verify signed-out denial, cross-owner denial for list and direct task operations, CSRF protection, revocation of existing sessions, and absence of confidential content from logs and error responses.
- **Performance tests:** Run the representative workload for ARD-OPS-002 and verify uptime measurement and the restore drill for ARD-OPS-001 and ARD-OPS-003.

Minimum quality expectations:

- **Coverage Threshold:** Required automated coverage of critical workflows, not a numeric code-coverage gate. Map each critical workflow above to a passing CI or staging acceptance check before promotion.
- **Blocking Security Severity:** High and Critical dependency findings block promotion; publish a release SBOM.
- **Required Build/Lint Checks:** React production build, backend build or packaging validation, frontend and backend lint, and both test suites. Exact tooling and commands are TBD (ARC-OQ-003).

## 15. Architecture Constraints

- ARC-CON-001 — Deliver only FEAT-001 and FEAT-002 as a responsive web application. No shared lists, assignments, reminders, recurring tasks, reporting, or automated migration (CON-001).
- ARC-CON-002 — Use existing company accounts and private task ownership. Provider confirmation and test-tenant access are integration dependencies (CON-002, DEP-001).
- ARC-CON-003 — Use one React/FastAPI application under one public origin and managed PostgreSQL (ARD-DEC-001).
- ARC-CON-004 — No fixed deadline, budget, mandated hosting vendor, or specific compliance framework has been identified (CON-003). Apply the agreed confidentiality, access, audit, and retention controls (ARD-DEC-004).
- ARC-CON-005 — Preserve compatibility with the prior application build for production schema changes; gate promotion through separate staging and approval (ARD-DEC-005).

## 16. Risks and Trade-offs

| ID | Risk/Trade-off | Impact | Mitigation |
|---|---|---|---|
| ARC-RISK-001 | The unknown identity provider may not support the assumed OIDC, tenant, or account claim setup. | Sign-in integration and acceptance may be delayed. | Company IT confirms provider support and supplies a test tenant before integration; revisit the decision if OIDC is unavailable. |
| ARC-RISK-002 | App revocation depends on the IT offboarding checklist. | A missed step can leave an app session usable after company account disablement. | Assign an IT owner, require recorded completion of app revocation, and drill with an already signed-in test user. |
| ARC-RISK-003 | Backups may contain tasks deleted from the live database and older account state. | A restore could re-expose deleted data or revoked access. | Agree on backup expiry and restore reconciliation; keep restored data isolated until checks pass. |
| ARC-RISK-004 | Title substring matching can slow down as individual lists grow. | Search could miss the launch latency target. | Measure representative per-owner query plans and latency before selecting specialized indexing or pagination. |
| ARC-RISK-005 | Backward-compatible migrations can postpone schema cleanup. | Temporary schema duplication increases maintenance. | Plan additive changes first and schedule cleanup after rollback compatibility is no longer needed. |

## 17. Open Architecture Questions

Owners below are proposed roles (assumption); individual assignees and dates remain TBD.

| ID | Question | Owner | Status | Decision/Due Date |
|---|---|---|---|---|
| ARC-OQ-001 | Which provider and tenant are authoritative, does OIDC meet the integration needs, which claims prove staff eligibility, and who enables test-tenant access? | Company IT | Open | TBD; before identity integration |
| ARC-OQ-002 | Which managed platform, PostgreSQL service, region, network and encryption capabilities, secrets facility, and IaC tool will be used? | Engineering Lead | Open | TBD; before infrastructure provisioning |
| ARC-OQ-003 | Which supported React, Python/FastAPI, and PostgreSQL versions, repository paths, and build, test, and lint tools will the team use? | Engineering Lead | Open | TBD; before implementation setup |
| ARC-OQ-004 | What are the task, principal, audit, and backup retention periods? What restricted IT access, purge scheduling, and restore reconciliation will enforce offboarding and deletion? The restricted REST operation and managed audit store are assumptions. | Data Owner with Company IT and Security Reviewer | Open | TBD; before production readiness testing |
| ARC-OQ-005 | What usage profile, probe criteria and window, task-list percentile and latency, RPO, and RTO will serve as release targets? | Engineering Lead with app support owner | Open | TBD; before launch validation |
| ARC-OQ-006 | What are the final route and payload contracts, create retry key lifetime, query limits or pagination policy, session expiry and storage policy, CSRF settings, and secret rotation procedures? Proposed routes, PostgreSQL sessions, and idempotency keys are assumptions. | Engineering Lead with Security Reviewer | Open | TBD; before implementing the affected contracts |
| ARC-OQ-007 | Which browsers and viewport sizes are required for acceptance, and how will staging checks align with the rollout and KPI-001 comparison? The timing baseline and improvement target remain PRD decisions. | Product Owner with Engineering Lead | Open | TBD; before acceptance testing |
| ARC-OQ-008 | Who owns app support, alert response and escalation, and production promotion approval? | Engineering Lead | Open | TBD; before staging-to-production rehearsal |
| ARC-OQ-009 | Who owns and contributes to the ARD, what version and update date will be recorded, and who will sign each approval? | Solution Architect | Open | TBD; at document review |

## 18. Feature Mapping

| Feature | Relevant Components | Decision IDs | Interface IDs | Security IDs |
|---|---|---|---|---|
| FEAT-001 — Task Management | COMP-001, COMP-002, COMP-003, COMP-004 | ARD-DEC-001, ARD-DEC-002, ARD-DEC-003, ARD-DEC-004, ARD-DEC-005, ARD-DEC-006 | ARD-API-001, ARD-API-002, ARD-API-003 | ARD-SEC-001, ARD-SEC-002, ARD-SEC-003 |
| FEAT-002 — Search & Filter | COMP-001, COMP-002, COMP-003, COMP-004 | ARD-DEC-001, ARD-DEC-002, ARD-DEC-003, ARD-DEC-004, ARD-DEC-005, ARD-DEC-006 | ARD-API-001, ARD-API-002 | ARD-SEC-001, ARD-SEC-002, ARD-SEC-003 |

## 19. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Solution Architect | TBD (ARC-OQ-009) | Pending | TBD (ARC-OQ-009) |
| Security Reviewer | TBD (ARC-OQ-009) | Pending | TBD (ARC-OQ-009) |
| Engineering Lead | TBD (ARC-OQ-009) | Pending | TBD (ARC-OQ-009) |