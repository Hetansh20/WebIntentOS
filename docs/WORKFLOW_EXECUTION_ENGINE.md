# Workflow Execution Engine (`Phase 09`)

## Architecture & Guarantees

The Phase 09 Workflow Execution Engine (`backend/src/engines/execution/`) executes validated, persisted `WorkflowPlan` DAGs deterministically without skipping authorization, approval gates, or verification boundaries.

### Components

- **`WorkflowExecutionEngine`** (`backend/src/engines/execution/execution.engine.ts`):
  - Re-validates `planJson`, `interpretedGoalJson`, `planHash`, and `registryVersion` (`computeActionRegistryVersion`) before any step runs.
  - Iterates `plan.steps` in Kahn topological order (`topologicalSortSteps`).
  - Checks cooperative cancellation (`cancelRequestedAt`) and execution deadline (`ExecutionDeadlineController`) before every step.
  - Enforces the approval boundary: `PREPARE` steps (`requiresFutureApproval: false`) execute to generate exact previews; any step with `requiresFutureApproval: true` or `approvalPolicy: "REQUIRED"` without an active unconsumed `APPROVED` `WorkflowApproval` pauses execution cleanly in `WorkflowStatus.AWAITING_APPROVAL` / `ExecutionStatus.PAUSED_FOR_APPROVAL`.
  - Never marks a workflow `COMPLETED`: when all planned steps succeed, transitions the workflow to `WorkflowStatus.VERIFYING` (`ExecutionStatus.AWAITING_VERIFICATION`) for Phase 11 `StateVerificationEngine`.

- **`ExecutionRepository`** (`backend/src/modules/workflows/execution.repository.ts`):
  - Performs atomic optimistic claim (`status IN ('VALIDATING', 'AWAITING_APPROVAL') AND version = expected`) and creates a leased `WorkflowExecution` record.
  - Persists `WorkflowStepAttempt` rows for every attempt, `WorkflowStep` status/outputs, and `AuditLog` entries.

- **`resolveStepRuntimeInput`** (`backend/src/engines/execution/runtime-binding-resolver.ts`):
  - Resolves `symbolicBindings` from completed upstream step outputs using null-prototype objects, rejecting `__proto__`, `constructor`, `prototype`, dotted keys, conflicting concrete/symbolic keys, and incompatible port types.

- **API Endpoints**:
  - `POST /api/v1/workflows/:workflowId/execute` (requires auth, CSRF, `workflows:create`, ownership; supports `Idempotency-Key` and `expectedPlanVersion`)
  - `POST /api/v1/workflows/:workflowId/cancel` (requires auth, CSRF, `workflows:create`, ownership)
