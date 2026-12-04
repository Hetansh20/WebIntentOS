# Idempotency & Execution Outcome Handling (`IF-010` & `IF-026`)

## 1. Execution Outcome Classification (`IF-026`)

Defined in `packages/shared/src/execution/execution.schema.ts` and classified by `ActionRegistry.executeWithOutcome`:

| Outcome | Meaning | Retry Permitted? |
| :--- | :--- | :--- |
| `NOT_EXECUTED` | Failed in context resolution, input validation, authorization, or approval gate before invoking handler | No |
| `SUCCEEDED` | Handler completed and output passed strict Zod contract validation | N/A |
| `FAILED_CONFIRMED_NO_EFFECT` | Handler failed with `< 500` operational error before commit, or action is `READ_ONLY` | Yes (if `retryPolicy.retryable` & error code allowlisted) |
| `COMMITTED_OUTPUT_INVALID` | Non-read-only handler returned, but output failed Zod validation | **Never** |
| `OUTCOME_UNKNOWN` | Non-read-only handler threw timeout/abort/5xx error | **Never** (escalates workflow to `BLOCKED`) |

## 2. Persistent Report Idempotency (`IF-010`)

- `Report` model (`backend/prisma/schema.prisma`) adds `idempotency_key` and `request_hash` with `@@unique([ownerUserId, idempotencyKey])`.
- `ReportsService.generateReport` computes a canonical SHA-256 `requestHash` over `{ reportType, format, title, filters }`.
- Replaying the same `(ownerUserId, idempotencyKey)` with identical `requestHash` revalidates current actor permissions against `requiredPermissions` and returns the existing `GENERATED` `Report` without creating duplicate rows.
- Reusing an `idempotencyKey` with different parameters throws `409 IDEMPOTENCY_CONFLICT`.
