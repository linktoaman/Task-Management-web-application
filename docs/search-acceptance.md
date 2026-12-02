# Search and filter release acceptance

**FEAT-002 / TASK-003.** This document maps required evidence; it is not a
passing release report. Retain results in restricted CI or staging evidence
storage with the exact candidate digest. Use synthetic data for technical
checks and do not retain task text, credentials, raw queries or unredacted
browser network captures.

## AC-006: Critical workflow and confidentiality

Use the [CI candidate gates](../ci/README.md#required-checks-for-a-candidate)
and [promotion policy](../ci/README.md#promotion-and-evidence). These focused
commands supplement, not replace, the full candidate suite. The check names
below are stable evidence IDs, not wired jobs. CI wiring and disposable
database provisioning are pending CI provider approval (ARC-OQ-002/003).

| Required check | Workflow | Expected report |
| --- | --- | --- |
| CI `search-api-contract` | In `backend/`, run `pytest tests/test_task_search.py -k 'not postgres'`. Verify defaults and restrictions, sanitized validation and dependency errors, route-template logs, private cache headers, and OpenAPI fields, defaults, enum choices and list metadata. | Pytest result with named API contract and redaction cases. |
| CI `search-postgres` | In `backend/`, run `pytest tests/test_task_search.py::test_postgres_search_matches_and_counts` against disposable PostgreSQL. Verify case-insensitive literal title matching, independent and combined restrictions, owner-only rows and counts, and no tasks vs. no matches. | Pytest result showing the named case passed without skipping. |
| CI `search-ui-recovery` | In `frontend/`, run `npm test -- --ci --runInBand search-filters.test.jsx workspace.test.jsx`. Verify outgoing criteria, server-authoritative results, labels, focus, announcements, stale responses, sanitized errors, read-only retry and post-write refresh. DOM tests do not verify layout, native keyboard behavior or assistive-technology output. | Jest result with named workflow and recovery cases. |
| Staging `search-same-build-contract` | Generate OpenAPI from the staged build in isolation without enabling public docs. Verify default and cleared requests omit unrestricted parameters, selected `query`, `status` and `priority` match the schema, and the UI uses `tasks`, `has_tasks`, `total_count` and `matching_count`. Compare against ARC-OQ-006 approval, including limits and pagination. | Redacted same-digest request and response comparison against the schema. |
| Staging `search-confidentiality` | Use two authorized synthetic accounts and a signed-out session to check ownership, denial and private `no-store` responses at the edge and app. Use synthetic query markers on successful, invalid and controlled failure requests to check edge/proxy, server, app, database and enabled collector logs. Verify search text stays out of browser routes/history, storage and analytics. | Redaction checklist with request IDs where available, layers checked and any inaccessible layers. |
| Staging `search-browser-workflow` | Run the browser scenarios below on the approved matrix. | Scenario results by browser/device/viewport row, including keyboard, focus, labels, announcements and layout. |

For both `search-postgres` and the full backend pass-rate and coverage run,
set `TASK_TEST_DATABASE_URL` before starting pytest. Fail job setup if it is
missing. Inject it as a secret for a disposable PostgreSQL database with
schema creation privileges; the fixture applies the migrations and provisions
two principals. Never use a shared or production database. A successful pytest
exit with the PostgreSQL case skipped does not satisfy `search-postgres` or
substitute for the database-backed full-suite result.

### Browser scenarios

Run each scenario on the approved desktop/mobile browser, device and viewport
matrix (PRD OQ-004 / ARC-OQ-007), with the approved tenant and applicable
keyboard and assistive-technology configuration. Record candidate digest,
matrix row, scenario, expected and actual outcomes, and evidence link. The
matrix and execution evidence are pending; rollout and support follow PRD OQ-003.

1. **Literal search.** Open `/` with a seeded owned list. Search `pOrT` for
   `Update Report`, with a description-only decoy and another account's matching
   task. Try `%` and `_` separately using distinct literal titles. Verify rows
   and counts reflect only the current owned matches.
2. **Combine and clear.** Select `report`, Completed and High, including
   Active and Medium decoys in the seed. Clear each restriction separately,
   restoring the combined state between checks, then clear all. Verify
   controls, chips and results agree and focus returns to the matching
   control or to title after clearing all.
3. **Keyboard and layout.** Reach search and selects by Tab/Shift+Tab and use
   native keys to change values and activate clear/retry. Check visible focus,
   associated labels and accessible names. At narrow approved widths with
   long synthetic criteria, verify controls and chips wrap without clipping,
   overlap or horizontal overflow.
4. **Announcements and retry.** Delay a read and release it after a newer
   result. Verify only current results or errors appear. Check announcements
   for loading, counts, no matches, no tasks and errors. Retry retains criteria;
   clearing from no matches stays in the list. Failure must not look empty.
5. **Writes.** Create, edit, complete, reopen and delete synthetic tasks with
   criteria active. Verify rows and counts reflect the committed change and
   focus remains usable when a row disappears. Force a read failure after a
   successful write and verify retry reloads without repeating the write.

## AC-007: Staging workload and response time

**Staging `search-workload` is blocked: no approval or measurements.** Before
launch, the Engineering Lead and app support owner must record ARC-OQ-005
approval: representative per-user task volume and distributions, sessions and
concurrency, request mix, warm-up and sample window, timing observation point
and boundaries, latency percentile and threshold, and the definition and
disposition of errors and timeouts. Record the approval reference, staging
topology and candidate digest before collecting data.

Load-test authenticated synthetic accounts on the same staged build at the
approved volumes and concurrency. Report by shape and for the approved mix;
validate results and metadata so a fast but incorrect response is not a success.

| Workload shape | Latency at approved percentile | Errors / attempts and rate |
| --- | --- | --- |
| Unfiltered owned list | Not measured | Not measured |
| Combined status and priority restrictions | Not measured | Not measured |
| Title substring hit, including approved combined variants | Not measured | Not measured |
| Title substring miss, including approved combined variants | Not measured | Not measured |
| Approved overall mix | Not measured | Not measured |

Retain the UTC window, workload configuration and approval, observation point,
sample size, percentile value and units, error counts and rates (including
timeouts per protocol), and comparison to the approved target. Review slow
PostgreSQL plans on representative synthetic staging data for owner scoping,
row estimates vs. actuals, scans, filters and buffers. Record whether indexing
or pagination is justified. If changed, repeat the workload. Local smoke is
not staging performance evidence.

## KPI-001: Staff time to find a task

Run a separate Product Owner study under PRD OQ-002. Agree on the staff
sample, comparable prompt pairs, correctness check, start (receiving the task
prompt), stop (identifying the correct task), and handling of incorrect answers,
timeouts and interruptions. Time the current tools **before staff switch
tools**. Record the baseline and agree on the minimum improvement, aggregation
and final timing rules before testing the app. If timing rules change, regain
a comparable baseline before the switch. Repeat with comparable prompts under
the same protocol and compare the agreed aggregate to the approved minimum
improvement. Restrict access to de-identified evidence; API timing is not a proxy.

**Pending:** protocol approval, pre-switch baseline, minimum improvement and
app comparison. Without a comparable baseline, KPI-001 remains unverified.
