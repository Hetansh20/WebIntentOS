import { z } from "zod";
import { actionIdSchema } from "../actions/action-identifiers.js";
import { permissionCodeSchema } from "../permissions/permissions.js";
import { inrDecimalStringSchema, uuidSchema } from "../schemas/common.schema.js";
import {
  intentEntityTypeSchema,
  intentObjectiveTypeSchema,
  intentOutputTypeSchema,
} from "./intent-identifiers.js";

export const providerDateRangeSchema = z
  .object({
    kind: z.enum([
      "RELATIVE_DAYS",
      "TODAY",
      "YESTERDAY",
      "THIS_WEEK",
      "LAST_WEEK",
      "THIS_MONTH",
      "LAST_MONTH",
      "YEAR_MONTH",
      "EXPLICIT_RANGE",
      "UNSPECIFIED",
    ]),
    days: z.number().int().min(1).max(366).nullable().optional(),
    year: z.number().int().min(2000).max(2100).nullable().optional(),
    month: z.number().int().min(1).max(12).nullable().optional(),
    from: z.string().max(64).nullable().optional(),
    to: z.string().max(64).nullable().optional(),
    rawExpression: z.string().max(120).nullable().optional(),
  })
  .strict();

export const providerAmountFilterSchema = z
  .object({
    operator: z.enum(["GT", "GTE", "LT", "LTE", "EQ", "BETWEEN"]),
    amountRaw: z.string().max(64).nullable().optional(),
    minAmountRaw: z.string().max(64).nullable().optional(),
    maxAmountRaw: z.string().max(64).nullable().optional(),
    currency: z.string().max(16).nullable().optional(),
  })
  .strict();

export const providerPriceAdjustmentSchema = z
  .object({
    operation: z.enum([
      "PERCENTAGE_INCREASE",
      "PERCENTAGE_DECREASE",
      "EXPLICIT_PRICE",
      "UNSPECIFIED",
    ]),
    valueRaw: z.string().max(64).nullable().optional(),
  })
  .strict();

export const providerStockFilterSchema = z
  .object({
    operator: z.enum(["LT", "LTE", "EQ"]),
    threshold: z.number().nullable().optional(),
    targetStock: z.number().nullable().optional(),
    operation: z.enum(["TARGET_STOCK", "ADD_STOCK"]).nullable().optional(),
  })
  .strict();

export const providerIntentParametersSchema = z
  .object({
    searchQuery: z.string().max(200).nullable().optional(),
    productSkus: z.array(z.string().max(64)).max(20).nullable().optional(),
    productNames: z.array(z.string().max(160)).max(20).nullable().optional(),
    categoryNameOrSlug: z.string().max(120).nullable().optional(),
    supplierNameOrCode: z.string().max(120).nullable().optional(),
    isPremium: z.boolean().nullable().optional(),
    isActive: z.boolean().nullable().optional(),
    status: z.string().max(40).nullable().optional(),
    method: z.string().max(40).nullable().optional(),
    failureCode: z.string().max(64).nullable().optional(),
    amountFilter: providerAmountFilterSchema.nullable().optional(),
    dateRange: providerDateRangeSchema.nullable().optional(),
    comparisonPeriodA: providerDateRangeSchema.nullable().optional(),
    comparisonPeriodB: providerDateRangeSchema.nullable().optional(),
    priceAdjustment: providerPriceAdjustmentSchema.nullable().optional(),
    stockFilter: providerStockFilterSchema.nullable().optional(),
    topLimit: z.number().int().min(1).max(100).nullable().optional(),
    reportType: z
      .enum(["FAILED_PAYMENTS", "INVENTORY_REPLENISHMENT", "SALES_SUMMARY", "UNSPECIFIED"])
      .nullable()
      .optional(),
    reportFormat: z.enum(["CSV", "PDF", "JSON", "UNSPECIFIED"]).nullable().optional(),
    reportId: z.string().max(64).nullable().optional(),
    groupBySupplier: z.boolean().nullable().optional(),
  })
  .strict();

export const providerIntentOutputSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    objectiveType: intentObjectiveTypeSchema,
    entity: intentEntityTypeSchema,
    subObjectives: z.array(intentObjectiveTypeSchema).max(3).default([]),
    parameters: providerIntentParametersSchema,
    requestedOutputs: z.array(intentOutputTypeSchema).max(6).default([]),
    missingParameters: z.array(z.string().max(64)).max(10).default([]),
    ambiguities: z.array(z.string().max(200)).max(10).default([]),
    unsupportedReason: z.string().max(300).nullable().optional(),
    suggestedAlternative: z.string().max(300).nullable().optional(),
  })
  .strict();

export type ProviderIntentOutput = z.infer<typeof providerIntentOutputSchema>;

export const resolvedDateIntervalSchema = z
  .object({
    fromUtcIso: z.string().min(1),
    toExclusiveUtcIso: z.string().min(1),
    toExclusive: z.boolean(),
    sourceKind: z.string().min(1),
  })
  .strict();

export type ResolvedDateInterval = z.infer<typeof resolvedDateIntervalSchema>;

export const normalizedMoneyFilterSchema = z
  .object({
    operator: z.enum(["GT", "GTE", "LT", "LTE", "EQ", "BETWEEN"]),
    amountInr: inrDecimalStringSchema.optional(),
    minAmountInr: inrDecimalStringSchema.optional(),
    maxAmountInr: inrDecimalStringSchema.optional(),
    currency: z.literal("INR"),
  })
  .strict();

export const normalizedPriceAdjustmentSchema = z
  .object({
    operation: z.enum(["PERCENTAGE_INCREASE", "PERCENTAGE_DECREASE", "EXPLICIT_PRICE"]),
    percentage: z.number().positive().max(95).optional(),
    targetPriceInr: inrDecimalStringSchema.optional(),
  })
  .strict();

export const normalizedStockTargetSchema = z
  .object({
    threshold: z.number().int().min(0).max(100000),
    targetStock: z.number().int().min(1).max(100000),
    activeOnly: z.boolean(),
  })
  .strict();

export const normalizedIntentSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    interpretationId: uuidSchema,
    workflowId: uuidSchema,
    referenceTimestampIso: z.string().min(1),
    businessTimezone: z.literal("Asia/Kolkata"),
    objectiveType: intentObjectiveTypeSchema,
    entity: intentEntityTypeSchema,
    subObjectives: z.array(intentObjectiveTypeSchema).max(3),
    resolvedDateRange: resolvedDateIntervalSchema.nullable().optional(),
    resolvedComparisonPeriodA: resolvedDateIntervalSchema.nullable().optional(),
    resolvedComparisonPeriodB: resolvedDateIntervalSchema.nullable().optional(),
    normalizedMoneyFilter: normalizedMoneyFilterSchema.nullable().optional(),
    normalizedPriceAdjustment: normalizedPriceAdjustmentSchema.nullable().optional(),
    normalizedStockTarget: normalizedStockTargetSchema.nullable().optional(),
    normalizedFilters: z.record(z.string(), z.unknown()),
    resolvedEntities: z
      .object({
        productIds: z.array(uuidSchema),
        categoryId: uuidSchema.optional(),
        categorySlug: z.string().optional(),
        supplierIds: z.array(uuidSchema),
        reportId: uuidSchema.optional(),
      })
      .strict(),
    canonicalScopeFingerprint: z.string().min(16),
    requestedOutputs: z.array(intentOutputTypeSchema),
    requiredPermissions: z.array(permissionCodeSchema),
    requiresHumanApproval: z.boolean(),
    autonomousExecutionBlockedByPhase: z.boolean(),
    candidateActionIds: z.array(actionIdSchema),
    promptVersion: z.string().min(1),
    providerId: z.string().min(1),
    modelId: z.string().min(1),
  })
  .strict();

export type NormalizedIntent = z.infer<typeof normalizedIntentSchema>;
