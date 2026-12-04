import { z } from "zod";
import { uuidSchema } from "../schemas/common.schema.js";

export const VERIFICATION_STATUSES = [
  "PENDING",
  "PASSED",
  "MISMATCH",
  "INCONCLUSIVE",
  "UNAVAILABLE",
  "BLOCKED",
  "NOT_REQUIRED",
] as const;

export type VerificationStatusDto = (typeof VERIFICATION_STATUSES)[number];
export const verificationStatusSchema = z.enum(VERIFICATION_STATUSES);

export const VERIFICATION_STRATEGIES = [
  "PRODUCT_SEARCH_READBACK",
  "PRODUCT_COMPARE_READBACK",
  "PRODUCT_PRICE_MUTATION_READBACK",
  "INVENTORY_SEARCH_READBACK",
  "INVENTORY_REORDER_READBACK",
  "SUPPLIER_RESOLVE_READBACK",
  "ORDER_SEARCH_READBACK",
  "PAYMENT_SEARCH_READBACK",
  "PAYMENT_FAILURE_ANALYSIS_READBACK",
  "SALES_SUMMARY_READBACK",
  "SALES_COMPARE_READBACK",
  "PURCHASE_ORDER_DRAFT_READBACK",
  "REPORT_ARTIFACT_CHECK",
  "REPORT_EXPORT_CHECK",
] as const;

export type VerificationStrategyName = (typeof VERIFICATION_STRATEGIES)[number];
export const verificationStrategySchema = z.enum(VERIFICATION_STRATEGIES);

export const VERIFICATION_ERROR_CODES = {
  VERIFICATION_NOT_FOUND: "VERIFICATION_NOT_FOUND",
  VERIFICATION_ACCESS_DENIED: "VERIFICATION_ACCESS_DENIED",
  VERIFICATION_INVALID_STATE: "VERIFICATION_INVALID_STATE",
  VERIFICATION_CLAIM_CONFLICT: "VERIFICATION_CLAIM_CONFLICT",
  VERIFICATION_STRATEGY_MISSING: "VERIFICATION_STRATEGY_MISSING",
  VERIFICATION_MISMATCH: "VERIFICATION_MISMATCH",
  VERIFICATION_UNAVAILABLE: "VERIFICATION_UNAVAILABLE",
} as const;

export const verifyWorkflowRequestSchema = z
  .object({
    executionId: uuidSchema.optional(),
    expectedPlanVersion: z.number().int().positive().optional(),
  })
  .strict();

export type VerifyWorkflowRequest = z.infer<typeof verifyWorkflowRequestSchema>;

export const workflowStepVerificationDtoSchema = z
  .object({
    id: uuidSchema,
    verificationRunId: uuidSchema,
    workflowId: uuidSchema,
    executionId: uuidSchema,
    planHash: z.string(),
    planVersion: z.number().int().positive(),
    logicalStepId: z.string(),
    actionId: z.string(),
    strategy: verificationStrategySchema,
    requiredGoal: z.string(),
    status: verificationStatusSchema,
    expectedState: z.record(z.string(), z.unknown()),
    observedState: z.record(z.string(), z.unknown()),
    operationRef: z.record(z.string(), z.unknown()).nullable(),
    explanation: z.string(),
    observedAt: z.string(),
  })
  .strict();

export type WorkflowStepVerificationDto = z.infer<typeof workflowStepVerificationDtoSchema>;

export const workflowVerificationRunDtoSchema = z
  .object({
    id: uuidSchema,
    workflowId: uuidSchema,
    executionId: uuidSchema,
    planHash: z.string(),
    planVersion: z.number().int().positive(),
    status: verificationStatusSchema,
    allMandatoryGoalsSatisfied: z.boolean(),
    summary: z.string(),
    requiredGoals: z.array(z.string()),
    verifiedGoals: z.array(z.string()),
    mismatchedGoals: z.array(z.string()),
    inconclusiveChecks: z.array(z.string()),
    workflowStatus: z.string(),
    startedAt: z.string(),
    completedAt: z.string().nullable(),
    checks: z.array(workflowStepVerificationDtoSchema),
  })
  .strict();

export type WorkflowVerificationRunDto = z.infer<typeof workflowVerificationRunDtoSchema>;
