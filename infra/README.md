# Managed infrastructure

ARC-OQ-002 is open. No platform, PostgreSQL service, region, network, secret
manager, or IaC tooling is selected. Do not provision or claim compliance from
this document. Once selected, version the following definitions here, with
separate environment inputs, state, and apply permissions.

| Definition | Required configuration and verification |
| --- | --- |
| Application platform | Serve React and FastAPI from one public HTTPS origin with a private application listener. Record the deployed artifact digest. Restrict deployment permissions by environment. |
| Network | Separate staging and production. Restrict managed PostgreSQL connectivity to the environment's runtime and migration networks and identities. Use database TLS with hostname and CA verification in staging and production. Verify staging cannot reach production data or secret endpoints with its own credentials. |
| Database and backups | Provision separate managed PostgreSQL databases with isolated credentials; use synthetic staging data and separate restore targets. Configure backups, access restrictions, and retention per the approved policy (ARC-OQ-004). Collect provider configuration evidence that both live storage and backup/snapshot storage are encrypted at rest, including the isolated restore target. Block readiness if encryption cannot be demonstrated. |
| Secrets and identity | Isolate workload identities, deployment roles, and secret namespaces. Use staging identity configuration and company test accounts, not production identity credentials. Grant runtime and migration roles separate least-privilege access. Inject secrets at deployment/runtime through the approved facility; never commit secret values or include them in the React build, logs, or release evidence. Protect IaC state and keep secret values out of it. |
| Monitoring | Version probe definitions, metric sources and dimensions, dashboards, alert rules and routing after ARC-OQ-005/008 sign-off. Verify actual alert delivery and redaction at collection before enabling production traffic. |

Use `TASK_ENV`, `TASK_DATABASE_URL`, and `TASK_DATABASE_CA_FILE` as documented in
the [root README](../README.md#database-configuration). Confirm encryption and
isolation against effective deployed settings, not just IaC defaults. Retain
redacted configuration references and drill results in the evidence store. See
the [operational runbook](../docs/release-and-recovery.md) for monitoring and
restore verification.
