# IntentFlow Recovery Policy Matrix (`docs/RECOVERY_POLICY.md`)

Last Updated: 2026-12-04 (Phase 11)

| Side Effect / Condition | Outcome / Failure | Decision | Behavior |
|---|---|---|---|
| Any | `cancelRequested` / `CANCELLATION` | `CANCELLED` | Stops immediately; no retries. |
| Any | `AUTHORIZATION_REVOKED` / missing permission | `STOP_UNAUTHORIZED` | Blocks recovery; never bypasses RBAC. |
| `BUSINESS_MUTATION` | `APPROVAL_MISSING` / `EXPIRED` / `REJECTED` | `REQUIRE_NEW_APPROVAL` | Requires fresh human decision. |
| `BUSINESS_MUTATION` | `STALE_RESOURCE_SNAPSHOT` | `REQUIRE_NEW_APPROVAL` | Never alters approved payload; requires fresh preview & approval. |
| Any | `INVALID_PLAN` / `MISSING_RUNTIME_BINDING` | `REPLAN_REQUIRED` | Requires deterministic replanning. |
| Any | `INVALID_ACTION_INPUT` | `STOP_PERMANENT_FAILURE` | Terminal failure. |
| Non-read-only | `OUTCOME_UNKNOWN` / `COMMITTED_OUTPUT_INVALID` | `RECONCILE_FIRST` | Must reconcile persisted evidence before any continuation. |
| `READ_ONLY` | Transient failure + budget & deadline OK | `RETRY_SAFE` | Bounded exponential backoff (`250ms`..`2000ms`), max total attempts `<= 3`. |
| `ARTIFACT_CREATION` | `FAILED_CONFIRMED_NO_EFFECT` + `idempotency.policy === "REQUIRED"` + budget OK | `RETRY_SAFE` | Retries with identical logical operation `idempotencyKey`. |
| `BUSINESS_MUTATION` (`PREPARE`) | `FAILED_CONFIRMED_NO_EFFECT` + transient | `RETRY_SAFE` | Safe bounded retry of preview preparation. |
| `BUSINESS_MUTATION` (`EXECUTE`) | `FAILED_CONFIRMED_NO_EFFECT` + valid unconsumed approval + valid snapshot + `maxAttempts > 1` | `RETRY_SAFE` | Otherwise `REQUIRE_NEW_APPROVAL`. |
| Any | Budget exhausted / deadline exceeded | `STOP_RETRY_EXHAUSTED` | Terminal stop; durable attempt count preserved across restarts. |
