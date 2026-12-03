import { ordersSearchInputSchema, ordersSearchOutputSchema } from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
import { buildCanonicalScope } from "../action-scope.js";
import { defineAction, type AnyActionDefinition } from "../action.types.js";
import type { z } from "zod";

export function createOrderActions(services: BusinessServicesBundle): AnyActionDefinition[] {
  const ordersSearch = defineAction({
    id: "orders.search",
    version: 1,
    title: "Search Customer Orders",
    description:
      "Retrieve customer orders with status, date window, total range, and minimized customer summaries (no payment PII).",
    category: "ORDERS",
    inputSchema: ordersSearchInputSchema,
    outputSchema: ordersSearchOutputSchema,
    requiredPermissions: ["orders:read"],
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "ORDER_MATCHES_AVAILABLE",
        scopeKeys: ["status", "q", "from", "to", "minTotal", "maxTotal", "page", "limit"],
        description: "Authorized order summaries matching query scope are retrieved.",
      },
    ],
    inputPorts: [
      { key: "q", type: "STRING", required: false, description: "Search order # or customer" },
      {
        key: "status",
        type: "STRING",
        required: false,
        enumValues: ["PENDING", "CONFIRMED", "FULFILLED", "CANCELLED"],
        description: "OrderStatus filter",
      },
      { key: "from", type: "DATE_WINDOW", required: false, description: "Start date (IST)" },
      { key: "to", type: "DATE_WINDOW", required: false, description: "End date (IST)" },
    ],
    outputPorts: [
      {
        key: "orderIds",
        type: "ORDER_ID_LIST",
        maxItems: 100,
        description: "Current-page matched order UUIDs",
      },
      { key: "matchingCount", type: "NUMBER", description: "Total matched orders" },
      { key: "returnedCount", type: "NUMBER", description: "Current-page returned orders" },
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
      scopeDescription: "Read-only order lookup.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "FILTER_SCHEMA_CHECK",
      mutatesState: false,
      readbackChecks: ["No payment fields leaked in order summary output"],
    },
    businessServiceName: "OrdersService.listOrders",
    handler: async (input: z.infer<typeof ordersSearchInputSchema>, ctx) => {
      const res = await services.ordersService.listOrders(
        toBusinessAuthorizationContext(ctx),
        input,
      );
      const { fingerprint } = buildCanonicalScope(
        "orders.search",
        input as Record<string, unknown>,
        { excludePagination: true, resolveRelativeDates: true },
      );
      return {
        items: res.items,
        pagination: res.pagination,
        orderIds: res.items.map((o) => o.id),
        matchingCount: res.pagination.totalItems,
        returnedCount: res.items.length,
        isCompleteDataset:
          res.pagination.page === 1 && res.items.length === res.pagination.totalItems,
        canonicalFilterScopeId: fingerprint,
      };
    },
  });

  return [ordersSearch];
}
