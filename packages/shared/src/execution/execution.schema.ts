import { z } from "zod";
import { idempotencyKeySchema, uuidSchema } from "../schemas/common.schema.js";

export const EXECUTION_OUTCOMES = [
  "NOT_EXECUTED",
  "SUCCEEDED",
  "FAILED_CONFIRMED_NO_EFFECT",
  "COMMITTED_OUTPUT_INVALID",
  "OUTCOME_UNKNOWN",
] as const;

export const executionOutcomeSchema = z.enum(EXECUTION_OUTCOMES);
export type ExecutionOutcome = z.infer<typeof executionOutcomeSchema>;

export const ATTEMPT_LIFECYCLE_STATES = [
  "RESERVED",
  "INVOCATION_STARTED",
  "HANDLER_RETURNED",
  "RESULT_VALIDATED",
  "RESULT_PERSISTED",
  "OUTCOME_UNRESOLVED",
] as const;

export const attemptLifecycleStateSchema = z.enum(ATTEMPT_LIFECYCLE_STATES);
export type AttemptLifecycleState = z.infer<typeof attemptLifecycleStateSchema>;

export const EXECUTION_STATUS_VALUES = [
  "CLAIMED",
  "RUNNING",
  "PAUSED_FOR_APPROVAL",
  "AWAITING_VERIFICATION",
  "CANCELLED",
  "FAILED",
  "OUTCOME_UNKNOWN",
] as const;

export const executionStatusSchema = z.enum(EXECUTION_STATUS_VALUES);
export type ExecutionStatusDto = z.infer<typeof executionStatusSchema>;

export const EXECUTION_ERROR_CODES = {
  EXECUTION_CLAIM_CONFLICT: "EXECUTION_CLAIM_CONFLICT",
  EXECUTION_INVALID_STATE: "EXECUTION_INVALID_STATE",
  EXECUTION_PLAN_MISSING: "EXECUTION_PLAN_MISSING",
  EXECUTION_PLAN_INVALID: "EXECUTION_PLAN_INVALID",
  EXECUTION_PLAN_HASH_MISMATCH: "EXECUTION_PLAN_HASH_MISMATCH",
  EXECUTION_REGISTRY_DRIFT: "EXECUTION_REGISTRY_DRIFT",
  EXECUTION_BINDING_FAILED: "EXECUTION_BINDING_FAILED",
  EXECUTION_PROVENANCE_INVALID: "EXECUTION_PROVENANCE_INVALID",
  EXECUTION_PERMISSION_DENIED: "EXECUTION_PERMISSION_DENIED",
  EXECUTION_APPROVAL_REQUIRED: "EXECUTION_APPROVAL_REQUIRED",
  EXECUTION_TIMEOUT: "EXECUTION_TIMEOUT",
  EXECUTION_CANCELLED: "EXECUTION_CANCELLED",
  EXECUTION_STEP_FAILED: "EXECUTION_STEP_FAILED",
  EXECUTION_OUTCOME_UNKNOWN: "EXECUTION_OUTCOME_UNKNOWN",
  EXECUTION_OUTPUT_INVALID: "EXECUTION_OUTPUT_INVALID",
  EXECUTION_RETRY_BLOCKED: "EXECUTION_RETRY_BLOCKED",
} as const;

export const trustedRuntimeOutputEnvelopeSchema = z
  .object({
    workflowId: uuidSchema,
    executionId: uuidSchema,
    planHash: z.string().min(16),
    planVersion: z.number().int().min(1),
    logicalStepId: z.string().min(1),
    persistedStepId: uuidSchema,
    actionId: z.string().min(1),
    actionVersion: z.number().int().min(1),
    attemptId: uuidSchema,
    attemptNumber: z.number().int().min(1),
    scopeId: z.string().min(1),
    completeness: z.string().min(1),
    validatedOutput: z.record(z.string(), z.unknown()),
  })
  .strict();

export type TrustedRuntimeOutputEnvelope = z.infer<typeof trustedRuntimeOutputEnvelopeSchema>;

export const approvalBoundaryContractSchema = z
  .object({
    workflowOwnerUserId: uuidSchema,
    decidedByUserId: uuidSchema,
    workflowId: uuidSchema,
    executionId: uuidSchema,
    planHash: z.string().min(16),
    planVersion: z.number().int().min(1),
    logicalStepId: z.string().min(1),
    actionId: z.string().min(1),
    actionVersion: z.number().int().min(1),
    confirmationId: uuidSchema,
    payloadHash: z.string().min(16),
    snapshotHash: z.string().min(16),
  })
  .strict();

export type ApprovalBoundaryContract = z.infer<typeof approvalBoundaryContractSchema>;

export const workflowExecuteRequestSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema.optional(),
    expectedPlanVersion: z.number().int().min(1).optional(),
    deadlineMs: z.number().int().min(100).max(120_000).optional(),
    simulateFailure: z.enum(["REPORT_TRANSIENT_PRE_WRITE", "READ_TRANSIENT_ONCE"]).optional(),
  })
  .strict();

export type WorkflowExecuteRequest = z.infer<typeof workflowExecuteRequestSchema>;

export const workflowCancelRequestSchema = z
  .object({
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export type WorkflowCancelRequest = z.infer<typeof workflowCancelRequestSchema>;

export const stepExecutionSummarySchema = z
  .object({
    stepId: z.string(),
    stepIndex: z.number().int().min(0),
    actionId: z.string(),
    status: z.enum([
      "PENDING",
      "RUNNING",
      "SUCCEEDED",
      "FAILED",
      "RETRYING",
      "SKIPPED",
      "CANCELLED",
    ]),
    outcome: executionOutcomeSchema,
    attemptCount: z.number().int().min(0),
    durationMs: z.number().int().min(0).nullable(),
    errorCode: z.string().nullable(),
    errorMessage: z.string().nullable(),
  })
  .strict();

export type StepExecutionSummary = z.infer<typeof stepExecutionSummarySchema>;

export const workflowExecutionResultSchema = z
  .object({
    executionId: uuidSchema,
    workflowId: uuidSchema,
    workflowStatus: z.enum([
      "EXECUTING",
      "AWAITING_APPROVAL",
      "VERIFYING",
      "FAILED",
      "BLOCKED",
      "CANCELLED",
    ]),
    executionStatus: executionStatusSchema,
    planHash: z.string().min(16),
    planVersion: z.number().int().min(1),
    pausedAtStepId: z.string().nullable(),
    requiresApproval: z.boolean(),
    readyForVerification: z.boolean(),
    replayed: z.boolean().optional(),
    pausedExecutionReused: z.boolean().optional(),
    steps: z.array(stepExecutionSummarySchema),
    startedAt: z.string(),
    completedAt: z.string().nullable(),
  })
  .strict();

export type WorkflowExecutionResult = z.infer<typeof workflowExecutionResultSchema>;
