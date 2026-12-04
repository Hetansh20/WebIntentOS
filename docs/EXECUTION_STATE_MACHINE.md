# Execution State Machine (`Phase 09 / 09-V`)

## Workflow Execution Transitions

Allowed transitions in `backend/src/engines/execution/execution-state-machine.ts`:

- `VALIDATING -> EXECUTING` (atomic claim via `version` optimistic lock)
- `AWAITING_APPROVAL -> EXECUTING` (resumption only when Phase 10 approval is satisfied; otherwise paused execution is reused)
- `EXECUTING -> AWAITING_APPROVAL` (paused at an approval-gated `EXECUTE` step)
- `EXECUTING -> VERIFYING` (all planned DAG steps `SUCCEEDED`; ready for Phase 11 `StateVerificationEngine`)
- `EXECUTING -> FAILED` (confirmed step failure or invalid plan/binding)
- `EXECUTING -> BLOCKED` (`OUTCOME_UNKNOWN` or `COMMITTED_OUTPUT_INVALID` requiring reconciliation)
- `EXECUTING -> CANCELLED` (cooperative cancellation)

## Attempt Lifecycle States (`WorkflowStepAttempt.attemptState`)

1. `RESERVED` — Durable row created in PostgreSQL before handler invocation (`outcome: NOT_EXECUTED`).
2. `INVOCATION_STARTED` — Handler invocation about to begin (`outcome: OUTCOME_UNKNOWN`).
3. `HANDLER_RETURNED` — Handler returned, output validation failed (`COMMITTED_OUTPUT_INVALID`).
4. `RESULT_VALIDATED` — Output passed `ActionRegistry.validateOutput`.
5. `RESULT_PERSISTED` — `WorkflowStep` and `WorkflowStepAttempt` committed transactionally.
6. `OUTCOME_UNRESOLVED` — Persistence failure or unknown handler failure (`reconciliationRequired: true`).
