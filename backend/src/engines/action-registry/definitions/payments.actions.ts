import {
  paymentsAnalyzeFailuresInputSchema,
  paymentsAnalyzeFailuresOutputSchema,
  paymentsSearchInputSchema,
  paymentsSearchOutputSchema,
} from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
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
        ],
        description: "Authorized payment transaction records matching filter scope are retrieved.",
      },
    ],
    inputPorts: [
      { key: "status", type: "ENUM", required: false, description: "PaymentStatus filter" },
      { key: "method", type: "ENUM", required: false, description: "PaymentMethod filter" },
      { key: "from", type: "DATE_WINDOW", required: false, description: "Start date (IST)" },
      { key: "to", type: "DATE_WINDOW", required: false, description: "End date (IST)" },
    ],
    outputPorts: [
      {
        key: "paymentIds",
        type: "UUID_ARRAY",
        maxItems: 100,
        description: "Matched payment UUIDs",
      },
      { key: "matchingCount", type: "NUMBER", description: "Total matched payments" },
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
      return {
        items: res.items,
        pagination: res.pagination,
        paymentIds: res.items.map((p) => p.id),
        matchingCount: res.pagination.totalItems,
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
        scopeKeys: ["from", "to", "lastDays", "amountOperator", "thresholdAmountInr", "method"],
        description: "Full-dataset failed payment totals and failure-code breakdown computed.",
      },
    ],
    inputPorts: [
      { key: "lastDays", type: "NUMBER", required: false, description: "Lookback window in days" },
      { key: "from", type: "DATE_WINDOW", required: false, description: "Start date (IST)" },
      { key: "to", type: "DATE_WINDOW", required: false, description: "End date (IST)" },
      {
        key: "amountOperator",
        type: "ENUM",
        required: false,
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
        type: "JSON_FILTER",
        description: "Aggregate count, INR total, and distinct failure codes",
      },
      {
        key: "failureBreakdown",
        type: "JSON_FILTER",
        description: "Per-failureCode counts and INR amounts",
      },
    ],
    dependencies: [
      {
        actionId: "payments.search",
        optional: true,
        outputPortKey: "paymentIds",
        targetInputKey: "failureCode",
        compatibleTypes: ["STRING"],
      },
    ],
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
      return services.paymentsService.analyzePaymentFailures(
        toBusinessAuthorizationContext(ctx),
        input,
      );
    },
  });

  return [paymentsSearch, paymentsAnalyzeFailures];
}
