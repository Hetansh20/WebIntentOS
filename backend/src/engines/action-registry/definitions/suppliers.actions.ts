import {
  suppliersResolveInputSchema,
  suppliersResolveOutputSchema,
  type SupplierSummaryDto,
} from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
import { defineAction, type AnyActionDefinition } from "../action.types.js";
import type { z } from "zod";

export function createSupplierActions(services: BusinessServicesBundle): AnyActionDefinition[] {
  const suppliersResolve = defineAction({
    id: "suppliers.resolve",
    version: 1,
    title: "Resolve Eligible Suppliers",
    description:
      "Resolve active default supplier relationships and lead times for requested products, categories, or supplier IDs.",
    category: "SUPPLIERS",
    inputSchema: suppliersResolveInputSchema,
    outputSchema: suppliersResolveOutputSchema,
    requiredPermissions: ["suppliers:read"],
    dynamicPermissionResolver: (input: z.infer<typeof suppliersResolveInputSchema>) =>
      input.productIds?.length || input.categorySlug ? ["products:read"] : [],
    dynamicPermissionHint:
      "Resolving suppliers from productIds or categorySlug additionally requires products:read.",
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "SUPPLIERS_RESOLVED",
        scopeKeys: ["productIds", "supplierIds", "categorySlug", "activeOnly"],
        description: "Eligible active suppliers and product groupings resolved.",
      },
    ],
    inputPorts: [
      {
        key: "productIds",
        type: "PRODUCT_ID_LIST",
        required: false,
        maxItems: 100,
        description: "Product UUIDs to map to default suppliers",
      },
      {
        key: "supplierIds",
        type: "SUPPLIER_ID_LIST",
        required: false,
        maxItems: 50,
        description: "Explicit supplier UUIDs to resolve",
      },
      { key: "categorySlug", type: "STRING", required: false, description: "Category slug filter" },
    ],
    outputPorts: [
      {
        key: "suppliers",
        type: "SUPPLIER_RESOLUTION_RESULT",
        description: "Resolved SupplierSummaryDto records",
      },
      {
        key: "resolvedSupplierCount",
        type: "NUMBER",
        description: "Count of resolved eligible suppliers",
      },
    ],
    dependencies: [
      {
        actionId: "products.search",
        optional: true,
        outputPortKey: "productIds",
        targetInputKey: "productIds",
        compatibleTypes: ["PRODUCT_ID_LIST"],
      },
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
      scopeDescription: "Read-only supplier resolution.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "FILTER_SCHEMA_CHECK",
      mutatesState: false,
      readbackChecks: ["Inactive suppliers excluded cleanly", "Authorized vendor metadata only"],
    },
    businessServiceName: "SuppliersService.resolveSuppliersForProducts / getSupplierById",
    handler: async (input: z.infer<typeof suppliersResolveInputSchema>, ctx) => {
      const bCtx = toBusinessAuthorizationContext(ctx);
      let targetProductIds = input.productIds ? [...input.productIds] : [];

      if (targetProductIds.length === 0 && input.categorySlug) {
        const prodList = await services.productsService.listProducts(bCtx, {
          categorySlug: input.categorySlug,
          isActive: input.activeOnly,
          page: 1,
          limit: 100,
          sortBy: "name",
          sortOrder: "asc",
        });
        targetProductIds = prodList.items.map((p) => p.id);
      }

      if (targetProductIds.length > 0) {
        const resolved = await services.suppliersService.resolveSuppliersForProducts(
          bCtx,
          targetProductIds,
        );
        const supplierDtos = new Map<string, SupplierSummaryDto>();
        const groupsWithDtos = [];
        for (const group of resolved.groups) {
          let dto = supplierDtos.get(group.supplierId);
          if (!dto) {
            dto = await services.suppliersService.getSupplierById(bCtx, group.supplierId);
            supplierDtos.set(group.supplierId, dto);
          }
          const productDetails = await Promise.all(
            group.productIds.map((pid) => services.productsService.getProductById(bCtx, pid)),
          );
          groupsWithDtos.push({
            supplier: dto,
            productIds: group.productIds,
            skus: productDetails.map((p) => p.sku),
          });
        }

        const excludedProducts = await Promise.all(
          resolved.excluded.map(async (ex) => {
            try {
              const prod = await services.productsService.getProductById(bCtx, ex.productId);
              return {
                productId: ex.productId,
                sku: prod.sku,
                productName: prod.name,
                reason: ex.reason,
              };
            } catch {
              return {
                productId: ex.productId,
                sku: "UNKNOWN",
                productName: "Unknown product",
                reason: ex.reason,
              };
            }
          }),
        );

        const suppliers = [...supplierDtos.values()];
        return {
          suppliers,
          supplierGroups: groupsWithDtos,
          excludedProducts,
          resolvedSupplierCount: suppliers.length,
        };
      }

      // Direct supplierIds lookup
      const resolvedSuppliers: SupplierSummaryDto[] = [];
      for (const supId of input.supplierIds ?? []) {
        const dto = await services.suppliersService.getSupplierById(bCtx, supId);
        if (!input.activeOnly || dto.isActive) {
          resolvedSuppliers.push(dto);
        }
      }

      return {
        suppliers: resolvedSuppliers,
        supplierGroups: resolvedSuppliers.map((sup) => ({
          supplier: sup,
          productIds: [],
          skus: [],
        })),
        excludedProducts: [],
        resolvedSupplierCount: resolvedSuppliers.length,
      };
    },
  });

  return [suppliersResolve];
}
