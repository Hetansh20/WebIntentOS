import { z } from "zod";
import { uuidSchema } from "../schemas/common.schema.js";
import { optimizationExplanationSchema } from "../schemas/phase14.schema.js";

export const auditOutcomeSchema = z.enum([
  "INFO",
  "ALLOWED",
  "DENIED",
  "SUCCEEDED",
  "FAILED",
  "VERIFIED",
]);
export type AuditOutcomeDto = z.infer<typeof auditOutcomeSchema>;

export const auditEventDtoSchema = z
  .object({
    id: uuidSchema,
    workflowId: uuidSchema.nullable(),
    actorUserId: uuidSchema.nullable(),
    actorRole: z.string().nullable(),
    correlationId: z.string(),
    eventType: z.string(),
    actionId: z.string().nullable(),
    targetEntity: z.string().nullable(),
    targetId: z.string().nullable(),
    outcome: auditOutcomeSchema,
    details: z.record(z.string(), z.unknown()),
    createdAt: z.string(),
  })
  .strict();
export type AuditEventDto = z.infer<typeof auditEventDtoSchema>;

export const workflowSummaryDtoSchema = z
  .object({
    id: uuidSchema,
    ownerUserId: uuidSchema,
    rawObjective: z.string(),
    intentType: z.string().nullable(),
    status: z.string(),
    verificationStatus: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    completedAt: z.string().nullable(),
    stepCount: z.number().int().min(0),
    completedStepCount: z.number().int().min(0),
    approvalState: z.string(),
    recoveryState: z.string(),
    executionId: uuidSchema.nullable(),
  })
  .strict();
export type WorkflowSummaryDto = z.infer<typeof workflowSummaryDtoSchema>;

export const workflowDetailDtoSchema = z
  .object({
    workflow: workflowSummaryDtoSchema,
    interpretedGoal: z.record(z.string(), z.unknown()).nullable(),
    plan: z.record(z.string(), z.unknown()).nullable(),
    planHash: z.string().nullable(),
    planVersion: z.number().int().nullable(),
    optimizationExplanation: optimizationExplanationSchema.nullable().optional(),
    steps: z.array(z.record(z.string(), z.unknown())),
    executions: z.array(z.record(z.string(), z.unknown())),
    approvals: z.array(z.record(z.string(), z.unknown())),
    clarifications: z.array(z.record(z.string(), z.unknown())),
    recoveryAttempts: z.array(z.record(z.string(), z.unknown())),
    verifications: z.array(z.record(z.string(), z.unknown())),
    reports: z.array(z.record(z.string(), z.unknown())),
    timeline: z.array(z.record(z.string(), z.unknown())),
  })
  .strict();
export type WorkflowDetailDto = z.infer<typeof workflowDetailDtoSchema>;
