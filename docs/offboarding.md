# IT offboarding and data recovery

**Deployment gate: ARC-OQ-004 is open.** Company IT, the Data Owner and the
Security Reviewer must approve the separate IT privilege and its verification,
purge cadence, task/principal/session and audit retention, backup expiry, and
the source of authoritative recovery records. Record approvals and effective
dates in the restricted release evidence store. No production values or
operator authentication mechanism are supplied by this application.

## IT checklist

1. Verify the offboarding request and the staff member's company identity in
   the approved IT system. Disable the company identity. Resolve the exact
   app principal UUID from the verified issuer and subject; stop on any
   mismatch. Do not use an email or display name as an account identifier.
2. An authorized IT operator invokes `POST /ops/accounts/{principal_id}/revoke`
   with no request body. The default app does not register this route. Only
   after approval, supply the separate verifier via
   `create_app(authorize_offboarding=...,
   offboarding_audit_writer=DatabaseAuditWriter())`. The verifier must check
   verified credentials and current revocation privilege. If browser
   credentials are used, it must also enforce approved CSRF protection.
   Ordinary app sessions are not IT
   authorization. Apply migration `003_offboarding_retention` first and grant
   database access only to the required operations and columns. Provisioning
   must not clear retention timestamps or re-enable revoked identities.
3. Record the confirmed `retention_started_at` and request correlation ID in
   the access-controlled IT case, not general logs. Verify in the approved test
   environment that a previously signed-in browser loses access and that a
   new callback cannot issue a session. If revocation fails, escalate to the
   support owner and retry with the same verified ID. Repeating a confirmed
   operation returns the original timestamp; it does not restart retention.

## Purge, alerts and restricted audit

- Once policy and cadence are approved, register a durable, supervised job to
  call `purge_eligible_tasks` with the approved positive task-retention
  interval and an explicit `audit_writer=DatabaseAuditWriter()`. There is no
  built-in schedule or default interval. Use a private least-privilege
  database connection. The job locks and rechecks disabled principals with
  a recorded start, deletes only their tasks and submission
  records, and reports the aggregate task count after commit. It does not
  delete principals or define their retention. Retry transient failures through
  the approved scheduler; a repeat cannot delete another owner's data.
- Route warnings from `app.auth.offboarding.support` to the designated support
  owner and alert separately on missed scheduled runs. Test delivery and
  escalation using the [release runbook](release-and-recovery.md). Do not
  forward exception bodies, request paths, or scheduler input values.
- Use `offboarding_audit` as the durable, restricted audit sink. Successful
  operations and their audit rows commit together; unavailable audit writes
  prevent the operation from committing. Do not grant public access. Grant the
  approved operator, purge and restore connections only `INSERT` on the audit
  table and only the operation-specific permissions they need elsewhere. Give
  audit readers separate read-only access and give only the approved retention
  job permission to delete expired rows. Enforce approved expiry on the table
  and any exports. Verify writes, rollback on sink failure, and denial for
  unauthorized readers before enabling operations. Events contain fixed names
  and outcomes, UTC timestamps, a generated HTTP correlation ID when available,
  and a committed aggregate purge count. No principal or task IDs, task content,
  credentials, tokens, or raw request/database inputs are recorded by the
  audit writer. Routine task changes are not audit events. Keep raw access logs
  and SQL diagnostics disabled, including at platform ingress and in the job
  runner.

## Backup expiry and isolated reconciliation

Before using managed backups, record the approved expiry and verification
method for snapshots, point-in-time recovery archives, and any copies or drill
targets. Verify expiry in the platform, access restrictions, and coverage of
the entire restorable window by the independently maintained authoritative
revocation and deletion records. Do not treat live deletion as backup expiry.
Keep those records restricted and separate from telemetry; include only the
stable IDs, original revocation times and deletion facts needed for recovery.
The approval must cover how to establish completeness through the cutover
fence, including individual task deletions and account purges. The audit sink
is not a deletion manifest. If these controls or evidence are missing, stop.

1. Restore synthetic test data to a fenced target with no staff access, writes
   from the live app, or scheduler jobs. Include a pre-revocation session, a
   pending sign-in, a task subsequently deleted, a purged account's tasks, and
   unaffected tasks belonging to separate owners.
2. Compare the restored identity and task ownership with the authoritative
   records. Call `reconcile_isolated_restore` with verified revocation UUIDs
   and original timestamps, an explicit `audit_writer=DatabaseAuditWriter()`,
   and deletion pairs `(owner_id, task_id)` from those records. The operation
   rejects conflicts, removes specified restored
   tasks, and discards all restored sessions and sign-in attempts. Reapply
   approved purge policy to remove any restored eligible submission records.
   If a revoked identity is absent, reconcile the provisioning deny state
   first; do not silently drop the record or create an enabled identity.
3. Confirm revoked sessions and pending sign-ins fail; fresh company sign-in
   for a revoked account must not create a session. Require unaffected staff
   to sign in again. Verify each surviving task is available only to its owner,
   individually deleted and purged tasks are absent, and retrying a previous
   submission does not return a deleted task. Confirm unrelated tasks survive.
4. Check permitted audit fields, restricted visibility and expiry. Record
   redacted results and UTC timings in release evidence. Keep the drill fenced
   and follow approved cleanup. For an incident, keep the target fenced if any
   check fails or any authoritative records are missing; obtain explicit
   approval before a real cutover. See the
   [release and recovery runbook](release-and-recovery.md).

## Validation environment

Run the backend suite with `TASK_TEST_DATABASE_URL` pointing to disposable
PostgreSQL and with permission to create isolated test schemas. Do not count
runs that skip the PostgreSQL cases as evidence of revocation, purge or restore
behavior. See [migration setup](../backend/migrations/README.md).
