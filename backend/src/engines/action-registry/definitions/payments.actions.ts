import {
  paymentsAnalyzeFailuresInputSchema,
  paymentsAnalyzeFailuresOutputSchema,
  paymentsSearchInputSchema,
  paymentsSearchOutputSchema,
} from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
import { buildCanonicalScope } from "../action-scope.js";
import { defineAction, type AnyActionDefinition } from "../action.types.js";
import type { z } from "zod";

export function createPaymentActions(services: BusinessServicesBundle): AnyActionDefinition[] {
  const paymentsSearch = defineAction({
    id: "payments.search",
    version: 1,
    title: "Search Payment Transactions",
    description:
      "Retrieve payment transactions filtered by status, method, amount operator/range, date window, or failure code.",
    category: "PAYMENTS",
    inputSchema: paymentsSearchInputSchema,
    outputSchema: paymentsSearchOutputSchema,
    requiredPermissions: ["payments:read"],
    riskLevel: "MEDIUM",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "PAYMENT_MATCHES_AVAILABLE",
        scopeKeys: [
          "status",
          "method",
          "failureCode",
          "from",
          "to",
          "amountOperator",
          "amountValue",
          "page",
          "limit",
        ],
        description: "Authorized payment transaction records matching filter scope are retrieved.",
      },
    ],
    inputPorts: [
      {
        key: "status",
        type: "STRING",
        required: false,
        enumValues: ["PENDING", "SUCCEEDED", "FAILED", "REFUNDED"],
        description: "PaymentStatus filter",
      },
      {
        key: "method",
        type: "STRING",
        required: false,
        enumValues: ["UPI", "CARD", "NETBANKING", "WALLET"],
        description: "PaymentMethod filter",
      },
      { key: "from", type: "DATE_WINDOW", required: false, description: "Start date (IST)" },
      { key: "to", type: "DATE_WINDOW", required: false, description: "End date (IST)" },
    ],
    outputPorts: [
      {
        key: "paymentIds",
        type: "PAYMENT_ID_LIST",
        maxItems: 100,
        description: "Current-page matched payment UUIDs",
      },
      { key: "matchingCount", type: "NUMBER", description: "Total matched payments" },
      { key: "returnedCount", type: "NUMBER", description: "Current-page returned payments" },
      {
        key: "isCompleteDataset",
        type: "BOOLEAN",
        description: "True only if returnedCount === matchingCount on page 1",
      },
    ],
    dependencies: [],
    cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 }),
    timeoutMs: 8_000,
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
      scopeDescription: "Read-only payment transaction search.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "FILTER_SCHEMA_CHECK",
      mutatesState: false,
      readbackChecks: ["Strict operator/date window applied", "No gateway secrets exposed"],
    },
    businessServiceName: "PaymentsService.listPayments",
    handler: async (input: z.infer<typeof paymentsSearchInputSchema>, ctx) => {
      const res = await services.paymentsService.listPayments(
        toBusinessAuthorizationContext(ctx),
        input,
      );
      const { fingerprint } = buildCanonicalScope(
        "payments.search",
        input as Record<string, unknown>,
        { excludePagination: true, resolveRelativeDates: true },
      );
      return {
        items: res.items,
        pagination: res.pagination,
        paymentIds: res.items.map((p) => p.id),
        matchingCount: res.pagination.totalItems,
        returnedCount: res.items.length,
        isCompleteDataset:
          res.pagination.page === 1 && res.items.length === res.pagination.totalItems,
        canonicalFilterScopeId: fingerprint,
      };
    },
  });

  const paymentsAnalyzeFailures = defineAction({
    id: "payments.analyze_failures",
    version: 1,
    title: "Analyze Failed Payments",
    description:
      "Aggregate all failed payments across the full matching dataset by failure code, count, and total INR.",
    category: "PAYMENTS",
    inputSchema: paymentsAnalyzeFailuresInputSchema,
    outputSchema: paymentsAnalyzeFailuresOutputSchema,
    requiredPermissions: ["payments:read"],
    riskLevel: "MEDIUM",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "PAYMENT_FAILURES_ANALYZED",
        scopeKeys: [
          "from",
          "to",
          "lastDays",
          "amountOperator",
          "thresholdAmountInr",
          "method",
          "failureCode",
          "referenceDateIso",
        ],
        description: "Full-dataset failed payment totals and failure-code breakdown computed.",
      },
    ],
    inputPorts: [
      { key: "lastDays", type: "NUMBER", required: false, description: "Lookback window in days" },
      { key: "from", type: "DATE_WINDOW", required: false, description: "Start date (IST)" },
      { key: "to", type: "DATE_WINDOW", required: false, description: "End date (IST)" },
      {
        key: "amountOperator",
        type: "STRING",
        required: false,
        enumValues: ["GT", "GTE", "LT", "LTE", "EQ"],
        description: "Comparison operator (GT/GTE/LT/LTE/EQ)",
      },
      {
        key: "thresholdAmountInr",
        type: "NUMBER",
        required: false,
        description: "Amount threshold in INR",
      },
    ],
    outputPorts: [
      {
        key: "summary",
        type: "PAYMENT_ANALYSIS_SUMMARY",
        description: "Aggregate count, INR total, and distinct failure codes",
      },
      {
        key: "failureBreakdown",
        type: "PAYMENT_ANALYSIS_SUMMARY",
        description: "Per-failureCode counts and INR amounts",
      },
      {
        key: "reportFilter",
        type: "PAYMENT_FILTER",
        description: "Validated payment filter criteria compatible with reports.generate.filters",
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
      scopeDescription: "Read-only full-dataset failure aggregation.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "FILTER_SCHEMA_CHECK",
      mutatesState: false,
      readbackChecks: [
        "Aggregation runs over full filtered dataset, not single page",
        "Strict GT operator excludes threshold equality",
      ],
    },
    businessServiceName: "PaymentsService.analyzePaymentFailures",
    handler: async (input: z.infer<typeof paymentsAnalyzeFailuresInputSchema>, ctx) => {
      const result = await services.paymentsService.analyzePaymentFailures(
        toBusinessAuthorizationContext(ctx),
        input,
      );
      const reportFilter = {
        amountOperator: input.amountOperator,
        thresholdAmountInr: input.thresholdAmountInr,
        ...(input.from ? { from: input.from } : {}),
        ...(input.to ? { to: input.to } : {}),
        ...(input.lastDays !== undefined ? { lastDays: input.lastDays } : {}),
        ...(input.method ? { method: input.method } : {}),
        ...(input.failureCode ? { failureCode: input.failureCode } : {}),
        ...(input.referenceDateIso ? { referenceDateIso: input.referenceDateIso } : {}),
      };
      const { fingerprint } = buildCanonicalScope("payments.analyze_failures", reportFilter, {
        resolveRelativeDates: true,
      });
      return {
        ...result,
        reportFilter,
        canonicalFilterScopeId: fingerprint,
      };
    },
  });

  return [paymentsSearch, paymentsAnalyzeFailures];
}
