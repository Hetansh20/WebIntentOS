import { z } from "zod";
import { permissionCodeSchema } from "../permissions/permissions.js";
import {
  actionApprovalPolicySchema,
  actionCategorySchema,
  actionFactTypeSchema,
  actionIdempotencyPolicySchema,
  actionIdSchema,
  actionRiskLevelSchema,
  actionSideEffectSchema,
  actionVerificationStrategySchema,
} from "./action-identifiers.js";

export const ACTION_PRECONDITION_CLASSES = [
  "DATA_DEPENDENCY",
  "RUNTIME_STATE",
  "SECURITY_APPROVAL",
] as const;

export const actionPreconditionSchema = z
  .object({
    factType: actionFactTypeSchema,
    preconditionClass: z.enum(ACTION_PRECONDITION_CLASSES),
    scopeKeys: z.array(z.string().min(1).max(60)).min(1),
    required: z.boolean().default(true),
    description: z.string().min(1).max(300),
  })
  .strict();

export type ActionPrecondition = z.infer<typeof actionPreconditionSchema>;

export const actionEffectSchema = z
  .object({
    factType: actionFactTypeSchema,
    scopeKeys: z.array(z.string().min(1).max(60)).min(1),
    description: z.string().min(1).max(300),
  })
  .strict();

export type ActionEffect = z.infer<typeof actionEffectSchema>;

export const ACTION_PORT_TYPES = [
  "PRODUCT_ID",
  "PRODUCT_ID_LIST",
  "SUPPLIER_ID",
  "SUPPLIER_ID_LIST",
  "CATEGORY_ID",
  "ORDER_ID",
  "ORDER_ID_LIST",
  "PAYMENT_ID",
  "PAYMENT_ID_LIST",
  "CONFIRMATION_ID",
  "REPORT_ID",
  "REPORT_ARTIFACT",
  "PRODUCT_FILTER",
  "INVENTORY_FILTER",
  "SUPPLIER_FILTER",
  "ORDER_FILTER",
  "PAYMENT_FILTER",
  "REPLENISHMENT_FILTER",
  "SALES_FILTER",
  "REPORT_FILTER",
  "PRODUCT_COMPARISON_RESULT",
  "REPLENISHMENT_RESULT",
  "SUPPLIER_RESOLUTION_RESULT",
  "PAYMENT_ANALYSIS_SUMMARY",
  "SALES_SUMMARY_RESULT",
  "SALES_COMPARISON_RESULT",
  "MUTATION_PREVIEW_RESULT",
  "MUTATION_EXECUTED_RESULT",
  "PRICE_ADJUSTMENT_REQUEST",
  "PURCHASE_ORDER_DRAFT_REQUEST",
  "REPORT_TYPE",
  "REPORT_FORMAT",
  "ACTION_EXECUTION_MODE",
  "STRING",
  "NUMBER",
  "BOOLEAN",
  "DATE_WINDOW",
] as const;

export type ActionPortType = (typeof ACTION_PORT_TYPES)[number];

export const actionInputPortSchema = z
  .object({
    key: z.string().min(1).max(60),
    type: z.enum(ACTION_PORT_TYPES),
    required: z.boolean(),
    minItems: z.number().int().min(0).max(1000).optional(),
    maxItems: z.number().int().min(1).max(1000).optional(),
    enumValues: z.array(z.string().min(1).max(80)).min(1).optional(),
    description: z.string().min(1).max(240),
  })
  .strict();

export type ActionInputPort = z.infer<typeof actionInputPortSchema>;

export const actionOutputPortSchema = z
  .object({
    key: z.string().min(1).max(60),
    type: z.enum(ACTION_PORT_TYPES),
    maxItems: z.number().int().min(1).max(5000).optional(),
    enumValues: z.array(z.string().min(1).max(80)).min(1).optional(),
    description: z.string().min(1).max(240),
  })
  .strict();

export type ActionOutputPort = z.infer<typeof actionOutputPortSchema>;

export const actionDependencySchema = z
  .object({
    actionId: actionIdSchema,
    optional: z.boolean().default(false),
    outputPortKey: z.string().min(1).max(60),
    targetInputKey: z.string().min(1).max(60),
    compatibleTypes: z.array(z.enum(ACTION_PORT_TYPES)).min(1),
  })
  .strict();

export type ActionDependency = z.infer<typeof actionDependencySchema>;

export const actionOutputBindingSchema = z
  .object({
    sourceStepId: z.string().min(1).max(80),
    outputKey: z.string().min(1).max(60),
    targetInputKey: z.string().min(1).max(60),
  })
  .strict();

export type ActionOutputBinding = z.infer<typeof actionOutputBindingSchema>;

export const actionCostSchema = z
  .object({
    baseCost: z.number().finite().min(0),
    databaseCost: z.number().finite().min(0),
    computationCost: z.number().finite().min(0),
    mutationCost: z.number().finite().min(0),
    interactionCost: z.number().finite().min(0),
    totalCost: z.number().finite().min(0),
  })
  .strict()
  .refine(
    (c) =>
      Math.abs(
        c.baseCost +
          c.databaseCost +
          c.computationCost +
          c.mutationCost +
          c.interactionCost -
          c.totalCost,
      ) < 0.0001,
    {
      message: "totalCost must equal sum of individual cost dimensions",
      path: ["totalCost"],
    },
  );

export type ActionCost = z.infer<typeof actionCostSchema>;

export const ACTION_BACKOFF_STRATEGIES = ["NONE", "FIXED", "EXPONENTIAL"] as const;

export const actionRetryPolicySchema = z
  .object({
    retryable: z.boolean(),
    maxAttempts: z.number().int().min(1).max(5),
    retryableErrorCodes: z.array(z.string().min(1).max(80)),
    backoffStrategy: z.enum(ACTION_BACKOFF_STRATEGIES),
    backoffMs: z.number().int().min(0).max(30_000),
    requiresStateVerificationBeforeRetry: z.boolean(),
    requiresIdempotencyKey: z.boolean(),
  })
  .strict()
  .superRefine((policy, ctx) => {
    if (!policy.retryable && policy.maxAttempts > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["maxAttempts"],
        message: "Non-retryable actions must have maxAttempts === 1",
      });
    }
    if (policy.retryable && policy.maxAttempts < 2) {
      ctx.addIssue({
        code: "custom",
        path: ["maxAttempts"],
        message: "Retryable actions must allow maxAttempts >= 2",
      });
    }
  });

export type ActionRetryPolicy = z.infer<typeof actionRetryPolicySchema>;

export const actionIdempotencyDescriptorSchema = z
  .object({
    policy: actionIdempotencyPolicySchema,
    scopeDescription: z.string().min(1).max(240),
    keyHeaderSupported: z.boolean(),
  })
  .strict();

export type ActionIdempotencyDescriptor = z.infer<typeof actionIdempotencyDescriptorSchema>;

export const actionVerificationDescriptorSchema = z
  .object({
    strategy: actionVerificationStrategySchema,
    mutatesState: z.boolean(),
    readbackChecks: z.array(z.string().min(1).max(200)).min(1),
  })
  .strict();

export type ActionVerificationDescriptor = z.infer<typeof actionVerificationDescriptorSchema>;

export const publicActionMetadataSchema = z
  .object({
    id: actionIdSchema,
    version: z.number().int().min(1),
    title: z.string().min(3).max(120),
    description: z.string().min(10).max(500),
    category: actionCategorySchema,
    requiredPermissions: z.array(permissionCodeSchema).min(1),
    hasDynamicPermissions: z.boolean(),
    requiresOwnershipCheck: z.boolean().default(false),
    dynamicPermissionHint: z.string().max(240).optional(),
    riskLevel: actionRiskLevelSchema,
    sideEffect: actionSideEffectSchema,
    approvalPolicy: actionApprovalPolicySchema,
    preconditions: z.array(actionPreconditionSchema),
    effects: z.array(actionEffectSchema),
    inputPorts: z.array(actionInputPortSchema),
    outputPorts: z.array(actionOutputPortSchema),
    dependencies: z.array(actionDependencySchema),
    cost: actionCostSchema,
    timeoutMs: z.number().int().min(500).max(120_000),
    retryPolicy: actionRetryPolicySchema,
    idempotency: actionIdempotencyDescriptorSchema,
    verification: actionVerificationDescriptorSchema,
    businessServiceName: z.string().min(2).max(100),
  })
  .strict();

export type PublicActionMetadata = z.infer<typeof publicActionMetadataSchema>;

export const ACTION_AVAILABILITY_STATES = [
  "AVAILABLE",
  "CONDITIONAL_PERMISSION",
  "OWNERSHIP_OR_DYNAMIC_CHECK_REQUIRED",
  "APPROVAL_AND_PHASE_BLOCKED",
  "APPROVAL_REQUIRED",
  "UNAVAILABLE",
] as const;

export type ActionAvailabilityState = (typeof ACTION_AVAILABILITY_STATES)[number];

export const actionExecutionReadinessSchema = z
  .object({
    staticallyPermitted: z.boolean(),
    requiresDynamicPermissionCheck: z.boolean(),
    requiresResourceOwnershipCheck: z.boolean(),
    requiresHumanApproval: z.boolean(),
    autonomousMutationBlockedByPhase: z.boolean(),
    blockedReason: z.string().max(300).optional(),
  })
  .strict();

export type ActionExecutionReadiness = z.infer<typeof actionExecutionReadinessSchema>;

export const aiSafeActionCatalogueEntrySchema = z
  .object({
    id: actionIdSchema,
    title: z.string(),
    description: z.string(),
    category: actionCategorySchema,
    sideEffect: actionSideEffectSchema,
    riskLevel: actionRiskLevelSchema,
    approvalPolicy: actionApprovalPolicySchema,
    availability: z.enum(ACTION_AVAILABILITY_STATES),
    executionReadiness: actionExecutionReadinessSchema,
    conditionalPermissionNote: z.string().optional(),
    requiredInputFields: z.array(z.string()),
    inputPorts: z.array(actionInputPortSchema),
    outputPorts: z.array(actionOutputPortSchema),
    preconditions: z.array(actionPreconditionSchema),
    effects: z.array(actionEffectSchema),
    planningCost: z.number().finite().min(0),
  })
  .strict();

export type AiSafeActionCatalogueEntry = z.infer<typeof aiSafeActionCatalogueEntrySchema>;
