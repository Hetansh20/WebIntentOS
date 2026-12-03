import {
  inventoryCalculateReorderInputSchema,
  inventoryCalculateReorderOutputSchema,
  inventorySearchInputSchema,
  inventorySearchOutputSchema,
} from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
import { defineAction, type AnyActionDefinition } from "../action.types.js";
import type { z } from "zod";

export function createInventoryActions(services: BusinessServicesBundle): AnyActionDefinition[] {
  const inventorySearch = defineAction({
    id: "inventory.search",
    version: 1,
    title: "Search Inventory Stock Levels",
    description:
      "Retrieve current available stock, on-hand, reserved quantities, and reorder thresholds.",
    category: "INVENTORY",
    inputSchema: inventorySearchInputSchema,
    outputSchema: inventorySearchOutputSchema,
    requiredPermissions: ["inventory:read"],
    dynamicPermissionResolver: (input: z.infer<typeof inventorySearchInputSchema>) =>
      input.supplierId ? ["suppliers:read"] : [],
    dynamicPermissionHint:
      "Filtering inventory by supplierId additionally requires suppliers:read.",
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "INVENTORY_MATCHES_AVAILABLE",
        scopeKeys: ["q", "categorySlug", "stockStatus", "zeroOnly", "belowStock"],
        description: "Available-stock inventory rows matching filter criteria are retrieved.",
      },
    ],
    inputPorts: [
      { key: "q", type: "STRING", required: false, description: "Search SKU or product name" },
      { key: "categorySlug", type: "STRING", required: false, description: "Category slug filter" },
      { key: "belowStock", type: "NUMBER", required: false, description: "Threshold ceiling" },
      { key: "zeroOnly", type: "BOOLEAN", required: false, description: "Zero stock filter" },
    ],
    outputPorts: [
      {
        key: "productIds",
        type: "UUID_ARRAY",
        maxItems: 100,
        description: "Matched inventory product UUIDs",
      },
      { key: "matchingCount", type: "NUMBER", description: "Total matched inventory items" },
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
      scopeDescription: "Read-only stock query.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "FILTER_SCHEMA_CHECK",
      mutatesState: false,
      readbackChecks: ["availableStock equals max(0, quantityOnHand - reservedQuantity)"],
    },
    businessServiceName: "InventoryService.listInventory",
    handler: async (input: z.infer<typeof inventorySearchInputSchema>, ctx) => {
      const res = await services.inventoryService.listInventory(
        toBusinessAuthorizationContext(ctx),
        input,
      );
      return {
        items: res.items,
        pagination: res.pagination,
        productIds: res.items.map((item) => item.productId),
        matchingCount: res.pagination.totalItems,
      };
    },
  });

  const inventoryCalculateReorder = defineAction({
    id: "inventory.calculate_reorder",
    version: 1,
    title: "Calculate Replenishment Quantities",
    description:
      "Compute non-mutating reorder quantities (max(0, targetStock - availableStock)) and supplier groupings.",
    category: "INVENTORY",
    inputSchema: inventoryCalculateReorderInputSchema,
    outputSchema: inventoryCalculateReorderOutputSchema,
    requiredPermissions: ["inventory:read"],
    dynamicPermissionResolver: (input: z.infer<typeof inventoryCalculateReorderInputSchema>) =>
      input.supplierIds && input.supplierIds.length > 0 ? ["suppliers:read"] : [],
    dynamicPermissionHint:
      "Passing supplierIds or viewing unredacted supplier groups requires suppliers:read.",
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "REPLENISHMENT_CALCULATED",
        scopeKeys: ["threshold", "targetStock", "categorySlug", "productIds"],
        description: "Replenishment unit requirements calculated cleanly without mutating stock.",
      },
    ],
    inputPorts: [
      { key: "threshold", type: "NUMBER", required: false, description: "Low-stock threshold" },
      { key: "targetStock", type: "NUMBER", required: false, description: "Target stock level" },
      {
        key: "productIds",
        type: "UUID_ARRAY",
        required: false,
        maxItems: 100,
        description: "Optional product UUID filter",
      },
    ],
    outputPorts: [
      {
        key: "supplierGroups",
        type: "JSON_FILTER",
        description: "Supplier-grouped reorder items (empty when user lacks suppliers:read)",
      },
      { key: "totalReorderUnits", type: "NUMBER", description: "Sum of reorder units" },
    ],
    dependencies: [
      {
        actionId: "inventory.search",
        optional: true,
        outputPortKey: "productIds",
        targetInputKey: "productIds",
        compatibleTypes: ["UUID_ARRAY"],
      },
    ],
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
      scopeDescription: "Read-only replenishment calculation.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "FILTER_SCHEMA_CHECK",
      mutatesState: false,
      readbackChecks: [
        "reorderQuantity equals max(0, targetStock - availableStock)",
        "estimatedCostAvailable is false (no fabricated wholesale cost)",
      ],
    },
    businessServiceName: "InventoryService.previewReplenishment",
    handler: async (input: z.infer<typeof inventoryCalculateReorderInputSchema>, ctx) => {
      return services.inventoryService.previewReplenishment(
        toBusinessAuthorizationContext(ctx),
        input,
      );
    },
  });

  return [inventorySearch, inventoryCalculateReorder];
}
