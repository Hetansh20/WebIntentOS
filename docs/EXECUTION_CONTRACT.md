# Execution Contract (`packages/shared/src/execution/execution.schema.ts`)

## Key Schemas

- `workflowExecuteRequestSchema`: `{ idempotencyKey?, expectedPlanVersion?, deadlineMs? }`
- `workflowCancelRequestSchema`: `{ reason? }`
- `trustedRuntimeOutputEnvelopeSchema`: `{ workflowId, executionId, planHash, planVersion, logicalStepId, persistedStepId, actionId, actionVersion, attemptId, attemptNumber, scopeId, completeness, validatedOutput }`
- `approvalBoundaryContractSchema`: `{ workflowOwnerUserId, decidedByUserId, workflowId, executionId, planHash, planVersion, logicalStepId, actionId, actionVersion, confirmationId, payloadHash, snapshotHash }`
- `workflowExecutionResultSchema`: `{ executionId, workflowId, workflowStatus, executionStatus, planHash, planVersion, pausedAtStepId, requiresApproval, readyForVerification, replayed?, pausedExecutionReused?, steps, startedAt, completedAt }`
