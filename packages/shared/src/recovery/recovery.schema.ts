import { z } from "zod";
import { uuidSchema } from "../schemas/common.schema.js";

export const FAILURE_CATEGORIES = [
  "INVALID_PLAN",
  "INVALID_ACTION_INPUT",
  "MISSING_RUNTIME_BINDING",
  "AUTHORIZATION_REVOKED",
  "APPROVAL_MISSING",
  "APPROVAL_EXPIRED",
  "APPROVAL_REJECTED",
  "STALE_RESOURCE_SNAPSHOT",
  "DEPENDENCY_UNAVAILABLE",
  "TRANSIENT_DATABASE_ERROR",
  "CONFIRMED_TRANSACTION_ROLLBACK",
  "NETWORK_INTERRUPTION",
  "ACTION_TIMEOUT",
  "INVALID_OUTPUT",
  "OUTPUT_PERSISTENCE_FAILURE",
  "UNKNOWN_TRANSACTION_OUTCOME",
  "ARTIFACT_MISSING",
  "ARTIFACT_INTEGRITY_MISMATCH",
  "BUSINESS_POSTCONDITION_MISMATCH",
  "VERIFICATION_UNAVAILABLE",
  "CANCELLATION",
] as const;

export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];
export const failureCategorySchema = z.enum(FAILURE_CATEGORIES);

export const RECOVERY_DECISIONS = [
  "RETRY_SAFE",
  "RECONCILE_FIRST",
  "RESUME_FROM_CHECKPOINT",
  "REQUIRE_NEW_APPROVAL",
  "REQUIRE_CLARIFICATION",
  "REPLAN_REQUIRED",
  "STOP_UNAUTHORIZED",
  "STOP_PERMANENT_FAILURE",
  "STOP_RETRY_EXHAUSTED",
  "STOP_OUTCOME_UNKNOWN",
  "CANCELLED",
  "NO_RECOVERY_NEEDED",
] as const;

export type RecoveryDecisionDto = (typeof RECOVERY_DECISIONS)[number];
export const recoveryDecisionSchema = z.enum(RECOVERY_DECISIONS);

export const RECOVERY_STATUSES = [
  "PENDING",
  "SCHEDULED",
  "IN_PROGRESS",
  "SUCCEEDED",
  "EXHAUSTED",
  "BLOCKED",
  "CANCELLED",
  "FAILED",
] as const;

export type RecoveryStatusDto = (typeof RECOVERY_STATUSES)[number];
export const recoveryStatusSchema = z.enum(RECOVERY_STATUSES);

export const RECONCILIATION_STATUSES = [
  "NOT_NEEDED",
  "CONFIRMED_NO_EFFECT",
  "CONFIRMED_ROLLED_BACK",
  "CONFIRMED_COMMITTED",
  "COMMITTED_OUTPUT_UNAVAILABLE",
  "STALE_OR_MODIFIED_AFTER_COMMIT",
  "OUTCOME_UNKNOWN",
] as const;

export type ReconciliationStatusDto = (typeof RECONCILIATION_STATUSES)[number];
export const reconciliationStatusSchema = z.enum(RECONCILIATION_STATUSES);

export const RECOVERY_ERROR_CODES = {
  RECOVERY_NOT_FOUND: "RECOVERY_NOT_FOUND",
  RECOVERY_ACCESS_DENIED: "RECOVERY_ACCESS_DENIED",
  RECOVERY_INVALID_STATE: "RECOVERY_INVALID_STATE",
  RECOVERY_CLAIM_CONFLICT: "RECOVERY_CLAIM_CONFLICT",
  RECOVERY_BUDGET_EXHAUSTED: "RECOVERY_BUDGET_EXHAUSTED",
  RECOVERY_OUTCOME_UNKNOWN: "RECOVERY_OUTCOME_UNKNOWN",
  RECOVERY_UNSUPPORTED_INJECTION: "RECOVERY_UNSUPPORTED_INJECTION",
} as const;

export const recoverWorkflowRequestSchema = z
  .object({
    executionId: uuidSchema.optional(),
    expectedPlanVersion: z.number().int().positive().optional(),
    idempotencyKey: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export type RecoverWorkflowRequest = z.infer<typeof recoverWorkflowRequestSchema>;

export const workflowRecoveryAttemptDtoSchema = z
  .object({
    id: uuidSchema,
    workflowId: uuidSchema,
    executionId: uuidSchema,
    planHash: z.string(),
    planVersion: z.number().int().positive(),
    logicalStepId: z.string(),
    workflowStepId: uuidSchema.nullable(),
    failedAttemptId: uuidSchema.nullable(),
    actionId: z.string(),
    attemptNumber: z.number().int().positive(),
    maxAttempts: z.number().int().positive(),
    failureCategory: failureCategorySchema,
    outcomeClassification: z.string(),
    decision: recoveryDecisionSchema,
    status: recoveryStatusSchema,
    reason: z.string(),
    reconciliationStatus: reconciliationStatusSchema.nullable(),
    nextRetryAt: z.string().nullable(),
    backoffMs: z.number().int().nonnegative().nullable(),
    resolvedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type WorkflowRecoveryAttemptDto = z.infer<typeof workflowRecoveryAttemptDtoSchema>;

export const workflowRecoveryResponseDtoSchema = z
  .object({
    workflowId: uuidSchema,
    executionId: uuidSchema.nullable(),
    workflowStatus: z.string(),
    attempts: z.array(workflowRecoveryAttemptDtoSchema),
    latestDecision: recoveryDecisionSchema.nullable(),
    reconciliationStatus: reconciliationStatusSchema.nullable(),
    requiresHumanAction: z.boolean(),
    canRetry: z.boolean(),
    continuedExecution: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .strict();

export type WorkflowRecoveryResponseDto = z.infer<typeof workflowRecoveryResponseDtoSchema>;
