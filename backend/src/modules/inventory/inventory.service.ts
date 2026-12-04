import {
  BUSINESS_ERROR_CODES,
  type InventoryAdjustmentRequest,
  type InventoryAdjustmentResultDto,
  type InventoryItemDto,
  type ListInventoryQuery,
  type LowStockQuery,
  type PaginationMeta,
  type ReplenishmentPreviewRequest,
  type ReplenishmentPreviewResultDto,
} from "@intentflow/shared";
import {
  assertServicePermissions,
  assertValidUuid,
  hasServicePermission,
  type BusinessAuthorizationContext,
} from "../../business/authorization-context.js";
import { buildPaginationMeta, computePaginationOffset } from "../../business/pagination.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

const inventoryInclude = {
  product: {
    select: {
      id: true,
      sku: true,
      name: true,
      isActive: true,
      category: {
        select: {
          id: true,
          slug: true,
          name: true,
        },
      },
      defaultSupplier: {
        select: {
          id: true,
          code: true,
          name: true,
          leadTimeDays: true,
          isActive: true,
        },
      },
    },
  },
} as const;

type InventoryWithProduct = Prisma.InventoryGetPayload<{ include: typeof inventoryInclude }>;

export function calculateAvailableStock(quantityOnHand: number, reservedQuantity: number): number {
  return Math.max(0, quantityOnHand - reservedQuantity);
}

export function calculateReorderUnits(availableStock: number, targetStock: number): number {
  return Math.max(0, targetStock - availableStock);
}

export class InventoryService {
  private readonly prisma: PrismaClient;
  private readonly permissionEngine: PermissionEngine;

  constructor(prisma: PrismaClient, permissionEngine: PermissionEngine) {
    this.prisma = prisma;
    this.permissionEngine = permissionEngine;
  }

  private mapDto(row: InventoryWithProduct, includeSupplier: boolean): InventoryItemDto {
    const availableStock = calculateAvailableStock(row.quantityOnHand, row.reservedQuantity);
    return {
      id: row.id,
      productId: row.productId,
      sku: row.product.sku,
      productName: row.product.name,
      categorySlug: row.product.category.slug,
      categoryName: row.product.category.name,
      isProductActive: row.product.isActive,
      quantityOnHand: row.quantityOnHand,
      reservedQuantity: row.reservedQuantity,
      availableStock,
      reorderThreshold: row.reorderThreshold,
      targetStockLevel: row.targetStockLevel,
      isLowStock: availableStock < row.reorderThreshold,
      version: row.version,
      supplier: includeSupplier ? row.product.defaultSupplier : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private buildProductFilter(query: {
    q?: string;
    categoryId?: string;
    categorySlug?: string;
    supplierId?: string;
    supplierIds?: string[];
    activeOnly?: boolean;
  }): Prisma.ProductWhereInput {
    const productWhere: Prisma.ProductWhereInput = {};
    if (query.activeOnly) {
      productWhere.isActive = true;
    }
    if (query.categoryId) {
      productWhere.categoryId = query.categoryId;
    }
    if (query.categorySlug) {
      productWhere.category = { slug: query.categorySlug };
    }
    const effectiveSupplierIds = Array.from(
      new Set([
        ...(query.supplierId ? [query.supplierId] : []),
        ...(query.supplierIds ?? []),
      ]),
    );
    if (effectiveSupplierIds.length === 1) {
      productWhere.defaultSupplierId = effectiveSupplierIds[0];
    } else if (effectiveSupplierIds.length > 1) {
      productWhere.defaultSupplierId = { in: effectiveSupplierIds };
    }
    if (query.q) {
      productWhere.OR = [
        { name: { contains: query.q, mode: "insensitive" } },
        { sku: { contains: query.q, mode: "insensitive" } },
      ];
    }
    return productWhere;
  }

  async listInventory(
    ctx: BusinessAuthorizationContext,
    query: ListInventoryQuery,
  ): Promise<{ items: InventoryItemDto[]; pagination: PaginationMeta }> {
    assertServicePermissions(this.permissionEngine, ctx, ["inventory:read"]);
    const canReadSuppliers = hasServicePermission(this.permissionEngine, ctx, "suppliers:read");

    if ((query.supplierId || (query.supplierIds && query.supplierIds.length > 0)) && !canReadSuppliers) {
      throw new AppError(
        403,
        BUSINESS_ERROR_CODES.PERMISSION_DENIED,
        "Supplier filtering requires the suppliers:read permission.",
      );
    }

    if (
      query.minQuantity !== undefined &&
      query.maxQuantity !== undefined &&
      query.minQuantity > query.maxQuantity
    ) {
      throw new AppError(
        400,
        BUSINESS_ERROR_CODES.VALIDATION_ERROR,
        "minQuantity cannot exceed maxQuantity.",
      );
    }

    const productWhere = this.buildProductFilter(query);
    const where: Prisma.InventoryWhereInput = {
      ...(Object.keys(productWhere).length > 0 ? { product: productWhere } : {}),
    };

    // Fetch matching candidate rows, then apply availableStock (= quantityOnHand - reservedQuantity)
    // and deterministic sorting without conflating quantityOnHand with availableStock.
    const rows = await this.prisma.inventory.findMany({
      where,
      include: inventoryInclude,
    });

    let mapped = rows.map((r) => this.mapDto(r, canReadSuppliers));

    if (query.zeroOnly) {
      mapped = mapped.filter((item) => item.availableStock === 0);
    }
    if (query.belowStock !== undefined) {
      mapped = mapped.filter((item) => item.availableStock < query.belowStock!);
    }
    if (query.minQuantity !== undefined) {
      mapped = mapped.filter((item) => item.availableStock >= query.minQuantity!);
    }
    if (query.maxQuantity !== undefined) {
      mapped = mapped.filter((item) => item.availableStock <= query.maxQuantity!);
    }
    if (query.stockStatus && query.stockStatus !== "ALL") {
      if (query.stockStatus === "OUT_OF_STOCK") {
        mapped = mapped.filter((item) => item.availableStock === 0);
      } else if (query.stockStatus === "LOW_STOCK") {
        mapped = mapped.filter((item) => item.isLowStock);
      } else if (query.stockStatus === "IN_STOCK") {
        mapped = mapped.filter((item) => item.availableStock > 0 && !item.isLowStock);
      }
    }

    const dir = query.sortOrder === "asc" ? 1 : -1;
    mapped.sort((a, b) => {
      let cmp = 0;
      if (query.sortBy === "quantityOnHand") {
        cmp = a.availableStock - b.availableStock;
      } else if (query.sortBy === "updatedAt") {
        cmp = a.updatedAt.localeCompare(b.updatedAt);
      } else if (query.sortBy === "sku") {
        cmp = a.sku.localeCompare(b.sku);
      } else if (query.sortBy === "productName") {
        cmp = a.productName.localeCompare(b.productName);
      }
      if (cmp !== 0) return cmp * dir;
      return a.sku.localeCompare(b.sku);
    });

    const totalItems = mapped.length;
    const { skip, take } = computePaginationOffset(query.page, query.limit);
    const pagedItems = mapped.slice(skip, skip + take);

    return {
      items: pagedItems,
      pagination: buildPaginationMeta(query.page, query.limit, totalItems),
    };
  }

  async listLowStock(
    ctx: BusinessAuthorizationContext,
    query: LowStockQuery,
  ): Promise<{
    threshold: number;
    items: InventoryItemDto[];
    pagination: PaginationMeta;
  }> {
    const result = await this.listInventory(ctx, {
      page: query.page,
      limit: query.limit,
      sortBy: "quantityOnHand",
      sortOrder: "asc",
      belowStock: query.threshold,
      categorySlug: query.categorySlug,
      supplierId: query.supplierId,
      activeOnly: query.activeOnly,
    });
    return {
      threshold: query.threshold,
      ...result,
    };
  }

  async getInventoryByProductId(
    ctx: BusinessAuthorizationContext,
    rawProductId: string,
  ): Promise<InventoryItemDto> {
    assertServicePermissions(this.permissionEngine, ctx, ["inventory:read"]);
    const productId = assertValidUuid(rawProductId, "productId");
    const canReadSuppliers = hasServicePermission(this.permissionEngine, ctx, "suppliers:read");

    const row = await this.prisma.inventory.findUnique({
      where: { productId },
      include: inventoryInclude,
    });

    if (!row) {
      throw new AppError(404, BUSINESS_ERROR_CODES.NOT_FOUND, "Inventory record not found.");
    }

    return this.mapDto(row, canReadSuppliers);
  }

  async previewReplenishment(
    ctx: BusinessAuthorizationContext,
    input: ReplenishmentPreviewRequest,
  ): Promise<ReplenishmentPreviewResultDto> {
    assertServicePermissions(this.permissionEngine, ctx, ["inventory:read"]);
    const canReadSuppliers = hasServicePermission(this.permissionEngine, ctx, "suppliers:read");

    if (input.supplierIds && input.supplierIds.length > 0 && !canReadSuppliers) {
      throw new AppError(
        403,
        BUSINESS_ERROR_CODES.PERMISSION_DENIED,
        "Supplier filtering requires the suppliers:read permission.",
      );
    }

    const productWhere: Prisma.ProductWhereInput = {};
    if (input.productIds && input.productIds.length > 0) {
      productWhere.id = { in: [...new Set(input.productIds)] };
    }
    if (input.categorySlug) {
      productWhere.category = { slug: input.categorySlug };
    }
    if (input.supplierIds && input.supplierIds.length > 0) {
      productWhere.defaultSupplierId = { in: [...new Set(input.supplierIds)] };
    }

    const rows = await this.prisma.inventory.findMany({
      where: Object.keys(productWhere).length > 0 ? { product: productWhere } : undefined,
      include: inventoryInclude,
      orderBy: [{ product: { sku: "asc" } }],
    });

    const flatItems: ReplenishmentPreviewResultDto["flatItems"] = [];
    const excludedProducts: ReplenishmentPreviewResultDto["excludedProducts"] = [];
    const supplierGroupMap = new Map<
      string,
      ReplenishmentPreviewResultDto["supplierGroups"][number]
    >();

    for (const row of rows) {
      const available = calculateAvailableStock(row.quantityOnHand, row.reservedQuantity);
      if (available >= input.threshold) {
        continue;
      }

      if (input.activeOnly && !row.product.isActive) {
        excludedProducts.push({
          productId: row.productId,
          sku: row.product.sku,
          productName: row.product.name,
          reason: "Product is inactive",
        });
        continue;
      }

      const reorderQty = calculateReorderUnits(available, input.targetStock);
      if (reorderQty <= 0) {
        continue;
      }

      if (canReadSuppliers && !row.product.defaultSupplier.isActive) {
        excludedProducts.push({
          productId: row.productId,
          sku: row.product.sku,
          productName: row.product.name,
          reason: "Default supplier is inactive",
        });
        continue;
      }

      const sup = row.product.defaultSupplier;
      const line: ReplenishmentPreviewResultDto["flatItems"][number] = {
        productId: row.productId,
        sku: row.product.sku,
        productName: row.product.name,
        quantityOnHand: row.quantityOnHand,
        reservedQuantity: row.reservedQuantity,
        availableStock: available,
        targetStock: input.targetStock,
        reorderQuantity: reorderQty,
        inventoryVersion: row.version,
        supplierId: canReadSuppliers ? sup.id : null,
        supplierCode: canReadSuppliers ? sup.code : null,
        supplierName: canReadSuppliers ? sup.name : null,
        estimatedUnitCostInr: null,
        estimatedLineTotalInr: null,
      };
      flatItems.push(line);

      if (canReadSuppliers) {
        const existingGroup = supplierGroupMap.get(sup.id);
        if (existingGroup) {
          existingGroup.itemCount += 1;
          existingGroup.totalReorderUnits += reorderQty;
          existingGroup.items.push(line);
        } else {
          supplierGroupMap.set(sup.id, {
            supplierId: sup.id,
            supplierCode: sup.code,
            supplierName: sup.name,
            leadTimeDays: sup.leadTimeDays,
            itemCount: 1,
            totalReorderUnits: reorderQty,
            estimatedCostAvailable: false,
            estimatedTotalInr: null,
            items: [line],
          });
        }
      }
    }

    const totalReorderUnits = flatItems.reduce((sum, item) => sum + item.reorderQuantity, 0);
    const supplierGroups = [...supplierGroupMap.values()].sort((a, b) =>
      a.supplierCode.localeCompare(b.supplierCode),
    );

    return {
      threshold: input.threshold,
      targetStock: input.targetStock,
      matchingProductCount: flatItems.length,
      totalReorderUnits,
      supplierGroupCount: supplierGroups.length,
      estimatedCostAvailable: false,
      estimatedTotalInr: null,
      costUnavailableReason:
        "Supplier procurement unit costs are not stored on catalog products; retail selling prices are not substituted.",
      supplierGroups,
      flatItems,
      excludedProducts,
    };
  }

  /**
   * Reusable transactional inventory stock modification service for authorized callers
   * (e.g., future Phase 06/09 workflow actions or confirmed adjustment flows).
   */
  async adjustInventoryStock(
    ctx: BusinessAuthorizationContext,
    input: InventoryAdjustmentRequest,
  ): Promise<InventoryAdjustmentResultDto> {
    assertServicePermissions(this.permissionEngine, ctx, ["inventory:read", "inventory:write"]);
    const productId = assertValidUuid(input.productId, "productId");

    return this.prisma.$transaction(async (tx) => {
      const current = await tx.inventory.findUnique({
        where: { productId },
        include: { product: { select: { sku: true, isActive: true } } },
      });

      if (!current) {
        throw new AppError(404, BUSINESS_ERROR_CODES.NOT_FOUND, "Inventory record not found.");
      }

      if (current.version !== input.expectedVersion) {
        throw new AppError(
          409,
          BUSINESS_ERROR_CODES.CONFLICT_STALE_STATE,
          `Inventory version mismatch for ${current.product.sku} (expected v${input.expectedVersion}, actual v${current.version}).`,
        );
      }

      const nextQuantityOnHand =
        input.mode === "ADJUSTMENT_DELTA"
          ? current.quantityOnHand + input.quantity
          : current.reservedQuantity + input.quantity;

      if (nextQuantityOnHand < 0) {
        throw new AppError(
          400,
          BUSINESS_ERROR_CODES.INSUFFICIENT_STOCK,
          "Resulting quantityOnHand cannot be negative.",
        );
      }
      if (nextQuantityOnHand < current.reservedQuantity) {
        throw new AppError(
          400,
          BUSINESS_ERROR_CODES.INSUFFICIENT_STOCK,
          `Resulting quantityOnHand (${nextQuantityOnHand}) cannot be less than reservedQuantity (${current.reservedQuantity}).`,
        );
      }

      const updated = await tx.inventory.updateMany({
        where: {
          productId,
          version: input.expectedVersion,
        },
        data: {
          quantityOnHand: nextQuantityOnHand,
          ...(input.reorderThreshold !== undefined
            ? { reorderThreshold: input.reorderThreshold }
            : {}),
          ...(input.targetStockLevel !== undefined
            ? { targetStockLevel: input.targetStockLevel }
            : {}),
          version: { increment: 1 },
        },
      });

      if (updated.count !== 1) {
        throw new AppError(
          409,
          BUSINESS_ERROR_CODES.CONFLICT_STALE_STATE,
          "Concurrent inventory modification detected.",
        );
      }

      // Independent verification readback
      const verified = await tx.inventory.findUniqueOrThrow({ where: { productId } });
      if (
        verified.quantityOnHand !== nextQuantityOnHand ||
        verified.version !== input.expectedVersion + 1 ||
        verified.quantityOnHand < verified.reservedQuantity
      ) {
        throw new AppError(500, "VERIFICATION_FAILED", "Inventory write verification failed.");
      }

      return {
        productId,
        previousQuantityOnHand: current.quantityOnHand,
        newQuantityOnHand: verified.quantityOnHand,
        reservedQuantity: verified.reservedQuantity,
        availableStock: calculateAvailableStock(verified.quantityOnHand, verified.reservedQuantity),
        previousVersion: current.version,
        newVersion: verified.version,
        verification: {
          verified: true,
          checkedAt: new Date().toISOString(),
          checkedCount: 1,
          details: `Verified inventory adjustment (${input.mode}: ${input.reason}).`,
        },
      };
    });
  }
}
