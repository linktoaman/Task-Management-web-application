# Search & Filter rehearsal

The FEAT-002 browser tests share the isolated HTTPS, PostgreSQL and company IdP setup in `task-rehearsal.md`. Use only dedicated synthetic accounts: the tests verify principal bindings before resetting owned tasks through the API. The local Vite and FastAPI servers do not have the company session or PostgreSQL setup, and the backend does not accept SQLite.

The same ignored `.tmp/task-rehearsal.cjs` adapter supplies the approved Chromium `viewports` and, for the scenarios that need them:

- `accessibilitySetup.approvalReference` and `verifyNoMatchFeedback(page)`, which must check feedback through the approved accessibility setup. The browser test independently exercises keyboard interactions, accessible names, live status and visible focus.
- `diagnostics.armNextStorageReadFailure(account, criteria)`, which arms one real, matching storage fault and returns an async restoration callback. `diagnostics.collect(requestIds)` returns `enabledLayers` and `{ layer, content }` captures from both correlated searches. Include every enabled layer; include an empty capture for a layer with no correlated entries. Do not replace the HTTP response or attach raw logs to the evidence. API traces contain synthetic data and still need restricted access.

FAC-006 validates external, approved evidence; a localhost run or Playwright browser click timing is not a substitute for either study. Follow `docs/search-acceptance.md` for the operator and staff protocols. Store only de-identified evidence in the ignored `.tmp/` directory:

- `search-workload-evidence.json`: `approval` records the configuration and thresholds, `run` identifies the actual candidate, UTC window and observed workload, and `results` contains `unfiltered`, `combined`, `common`, `no-match` and `overall`. Record `queryCases` using the seed workload shapes and report latency in milliseconds at the approved percentile on a 0–100 scale. Use `fac-006.spec.ts` for the checked fields.
- `search-staff-evidence.json`: record `approval`, `switchedAt`, the `baseline` and `app` phases under the shared protocol, and `comparison` from the separately documented study. Supply aggregate durations in milliseconds and use the approved improvement unit (`milliseconds`, `fraction` or `percent`). Include references, not staff identities or raw recordings.

Missing approval, adapter capabilities or evidence leaves the relevant scenarios blocked. No test substitutes an unapproved viewport, workload, threshold or baseline.
