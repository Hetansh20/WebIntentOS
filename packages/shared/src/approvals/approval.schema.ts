import { z } from "zod";
import { uuidSchema } from "../schemas/common.schema.js";
import { workflowExecutionResultSchema } from "../execution/execution.schema.js";

export const APPROVAL_STATUS_VALUES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
  "CONSUMED",
  "INVALIDATED",
] as const;

export const approvalStatusSchema = z.enum(APPROVAL_STATUS_VALUES);
export type ApprovalStatusDto = z.infer<typeof approvalStatusSchema>;

export const APPROVAL_ERROR_CODES = {
  APPROVAL_NOT_FOUND: "APPROVAL_NOT_FOUND",
  APPROVAL_ACCESS_DENIED: "APPROVAL_ACCESS_DENIED",
  APPROVAL_NOT_PENDING: "APPROVAL_NOT_PENDING",
  APPROVAL_EXPIRED: "APPROVAL_EXPIRED",
  APPROVAL_REJECTED: "APPROVAL_REJECTED",
  APPROVAL_ALREADY_CONSUMED: "APPROVAL_ALREADY_CONSUMED",
  APPROVAL_VERSION_CONFLICT: "APPROVAL_VERSION_CONFLICT",
  APPROVAL_PAYLOAD_MISMATCH: "APPROVAL_PAYLOAD_MISMATCH",
  APPROVAL_SNAPSHOT_STALE: "APPROVAL_SNAPSHOT_STALE",
  APPROVAL_CONFIRMATION_MISSING: "APPROVAL_CONFIRMATION_MISSING",
  APPROVAL_CONFIRMATION_MISMATCH: "APPROVAL_CONFIRMATION_MISMATCH",
  APPROVAL_PLAN_MISMATCH: "APPROVAL_PLAN_MISMATCH",
  APPROVAL_EXECUTION_MISMATCH: "APPROVAL_EXECUTION_MISMATCH",
  APPROVAL_STEP_MISMATCH: "APPROVAL_STEP_MISMATCH",
} as const;

export const workflowApprovalDtoSchema = z
  .object({
    id: uuidSchema,
    workflowId: uuidSchema,
    executionId: uuidSchema.nullable(),
    planHash: z.string().nullable(),
    planVersion: z.number().int().nullable(),
    logicalStepId: z.string().nullable(),
    workflowStepId: uuidSchema.nullable(),
    requestedByUserId: uuidSchema,
    decidedByUserId: uuidSchema.nullable(),
    status: approvalStatusSchema,
    decisionVersion: z.number().int().min(1),
    actionId: z.string(),
    actionVersion: z.number().int().nullable(),
    confirmationId: uuidSchema.nullable(),
    payloadHash: z.string(),
    snapshotHash: z.string(),
    preview: z.record(z.string(), z.unknown()),
    result: z.record(z.string(), z.unknown()).nullable(),
    expiresAt: z.string(),
    decidedAt: z.string().nullable(),
    consumedAt: z.string().nullable(),
    decisionComment: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type WorkflowApprovalDto = z.infer<typeof workflowApprovalDtoSchema>;

export const approveWorkflowRequestSchema = z
  .object({
    approvalId: uuidSchema.optional(),
    expectedDecisionVersion: z.number().int().min(1),
    expectedPayloadHash: z.string().min(16),
    expectedSnapshotHash: z.string().min(16),
    comment: z.string().trim().max(500).optional(),
    continueExecution: z.boolean().default(true),
  })
  .strict();

export type ApproveWorkflowRequest = z.infer<typeof approveWorkflowRequestSchema>;

export const rejectWorkflowRequestSchema = z
  .object({
    approvalId: uuidSchema.optional(),
    expectedDecisionVersion: z.number().int().min(1),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export type RejectWorkflowRequest = z.infer<typeof rejectWorkflowRequestSchema>;

export const approvalDecisionResponseSchema = z
  .object({
    approval: workflowApprovalDtoSchema,
    workflowStatus: z.string(),
    continuedExecution: workflowExecutionResultSchema.nullable(),
  })
  .strict();

export type ApprovalDecisionResponse = z.infer<typeof approvalDecisionResponseSchema>;
