import { ordersSearchInputSchema, ordersSearchOutputSchema } from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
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
        scopeKeys: ["status", "q", "from", "to", "minTotal", "maxTotal"],
        description: "Authorized order summaries matching query scope are retrieved.",
      },
    ],
    inputPorts: [
      { key: "q", type: "STRING", required: false, description: "Search order # or customer" },
      { key: "status", type: "ENUM", required: false, description: "OrderStatus filter" },
      { key: "from", type: "DATE_WINDOW", required: false, description: "Start date (IST)" },
      { key: "to", type: "DATE_WINDOW", required: false, description: "End date (IST)" },
    ],
    outputPorts: [
      {
        key: "orderIds",
        type: "UUID_ARRAY",
        maxItems: 100,
        description: "Matched order UUIDs",
      },
      { key: "matchingCount", type: "NUMBER", description: "Total matched orders" },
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
      return {
        items: res.items,
        pagination: res.pagination,
        orderIds: res.items.map((o) => o.id),
        matchingCount: res.pagination.totalItems,
      };
    },
  });

  return [ordersSearch];
}
