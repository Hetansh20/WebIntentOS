import {
  productsCompareInputSchema,
  productsCompareOutputSchema,
  productsSearchInputSchema,
  productsSearchOutputSchema,
  productsUpdatePriceInputSchema,
  productsUpdatePriceOutputSchema,
} from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
import { buildCanonicalScope } from "../action-scope.js";
import { defineAction, type AnyActionDefinition } from "../action.types.js";
import type { z } from "zod";

export function createProductActions(services: BusinessServicesBundle): AnyActionDefinition[] {
  const productsSearch = defineAction({
    id: "products.search",
    version: 1,
    title: "Search Catalog Products",
    description:
      "Search and filter active or inactive products by keyword, category, tier, price range, or supplier.",
    category: "PRODUCTS",
    inputSchema: productsSearchInputSchema,
    outputSchema: productsSearchOutputSchema,
    requiredPermissions: ["products:read"],
    dynamicPermissionResolver: (input: z.infer<typeof productsSearchInputSchema>) =>
      input.supplierId || (input.supplierIds && input.supplierIds.length > 0)
        ? ["suppliers:read"]
        : [],
    dynamicPermissionHint: "Filtering by supplierId or supplierIds additionally requires suppliers:read.",
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "PRODUCTS_RESOLVED",
        scopeKeys: [
          "q",
          "categorySlug",
          "categoryId",
          "supplierId",
          "supplierIds",
          "isPremium",
          "isActive",
          "minPrice",
          "maxPrice",
          "page",
          "limit",
        ],
        description: "Catalog products matching the specified filter scope are resolved.",
      },
    ],
    inputPorts: [
      { key: "q", type: "STRING", required: false, description: "Search term for SKU or name" },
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
      { key: "isPremium", type: "BOOLEAN", required: false, description: "Premium tier filter" },
      { key: "isActive", type: "BOOLEAN", required: false, description: "Active SKU filter" },
      {
        key: "minPrice",
        type: "NUMBER",
        required: false,
        description: "Minimum INR price filter",
      },
      {
        key: "maxPrice",
        type: "NUMBER",
        required: false,
        description: "Maximum INR price filter",
      },
    ],
    outputPorts: [
      {
        key: "productIds",
        type: "PRODUCT_ID_LIST",
        maxItems: 100,
        description:
          "Current-page matched product UUIDs (check isCompleteDataset before assuming full scope)",
      },
      { key: "matchingCount", type: "NUMBER", description: "Total matched product count" },
      { key: "returnedCount", type: "NUMBER", description: "Current-page returned product count" },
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
      scopeDescription: "Read-only catalog query.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "FILTER_SCHEMA_CHECK",
      mutatesState: false,
      readbackChecks: ["Output schema matches productDtoSchema", "Pagination totals consistent"],
    },
    businessServiceName: "ProductsService.listProducts",
    handler: async (input: z.infer<typeof productsSearchInputSchema>, ctx) => {
      const res = await services.productsService.listProducts(
        toBusinessAuthorizationContext(ctx),
        input,
      );
      const { fingerprint } = buildCanonicalScope(
        "products.search",
        input as Record<string, unknown>,
        { excludePagination: true },
      );
      return {
        items: res.items,
        pagination: res.pagination,
        productIds: res.items.map((p) => p.id),
        matchingCount: res.pagination.totalItems,
        returnedCount: res.items.length,
        isCompleteDataset:
          res.pagination.page === 1 && res.items.length === res.pagination.totalItems,
        canonicalFilterScopeId: fingerprint,
        appliedFilters: {
          ...(input.q ? { q: input.q } : {}),
          ...(input.categorySlug ? { categorySlug: input.categorySlug } : {}),
          ...(input.categoryId ? { categoryId: input.categoryId } : {}),
          ...(input.supplierId ? { supplierId: input.supplierId } : {}),
          ...(input.isPremium !== undefined ? { isPremium: input.isPremium } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.minPrice !== undefined ? { minPrice: input.minPrice } : {}),
          ...(input.maxPrice !== undefined ? { maxPrice: input.maxPrice } : {}),
        },
      };
    },
  });

  const productsCompare = defineAction({
    id: "products.compare",
    version: 1,
    title: "Compare Selected Products",
    description:
      "Compare 2 to 10 resolved products side-by-side for pricing, spread, category, and stock.",
    category: "PRODUCTS",
    inputSchema: productsCompareInputSchema,
    outputSchema: productsCompareOutputSchema,
    requiredPermissions: ["products:read"],
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [
      {
        factType: "PRODUCTS_RESOLVED",
        preconditionClass: "DATA_DEPENDENCY",
        scopeKeys: ["ids"],
        required: true,
        description: "At least 2 valid product UUIDs must be resolved before comparison.",
      },
    ],
    effects: [
      {
        factType: "PRODUCTS_RESOLVED",
        scopeKeys: ["ids"],
        description: "Normalized product comparison matrix and price spread computed.",
      },
    ],
    inputPorts: [
      {
        key: "ids",
        type: "PRODUCT_ID_LIST",
        required: true,
        minItems: 2,
        maxItems: 10,
        description: "2 to 10 unique product UUIDs to compare",
      },
    ],
    outputPorts: [
      {
        key: "products",
        type: "PRODUCT_COMPARISON_RESULT",
        maxItems: 10,
        description: "Compared ProductDto records",
      },
    ],
    dependencies: [
      {
        actionId: "products.search",
        optional: true,
        outputPortKey: "productIds",
        targetInputKey: "ids",
        compatibleTypes: ["PRODUCT_ID_LIST"],
      },
    ],
    cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 1 }),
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
      scopeDescription: "Read-only product comparison.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "FILTER_SCHEMA_CHECK",
      mutatesState: false,
      readbackChecks: ["Returned product count matches unique input IDs"],
    },
    businessServiceName: "ProductsService.compareProducts",
    handler: async (input: z.infer<typeof productsCompareInputSchema>, ctx) => {
      return services.productsService.compareProducts(
        toBusinessAuthorizationContext(ctx),
        input.ids,
      );
    },
  });

  const productsUpdatePrice = defineAction({
    id: "products.update_price",
    version: 1,
    title: "Update Product Prices",
    description:
      "Prepare an exact before/after price preview (persists a scoped OperationConfirmation record without mutating catalog prices); autonomous EXECUTE is blocked until Phase 10.",
    category: "PRODUCTS",
    inputSchema: productsUpdatePriceInputSchema,
    outputSchema: productsUpdatePriceOutputSchema,
    requiredPermissions: ["products:read", "products:update_price"],
    riskLevel: "HIGH",
    sideEffect: "BUSINESS_MUTATION",
    approvalPolicy: "REQUIRED",
    preconditions: [
      {
        factType: "PRODUCTS_RESOLVED",
        preconditionClass: "DATA_DEPENDENCY",
        scopeKeys: ["selection"],
        required: false,
        description: "Target products or category scope must be specified.",
      },
      {
        factType: "BUSINESS_CHANGE_APPROVED",
        preconditionClass: "SECURITY_APPROVAL",
        scopeKeys: ["confirmationId"],
        required: true,
        description: "EXECUTE stage requires a server-validated approval capability.",
      },
    ],
    effects: [
      {
        factType: "PRICE_PREVIEW_AVAILABLE",
        scopeKeys: ["selection", "operation"],
        description: "Exact before/after INR preview generated for PREPARE stage.",
      },
      {
        factType: "PRODUCT_PRICES_UPDATED",
        scopeKeys: ["confirmationId"],
        description: "Catalog unit prices updated transactionally in PostgreSQL.",
      },
    ],
    inputPorts: [
      {
        key: "request",
        type: "PRICE_ADJUSTMENT_REQUEST",
        required: false,
        description: "Price preview selection and adjustment payload (PREPARE mode)",
      },
      {
        key: "confirmationId",
        type: "CONFIRMATION_ID",
        required: false,
        description: "Server-issued confirmation UUID (EXECUTE mode)",
      },
    ],
    outputPorts: [
      {
        key: "preview",
        type: "MUTATION_PREVIEW_RESULT",
        description: "Before/after preview payload with confirmationId",
      },
      {
        key: "result",
        type: "MUTATION_EXECUTED_RESULT",
        description: "Verified confirmed update result",
      },
    ],
    dependencies: [],
    cost: createActionCost({
      baseCost: 1,
      databaseCost: 2,
      computationCost: 0,
      mutationCost: 1,
      interactionCost: 1,
    }),
    timeoutMs: 12_000,
    retryPolicy: {
      retryable: true,
      maxAttempts: 2,
      retryableErrorCodes: ["ACTION_TIMEOUT"],
      backoffStrategy: "FIXED",
      backoffMs: 500,
      requiresStateVerificationBeforeRetry: true,
      requiresIdempotencyKey: true,
    },
    idempotency: {
      policy: "REQUIRED",
      scopeDescription:
        "Scoped by confirmationId and Idempotency-Key in OperationConfirmationService.",
      keyHeaderSupported: true,
    },
    verification: {
      strategy: "RECORD_READBACK",
      mutatesState: true,
      readbackChecks: [
        "Affected Product rows match proposed newPriceInr",
        "Product version incremented",
        "Historical OrderItem unitPriceInr unchanged",
      ],
    },
    businessServiceName: "ProductsService.previewPriceAdjustment / confirmPriceAdjustment",
    handler: async (input: z.infer<typeof productsUpdatePriceInputSchema>, ctx) => {
      const bCtx = toBusinessAuthorizationContext(ctx);
      if (input.mode === "PREPARE") {
        const preview = await services.productsService.previewPriceAdjustment(bCtx, input.request);
        return { stage: "PREVIEW" as const, preview };
      }
      const result = await services.productsService.confirmPriceAdjustment(bCtx, {
        confirmationId: input.confirmationId,
      });
      return { stage: "EXECUTED" as const, result };
    },
  });

  return [productsSearch, productsCompare, productsUpdatePrice];
}
