# CI and promotion gates

The CI provider, artifact registry, and supported release toolchain have not been
approved (ARC-OQ-002/003). Put the selected CI definitions here, except for any
entry point the CI provider requires elsewhere. This document defines the gate
contract; it does not enable deployments or record a passing release.

## Required checks for a candidate

| Gate | Required check and evidence |
| --- | --- |
| React production build | In `frontend/`: `npm ci`, then `npm run build`. Preserve `frontend/dist/` from this run. |
| Backend packaging | In `backend/`: `python -m pip install -r requirements.txt`, then `python -m pip wheel --no-deps --wheel-dir dist .`; retain the package check result. |
| Frontend lint and tests | In `frontend/`: `npm run lint` and `npm test -- --ci`. Retain separate results. |
| Backend lint and tests | In `backend/`: `ruff check .` and `pytest`. Retain separate results. |
| Migration and smoke | Run `python -m app.migrate upgrade head --sql` and `python -m app.migrate upgrade head` from `backend/`, pointing the online job at disposable PostgreSQL. Verify `/` serves the built React shell and `/health` reports liveness. On schema changes, also verify the previous build and the candidate against the migrated schema. |
| Dependency scans | Scan resolved frontend and backend dependencies separately, including the versions packaged for deployment. High or Critical findings in either scan block. Missing, skipped, or failed scans also block. Record scanner version, advisory data timestamp, and scan reports. |
| Published SBOM | Generate and publish a release SBOM from the dependencies resolved for the actual frontend build and backend runtime. Record the SBOM's own digest and location against the release artifact digest; missing or mismatched publication blocks. |

Build from a clean source revision. Capture the resolved backend runtime dependencies
and deploy that same resolution; do not let either environment resolve new versions
from the scaffold's version ranges. Package the built frontend, backend runtime
and migrations with their [documented layout](../README.md#local-build-and-run).
Publish an immutable candidate and record source revision, CI run, artifact digest,
and build inputs. Keep credentials out of build inputs and artifacts. Bind all gate
results to that run and digest. Do not grant production deployment credentials to
untrusted changes or ordinary build jobs.

## Critical workflow map

| Scope | Required automated evidence | Current state |
| --- | --- | --- |
| Scaffold | Shell and health contracts; disposable PostgreSQL migration and, when applicable, prior-build compatibility. | Shell, health, and migration unit tests exist; record deployed and disposable-database results separately. |
| FEAT-001 | Test-tenant sign-in and failure handling; signed-out and cross-owner denial for reads and writes; CSRF; task lifecycle and cross-device persistence; delete confirmation, retry, and sanitized errors; revocation, purge eligibility, and restore reconciliation. | Pending feature and staging checks. |
| FEAT-002 | Owner-scoped search, combined filters, no-tasks vs. no-match states, failure/retry, keyboard and responsive checks, and representative staging list workload. | Pending feature and staging checks. |

Map each workflow to a named CI job or automated staging check with a report as it
lands. For a production release, an unmapped or non-passing critical workflow is
a blocker; scaffold-only checks cannot stand in for feature checks. There is no
numerical coverage threshold.

## Promotion and evidence

**AC-003: Blocked — no executable protected promotion gate or rehearsal
evidence.** The Engineering Lead must confirm the CI provider, deployment and
artifact tooling, and designated approver (ARC-OQ-002/003/008) before enabling
the gate. Until then, production promotion is not authorized. This policy and
the expected outcomes below are not release evidence.

1. Require all pre-staging checks and the published SBOM before deploying the
   candidate to isolated staging by digest. Verify the deployed digest, smoke,
   feature, and operational results there.
2. Require explicit approval from the designated production approver in a
   protected deployment gate, scoped to the exact staged digest and its passing
   evidence. Missing, stale, or unauthorized approval does not permit deployment.
3. Recheck the gate results and digest at deployment. Promote the existing
   candidate without rebuilding, retagging a different artifact, or resolving
   dependencies again. Record the live digest and compare it to the staged digest.

Once the decisions are recorded, implement the gate in the selected CI and
deployment tooling. Exercise it in a protected rehearsal environment with the
production gate policy and no live production traffic. Capture a run for each
scenario below with the candidate digest, gate decision, and deployment audit
record. For denials, verify from the deployment audit that deployment never
starts, not merely that a job reports failure. Keep AC-003 blocked until the
denial evidence is retained and an authorized promotion records matching
staged and promoted digests.

| Rehearsal | Expected evidence (not yet collected) |
| --- | --- |
| Fail or omit a required build, lint, test, critical workflow, or staging check | Required gate identifies the failure or omission; promotion denied. |
| Feed a controlled High or Critical finding (exercise each dependency scanner) or simulate a missing scan | Dependency gate denies promotion; retain both scan statuses. |
| Omit the SBOM or reference one belonging to a different candidate | SBOM gate denies promotion. |
| Omit approval, try an unauthorized approver, or request a different digest after approval | Protected approval or digest gate denies promotion. |
| Pass all gates, stage candidate, and approve that digest | Record staging and production-equivalent deployed digests, approval actor and UTC time, SBOM reference, and deployment receipt; both digests match. |

Store evidence in the chosen access-controlled CI/deployment evidence store,
not in the repository. See the [runbook](../docs/release-and-recovery.md) for
release blockers and recovery gates.
