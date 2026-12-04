import {
  inventoryCalculateReorderInputSchema,
  inventoryCalculateReorderOutputSchema,
  inventorySearchInputSchema,
  inventorySearchOutputSchema,
} from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
import { buildCanonicalScope } from "../action-scope.js";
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
      input.supplierId || (input.supplierIds && input.supplierIds.length > 0)
        ? ["suppliers:read"]
        : [],
    dynamicPermissionHint:
      "Filtering inventory by supplierId or supplierIds additionally requires suppliers:read.",
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "INVENTORY_MATCHES_AVAILABLE",
        scopeKeys: [
          "q",
          "categorySlug",
          "supplierId",
          "supplierIds",
          "stockStatus",
          "zeroOnly",
          "belowStock",
          "activeOnly",
          "page",
          "limit",
        ],
        description: "Available-stock inventory rows matching filter criteria are retrieved.",
      },
    ],
    inputPorts: [
      { key: "q", type: "STRING", required: false, description: "Search SKU or product name" },
      { key: "categorySlug", type: "STRING", required: false, description: "Category slug filter" },
      {
        key: "supplierId",
        type: "SUPPLIER_ID",
        required: false,
        description: "Supplier UUID filter",
      },
      {
        key: "supplierIds",
        type: "SUPPLIER_ID_LIST",
        required: false,
        description: "Multi-supplier UUID list filter",
      },
      { key: "belowStock", type: "NUMBER", required: false, description: "Threshold ceiling" },
      { key: "zeroOnly", type: "BOOLEAN", required: false, description: "Zero stock filter" },
    ],
    outputPorts: [
      {
        key: "productIds",
        type: "PRODUCT_ID_LIST",
        maxItems: 100,
        description: "Current-page matched inventory product UUIDs",
      },
      { key: "matchingCount", type: "NUMBER", description: "Total matched inventory items" },
      {
        key: "returnedCount",
        type: "NUMBER",
        description: "Current-page returned inventory items",
      },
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
      const { fingerprint } = buildCanonicalScope(
        "inventory.search",
        input as Record<string, unknown>,
        { excludePagination: true },
      );
      return {
        items: res.items,
        pagination: res.pagination,
        productIds: res.items.map((item) => item.productId),
        matchingCount: res.pagination.totalItems,
        returnedCount: res.items.length,
        isCompleteDataset:
          res.pagination.page === 1 && res.items.length === res.pagination.totalItems,
        canonicalFilterScopeId: fingerprint,
        appliedFilters: {
          ...(input.q ? { q: input.q } : {}),
          ...(input.categorySlug ? { categorySlug: input.categorySlug } : {}),
          ...(input.supplierId ? { supplierId: input.supplierId } : {}),
          ...(input.stockStatus ? { stockStatus: input.stockStatus } : {}),
          ...(input.zeroOnly !== undefined ? { zeroOnly: input.zeroOnly } : {}),
          ...(input.belowStock !== undefined ? { belowStock: input.belowStock } : {}),
          ...(input.activeOnly !== undefined ? { activeOnly: input.activeOnly } : {}),
        },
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
        scopeKeys: ["threshold", "targetStock", "activeOnly", "productIds", "supplierIds"],
        description: "Replenishment unit requirements calculated cleanly without mutating stock.",
      },
    ],
    inputPorts: [
      { key: "threshold", type: "NUMBER", required: false, description: "Low-stock threshold" },
      { key: "targetStock", type: "NUMBER", required: false, description: "Target stock level" },
      {
        key: "productIds",
        type: "PRODUCT_ID_LIST",
        required: false,
        maxItems: 100,
        description: "Optional product UUID filter",
      },
      {
        key: "supplierIds",
        type: "SUPPLIER_ID_LIST",
        required: false,
        maxItems: 50,
        description: "Optional supplier UUID filter",
      },
    ],
    outputPorts: [
      {
        key: "supplierGroups",
        type: "REPLENISHMENT_RESULT",
        description: "Supplier-grouped reorder items (empty when user lacks suppliers:read)",
      },
      {
        key: "appliedFilters",
        type: "REPLENISHMENT_FILTER",
        description: "Validated replenishment filter criteria",
      },
      { key: "totalReorderUnits", type: "NUMBER", description: "Sum of reorder units" },
    ],
    dependencies: [
      {
        actionId: "inventory.search",
        optional: true,
        outputPortKey: "productIds",
        targetInputKey: "productIds",
        compatibleTypes: ["PRODUCT_ID_LIST"],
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
      const result = await services.inventoryService.previewReplenishment(
        toBusinessAuthorizationContext(ctx),
        input,
      );
      const appliedFilters = {
        threshold: result.threshold,
        targetStock: result.targetStock,
        activeOnly: input.activeOnly,
        ...(input.productIds?.length ? { productIds: input.productIds } : {}),
        ...(input.supplierIds?.length ? { supplierIds: input.supplierIds } : {}),
      };
      const { fingerprint } = buildCanonicalScope("inventory.calculate_reorder", appliedFilters);
      return {
        ...result,
        appliedFilters,
        canonicalFilterScopeId: fingerprint,
      };
    },
  });

  return [inventorySearch, inventoryCalculateReorder];
}
