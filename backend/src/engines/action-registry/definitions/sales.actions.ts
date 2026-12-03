import {
  salesCompareInputSchema,
  salesCompareOutputSchema,
  salesGetSummaryInputSchema,
  salesGetSummaryOutputSchema,
} from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
import { defineAction, type AnyActionDefinition } from "../action.types.js";
import type { z } from "zod";

export function createSalesActions(services: BusinessServicesBundle): AnyActionDefinition[] {
  const salesGetSummary = defineAction({
    id: "sales.get_summary",
    version: 1,
    title: "Get Sales Summary & Trends",
    description:
      "Compute net qualifying sales revenue, order counts, units sold, average order value, and optional trends/top products.",
    category: "SALES",
    inputSchema: salesGetSummaryInputSchema,
    outputSchema: salesGetSummaryOutputSchema,
    requiredPermissions: ["sales:read"],
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "SALES_SUMMARY_AVAILABLE",
        scopeKeys: ["from", "to", "categorySlug", "categoryId"],
        description: "Qualifying sales summary metrics computed in INR (Asia/Kolkata).",
      },
    ],
    inputPorts: [
      { key: "from", type: "DATE_WINDOW", required: false, description: "Start date (IST)" },
      { key: "to", type: "DATE_WINDOW", required: false, description: "End date (IST)" },
      { key: "categorySlug", type: "STRING", required: false, description: "Category slug filter" },
    ],
    outputPorts: [
      {
        key: "summary",
        type: "SALES_SUMMARY_RESULT",
        description: "SalesSummaryResult metrics",
      },
      {
        key: "topProducts",
        type: "SALES_SUMMARY_RESULT",
        description: "Optional ranked top products",
      },
    ],
    dependencies: [],
    cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 1 }),
    timeoutMs: 10_000,
    retryPolicy: {
      retryable: true,
      maxAttempts: 2,
      retryableErrorCodes: ["ACTION_TIMEOUT", "ACTION_DEPENDENCY_UNAVAILABLE"],
      backoffStrategy: "FIXED",
      backoffMs: 250,
      requiresStateVerificationBeforeRetry: false,
      requiresIdempotencyKey: false,
    },
    idempotency: {
      policy: "NOT_REQUIRED",
      scopeDescription: "Read-only sales aggregation.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "FILTER_SCHEMA_CHECK",
      mutatesState: false,
      readbackChecks: ["Only CONFIRMED/FULFILLED orders with SUCCEEDED payment counted"],
    },
    businessServiceName: "SalesService.getSalesSummary / getSalesTrends / getTopProducts",
    handler: async (input: z.infer<typeof salesGetSummaryInputSchema>, ctx) => {
      const bCtx = toBusinessAuthorizationContext(ctx);
      const summary = await services.salesService.getSalesSummary(bCtx, {
        from: input.from,
        to: input.to,
        categoryId: input.categoryId,
        categorySlug: input.categorySlug,
      });

      const topProducts = input.includeTopProductsLimit
        ? (
            await services.salesService.getTopProducts(bCtx, {
              from: input.from,
              to: input.to,
              limit: input.includeTopProductsLimit,
              categorySlug: input.categorySlug,
            })
          ).items
        : undefined;

      const trends = input.trendGranularity
        ? (
            await services.salesService.getSalesTrends(bCtx, {
              from: input.from,
              to: input.to,
              granularity: input.trendGranularity,
              categorySlug: input.categorySlug,
            })
          ).points
        : undefined;

      return {
        summary,
        ...(topProducts ? { topProducts } : {}),
        ...(trends ? { trends } : {}),
      };
    },
  });

  const salesCompare = defineAction({
    id: "sales.compare",
    version: 1,
    title: "Compare Sales Periods",
    description:
      "Compare two IST date windows side-by-side with exact INR delta, safe zero-base percentage change, and top products.",
    category: "SALES",
    inputSchema: salesCompareInputSchema,
    outputSchema: salesCompareOutputSchema,
    requiredPermissions: ["sales:read"],
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "SALES_COMPARISON_AVAILABLE",
        scopeKeys: ["periodA", "periodB", "categorySlug"],
        description: "Period-over-period sales comparison and top products calculated.",
      },
    ],
    inputPorts: [
      {
        key: "periodA",
        type: "DATE_WINDOW",
        required: true,
        description: "Baseline period window",
      },
      {
        key: "periodB",
        type: "DATE_WINDOW",
        required: true,
        description: "Comparison period window",
      },
      {
        key: "categorySlug",
        type: "STRING",
        required: false,
        description: "Optional category slug",
      },
    ],
    outputPorts: [
      {
        key: "delta",
        type: "SALES_COMPARISON_RESULT",
        description: "Absolute INR revenue diff and percentage change",
      },
      {
        key: "topProductsInPeriodB",
        type: "SALES_COMPARISON_RESULT",
        description: "Top selling products in Period B",
      },
    ],
    dependencies: [],
    cost: createActionCost({ baseCost: 1, databaseCost: 2, computationCost: 2 }),
    timeoutMs: 12_000,
    retryPolicy: {
      retryable: true,
      maxAttempts: 2,
      retryableErrorCodes: ["ACTION_TIMEOUT", "ACTION_DEPENDENCY_UNAVAILABLE"],
      backoffStrategy: "FIXED",
      backoffMs: 250,
      requiresStateVerificationBeforeRetry: false,
      requiresIdempotencyKey: false,
    },
    idempotency: {
      policy: "NOT_REQUIRED",
      scopeDescription: "Read-only period comparison.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "FILTER_SCHEMA_CHECK",
      mutatesState: false,
      readbackChecks: [
        "Zero-revenue Period A returns percentageChange=null and percentageChangeAvailable=false",
      ],
    },
    businessServiceName: "SalesService.compareSalesPeriods",
    handler: async (input: z.infer<typeof salesCompareInputSchema>, ctx) => {
      return services.salesService.compareSalesPeriods(toBusinessAuthorizationContext(ctx), input);
    },
  });

  return [salesGetSummary, salesCompare];
}
