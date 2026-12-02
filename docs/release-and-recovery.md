# Release and recovery runbook

Status: **not validated for managed deployment**. Record signed decisions and
observations in the access-controlled release evidence store. A pending target,
missing measurement, unverified alert, or failed drill is not a pass.

## Readiness decisions

| Decision | Required before validation | State |
| --- | --- | --- |
| ARC-OQ-002/003 | Platform, region, network, secret facility, encryption verification, CI/IaC tooling, and supported runtime versions. See [infrastructure](../infra/README.md) and [CI](../ci/README.md). | Open |
| ARC-OQ-004 | Retention, backup expiry, purge and restore reconciliation policy with Data Owner, Company IT, and Security Reviewer. | Open |
| ARC-OQ-005 | Availability target, probe observation point, success criteria, cadence and measurement window; list latency bound, percentile, observation point, workload and error criteria; database and job alert thresholds; RPO and RTO. | Open |
| ARC-OQ-008 | Named app support owner, backup contact, alert destinations, escalation policy, and authorized production approver. | Open |
| Feature dependencies | FEAT-001 reconciliation checks, FEAT-002 representative list load evidence, and company test identity configuration. | Pending |

## Probes, metrics, and alert delivery

| Signal | Measurement and evidence |
| --- | --- |
| Availability | Probe `GET /health` from the approved observation point. Record the window, successful probes, total scheduled probes, and success percentage using the agreed missing-probe treatment. The endpoint reports process liveness only; use separate database health checks. Also smoke-check `/` after deploy. |
| Latency and error rate | Track duration distributions, request counts, and server errors by service, environment, and fixed route template. Report server errors divided by total requests over the approved window. For FEAT-002, record the agreed percentile and error rate with synthetic staging data, representative concurrency and task volume, and unfiltered lists, combined filters, and substring hits/misses. Compare measurements with approved bounds. |
| Database health | Use managed database availability and private connectivity checks separate from HTTP liveness. Retain aggregate availability and connectivity evidence, without SQL, parameters, or connection strings. |
| Offboarding and purge | Count aggregate successes and failures by operation and outcome once FEAT-001 is available. When scheduled purge is enabled, monitor missed runs as well as explicit failures. Do not treat missing job telemetry as success. |

Use bounded metric dimensions. Never use user IDs, request IDs, task identifiers,
raw paths, query strings, inputs or task content as metric labels. Keep diagnostics
on the [collection allowlist](../README.md#diagnostics-and-deployment-gates).

Route service, latency/error, database, and offboarding/purge alerts to the
designated app support owner; use the approved fallback and escalation policy
if there is no acknowledgment. Rehearse each signal in staging using controlled
failures or test events, not real account or task data. Record the rule and
threshold, trigger time, actual recipient and delivery time, acknowledgment,
escalation test outcome, and resolution. Confirm the fallback receives a test
escalation. A configured destination is not proof of delivery.

## Release and application rollback

1. Record the candidate digest, previous known-good digest, current/target schema
   revisions, and migration compatibility results for both builds. Follow the
   [CI gate and rehearsal matrix](../ci/README.md#promotion-and-evidence). Stop if
   any gate, approval, or applicable measurement is incomplete.
2. Stage by digest. Verify the built shell, health probe, separate database
   connectivity, critical workflows, encryption evidence, and alert delivery.
   Obtain approval scoped to that digest before promoting it unchanged.
3. For a bad application deploy without data loss, halt promotion and redeploy
   the previous known-good artifact by digest against the current compatible
   schema. Rehearse with the candidate schema in staging. Verify the live digest,
   shell, liveness, database health, and critical read/write operations before
   declaring service usable. Record the trigger, UTC start/end, affected schema
   revision, digest, probe results, and operator.
4. If the previous build is incompatible with the current schema, do not run a
   blind downgrade or restore the database to undo a routine deploy. Contain
   impact and fix the schema forward. Prefer additive migrations and defer
   destructive changes until the prior-build compatibility window is closed.

## Isolated database restore

Use restore only for confirmed data loss or corruption, or as an isolated drill.
Do not overwrite the live database during verification.

1. Record the UTC incident reference time (simulated for a drill), recovery start,
   selected backup and recovery point, compatible artifact digest, and operator.
   For a real incident, contain affected traffic and writes following the approved
   incident procedure before any cutover.
2. Restore into a fenced managed PostgreSQL target with verified at-rest
   encryption, restricted network access and credentials, and no user-facing
   traffic. Attach only the recovery app and authorized operators. Use synthetic
   fixtures in rehearsal and suppress external jobs and side effects until safe.
3. Follow the [offboarding reconciliation checklist](offboarding.md) against
   authoritative account and deletion records under ARC-OQ-004. Verify backup
   expiry, complete reconciliation coverage through the cutover fence, and
   restricted audit handling. Verify owner isolation, denial of restored and
   fresh sessions for revoked principals, and absence of previously deleted or
   purged tasks. Keep the target isolated if authoritative records, independent
   verification, or approved policy are unavailable.
4. Verify application and database health, compatible schema, and critical
   reads/writes. Record the latest verified recoverable data timestamp, when
   the reconciled service meets the agreed usability criteria, and the results.
   Calculate data age for RPO as incident reference time minus recoverable data
   timestamp; calculate elapsed recovery for RTO as usable-service time minus
   the agreed recovery clock start. Record the UTC timestamps, calculated values,
   approved limits, and pass/fail comparisons. Do not use job completion alone
   as the usable-service milestone.
5. Keep the drill isolated throughout. For a real incident, request explicit
   cutover authorization from incident and data owners only after reconciliation,
   security, and recovery gates pass. Prevent writes to the old target during
   cutover, recheck probes and alerts afterward, and handle the isolated target
   and evidence according to the retention policy.

Record an evidence link for each deploy, denial rehearsal, alert exercise,
rollback, and restore, with artifact and environment identifiers, UTC timestamps,
responsible roles, and measured outcomes. Do not attach confidential data or
credentials. No managed rehearsal, threshold comparison, or restore reconciliation
result is recorded yet.
