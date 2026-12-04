import {
  BUSINESS_ERROR_CODES,
  type ListProductsQuery,
  type PaginationMeta,
  type PriceConfirmRequest,
  type PriceConfirmResultDto,
  type PricePreviewChangeDto,
  type PricePreviewRequest,
  type PricePreviewResultDto,
  type ProductDto,
} from "@intentflow/shared";
import {
  assertServicePermissions,
  assertValidUuid,
  hasServicePermission,
  type BusinessAuthorizationContext,
} from "../../business/authorization-context.js";
import {
  canonicalJsonHash,
  OperationConfirmationService,
} from "../../business/confirmation.service.js";
import { resolveInternalTx } from "../../business/tx-bridge.js";
import {
  applyPercentageDeltaPaise,
  decimalToPaise,
  paiseToInrString,
  signedPaiseToDeltaString,
} from "../../business/money.js";
import { buildPaginationMeta, computePaginationOffset } from "../../business/pagination.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

const MAX_PRICE_UPDATE_BATCH = 50;

const productInclude = {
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
  inventory: {
    select: {
      quantityOnHand: true,
      reservedQuantity: true,
    },
  },
} as const;

type ProductWithRelations = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

interface PriceSnapshotItem {
  productId: string;
  sku: string;
  oldPriceInr: string;
  newPriceInr: string;
  expectedVersion: number;
}

interface FrozenPricePreviewPayload {
  items: PriceSnapshotItem[];
}

export class ProductsService {
  private readonly prisma: PrismaClient;
  private readonly permissionEngine: PermissionEngine;
  private readonly confirmationService: OperationConfirmationService;

  constructor(
    prisma: PrismaClient,
    permissionEngine: PermissionEngine,
    confirmationService?: OperationConfirmationService,
  ) {
    this.prisma = prisma;
    this.permissionEngine = permissionEngine;
    this.confirmationService = confirmationService ?? new OperationConfirmationService(prisma);
  }

  private mapProductDto(row: ProductWithRelations, includeSupplier: boolean): ProductDto {
    const qty = row.inventory ? row.inventory.quantityOnHand : null;
    const reserved = row.inventory ? row.inventory.reservedQuantity : null;
    const available = qty !== null && reserved !== null ? Math.max(0, qty - reserved) : null;

    return {
      id: row.id,
      sku: row.sku,
      name: row.name,
      description: row.description,
      category: row.category,
      priceInr: paiseToInrString(decimalToPaise(row.priceInr)),
      currency: "INR",
      isPremium: row.isPremium,
      isActive: row.isActive,
      version: row.version,
      availableStock: available,
      quantityOnHand: qty,
      reservedQuantity: reserved,
      supplier: includeSupplier ? row.defaultSupplier : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listProducts(
    ctx: BusinessAuthorizationContext,
    query: ListProductsQuery,
  ): Promise<{ items: ProductDto[]; pagination: PaginationMeta }> {
    assertServicePermissions(this.permissionEngine, ctx, ["products:read"]);
    const canReadSuppliers = hasServicePermission(this.permissionEngine, ctx, "suppliers:read");

    if (
      (query.supplierId || (query.supplierIds && query.supplierIds.length > 0)) &&
      !canReadSuppliers
    ) {
      throw new AppError(
        403,
        BUSINESS_ERROR_CODES.PERMISSION_DENIED,
        "Supplier filtering requires the suppliers:read permission.",
      );
    }

    if (
      query.minPrice !== undefined &&
      query.maxPrice !== undefined &&
      query.minPrice > query.maxPrice
    ) {
      throw new AppError(
        400,
        BUSINESS_ERROR_CODES.VALIDATION_ERROR,
        "minPrice cannot exceed maxPrice.",
      );
    }

    const where: Prisma.ProductWhereInput = {};
    if (query.categoryId) {
      where.categoryId = query.categoryId;
    }
    if (query.categorySlug) {
      where.category = { slug: query.categorySlug };
    }
    const effectiveSupplierIds = Array.from(
      new Set([...(query.supplierId ? [query.supplierId] : []), ...(query.supplierIds ?? [])]),
    );
    if (effectiveSupplierIds.length === 1) {
      where.defaultSupplierId = effectiveSupplierIds[0];
    } else if (effectiveSupplierIds.length > 1) {
      where.defaultSupplierId = { in: effectiveSupplierIds };
    }
    if (query.isPremium !== undefined) {
      where.isPremium = query.isPremium;
    }
    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }
    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      where.priceInr = {
        ...(query.minPrice !== undefined ? { gte: query.minPrice.toFixed(2) } : {}),
        ...(query.maxPrice !== undefined ? { lte: query.maxPrice.toFixed(2) } : {}),
      };
    }
    if (query.q) {
      where.OR = [
        { name: { contains: query.q, mode: "insensitive" } },
        { sku: { contains: query.q, mode: "insensitive" } },
        { description: { contains: query.q, mode: "insensitive" } },
      ];
    }

    const { skip, take } = computePaginationOffset(query.page, query.limit);
    const orderBy: Prisma.ProductOrderByWithRelationInput[] = [
      { [query.sortBy]: query.sortOrder } as Prisma.ProductOrderByWithRelationInput,
      { id: "asc" },
    ];

    const [totalItems, rows] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy,
        skip,
        take,
        include: productInclude,
      }),
    ]);

    return {
      items: rows.map((row) => this.mapProductDto(row, canReadSuppliers)),
      pagination: buildPaginationMeta(query.page, query.limit, totalItems),
    };
  }

  async getProductById(ctx: BusinessAuthorizationContext, rawId: string): Promise<ProductDto> {
    assertServicePermissions(this.permissionEngine, ctx, ["products:read"]);
    const id = assertValidUuid(rawId, "productId");
    const canReadSuppliers = hasServicePermission(this.permissionEngine, ctx, "suppliers:read");

    const row = await this.prisma.product.findUnique({
      where: { id },
      include: productInclude,
    });

    if (!row) {
      throw new AppError(404, BUSINESS_ERROR_CODES.NOT_FOUND, "Product not found.");
    }

    return this.mapProductDto(row, canReadSuppliers);
  }

  async compareProducts(
    ctx: BusinessAuthorizationContext,
    rawIds: readonly string[],
  ): Promise<{
    products: ProductDto[];
    comparisonSummary: {
      count: number;
      lowestPriceInr: string;
      highestPriceInr: string;
      priceSpreadInr: string;
      categoriesRepresented: string[];
    };
  }> {
    assertServicePermissions(this.permissionEngine, ctx, ["products:read"]);
    const canReadSuppliers = hasServicePermission(this.permissionEngine, ctx, "suppliers:read");

    const uniqueIds = [...new Set(rawIds.map((id) => assertValidUuid(id, "productId")))];
    if (uniqueIds.length < 2 || uniqueIds.length > 10) {
      throw new AppError(
        400,
        BUSINESS_ERROR_CODES.VALIDATION_ERROR,
        "Comparison requires between 2 and 10 unique product IDs.",
      );
    }

    const rows = await this.prisma.product.findMany({
      where: { id: { in: uniqueIds } },
      include: productInclude,
      orderBy: [{ priceInr: "asc" }, { sku: "asc" }],
    });

    if (rows.length !== uniqueIds.length) {
      const foundSet = new Set(rows.map((r) => r.id));
      const missingIds = uniqueIds.filter((id) => !foundSet.has(id));
      throw new AppError(
        404,
        BUSINESS_ERROR_CODES.NOT_FOUND,
        `One or more products for comparison were not found (${missingIds.join(", ")}).`,
      );
    }

    const mapped = rows.map((r) => this.mapProductDto(r, canReadSuppliers));
    const pricesPaise = rows.map((r) => decimalToPaise(r.priceInr));
    const minPaise = Math.min(...pricesPaise);
    const maxPaise = Math.max(...pricesPaise);

    return {
      products: mapped,
      comparisonSummary: {
        count: mapped.length,
        lowestPriceInr: paiseToInrString(minPaise),
        highestPriceInr: paiseToInrString(maxPaise),
        priceSpreadInr: paiseToInrString(maxPaise - minPaise),
        categoriesRepresented: [...new Set(mapped.map((p) => p.category.slug))].sort(),
      },
    };
  }

  /**
   * Computes exact before/after price preview and binds an OperationConfirmation record
   * without mutating any Product rows.
   */
  async previewPriceAdjustment(
    ctx: BusinessAuthorizationContext,
    input: PricePreviewRequest,
  ): Promise<PricePreviewResultDto> {
    assertServicePermissions(this.permissionEngine, ctx, [
      "products:read",
      "products:update_price",
    ]);

    const { selection } = input;
    const baseWhere: Prisma.ProductWhereInput = {};
    if (selection.productIds && selection.productIds.length > 0) {
      baseWhere.id = { in: [...new Set(selection.productIds)] };
    }
    if (selection.categoryId) {
      baseWhere.categoryId = selection.categoryId;
    }
    if (selection.categorySlug) {
      baseWhere.category = { slug: selection.categorySlug };
    }

    const candidateRows = await this.prisma.product.findMany({
      where: baseWhere,
      include: {
        category: { select: { id: true, slug: true } },
      },
      orderBy: [{ sku: "asc" }],
    });

    const eligible: typeof candidateRows = [];
    const excludedProducts: PricePreviewResultDto["excludedProducts"] = [];

    for (const row of candidateRows) {
      if (selection.activeOnly && !row.isActive) {
        excludedProducts.push({
          productId: row.id,
          sku: row.sku,
          name: row.name,
          reason: "Product is inactive",
        });
        continue;
      }
      if (selection.isPremium !== undefined && row.isPremium !== selection.isPremium) {
        excludedProducts.push({
          productId: row.id,
          sku: row.sku,
          name: row.name,
          reason: selection.isPremium ? "Product is not premium" : "Product is marked premium",
        });
        continue;
      }
      eligible.push(row);
    }

    if (eligible.length > MAX_PRICE_UPDATE_BATCH) {
      throw new AppError(
        400,
        BUSINESS_ERROR_CODES.VALIDATION_ERROR,
        `Price adjustment selection matched ${eligible.length} products, exceeding maximum batch limit of ${MAX_PRICE_UPDATE_BATCH}.`,
      );
    }

    if (eligible.length === 0) {
      return {
        confirmationId: null,
        expiresAt: null,
        roundingRule: "HALF_UP_PAISE",
        affectedCount: 0,
        excludedCount: excludedProducts.length,
        changes: [],
        excludedProducts,
      };
    }

    const explicitTargetPaise =
      input.operation === "EXPLICIT_PRICE" && input.targetPriceInr
        ? decimalToPaise(input.targetPriceInr)
        : undefined;

    const changes: PricePreviewChangeDto[] = [];
    const snapshotItems: PriceSnapshotItem[] = [];

    for (const prod of eligible) {
      const oldPaise = decimalToPaise(prod.priceInr);
      let newPaise: number;
      if (input.operation === "EXPLICIT_PRICE") {
        newPaise = explicitTargetPaise!;
      } else {
        newPaise = applyPercentageDeltaPaise(oldPaise, input.operation, input.percentage!);
      }

      const oldPriceInr = paiseToInrString(oldPaise);
      const newPriceInr = paiseToInrString(newPaise);
      changes.push({
        productId: prod.id,
        sku: prod.sku,
        name: prod.name,
        categorySlug: prod.category.slug,
        oldPriceInr,
        newPriceInr,
        deltaInr: signedPaiseToDeltaString(newPaise - oldPaise),
        expectedVersion: prod.version,
      });
      snapshotItems.push({
        productId: prod.id,
        sku: prod.sku,
        oldPriceInr,
        newPriceInr,
        expectedVersion: prod.version,
      });
    }

    const frozenPreview: FrozenPricePreviewPayload = { items: snapshotItems };
    const confirmation = await this.confirmationService.createPendingConfirmation({
      ctx,
      operationType: "PRICE_UPDATE",
      payload: input,
      snapshot: snapshotItems,
      preview: frozenPreview as unknown as Prisma.InputJsonValue,
    });

    return {
      confirmationId: confirmation.confirmationId,
      expiresAt: confirmation.expiresAt.toISOString(),
      roundingRule: "HALF_UP_PAISE",
      affectedCount: changes.length,
      excludedCount: excludedProducts.length,
      changes,
      excludedProducts,
    };
  }

  /**
   * Executes a server-confirmed transactional price adjustment after revalidating
   * permissions, single-use confirmation state, optimistic versions, and post-write state.
   */
  async confirmPriceAdjustment(
    ctx: BusinessAuthorizationContext,
    input: PriceConfirmRequest,
  ): Promise<PriceConfirmResultDto> {
    assertServicePermissions(this.permissionEngine, ctx, [
      "products:read",
      "products:update_price",
    ]);

    const confirmationId = assertValidUuid(input.confirmationId, "confirmationId");
    const internalTx = resolveInternalTx(ctx.txToken);
    const execution = await this.confirmationService.executeWithConfirmation({
      ctx,
      operationType: "PRICE_UPDATE",
      confirmationId,
      ...(internalTx && ctx.workflowId
        ? { tx: internalTx, expectedWorkflowId: ctx.workflowId }
        : {}),
      verifyAndApply: async (tx, locked) => {
        const preview = locked.previewJson as unknown as FrozenPricePreviewPayload;
        if (!preview || !Array.isArray(preview.items) || preview.items.length === 0) {
          throw new AppError(
            409,
            BUSINESS_ERROR_CODES.CONFIRMATION_INVALID,
            "Confirmation preview payload is empty or invalid.",
          );
        }

        const expectedIds = preview.items.map((item) => item.productId);
        const liveProducts = await tx.product.findMany({
          where: { id: { in: expectedIds } },
          orderBy: [{ sku: "asc" }],
        });

        const liveMap = new Map(liveProducts.map((p) => [p.id, p]));
        const currentSnapshotItems: PriceSnapshotItem[] = [];
        for (const item of preview.items) {
          const live = liveMap.get(item.productId);
          if (!live) {
            throw new AppError(
              409,
              BUSINESS_ERROR_CODES.CONFLICT_STALE_STATE,
              `Product ${item.sku} no longer exists.`,
            );
          }
          const livePrice = paiseToInrString(decimalToPaise(live.priceInr));
          if (live.version !== item.expectedVersion || livePrice !== item.oldPriceInr) {
            throw new AppError(
              409,
              BUSINESS_ERROR_CODES.CONFLICT_STALE_STATE,
              `Product ${item.sku} changed after preview generation (expected v${item.expectedVersion}, price ₹${item.oldPriceInr}; live v${live.version}, price ₹${livePrice}).`,
            );
          }
          currentSnapshotItems.push({
            productId: live.id,
            sku: live.sku,
            oldPriceInr: livePrice,
            newPriceInr: item.newPriceInr,
            expectedVersion: live.version,
          });
        }

        if (canonicalJsonHash(currentSnapshotItems) !== locked.snapshotHash) {
          throw new AppError(
            409,
            BUSINESS_ERROR_CODES.CONFLICT_STALE_STATE,
            "Target product state diverged from the confirmed preview snapshot.",
          );
        }

        for (const item of preview.items) {
          const updated = await tx.product.updateMany({
            where: {
              id: item.productId,
              version: item.expectedVersion,
            },
            data: {
              priceInr: item.newPriceInr,
              version: { increment: 1 },
            },
          });
          if (updated.count !== 1) {
            throw new AppError(
              409,
              BUSINESS_ERROR_CODES.CONFLICT_STALE_STATE,
              `Concurrent modification detected on product ${item.sku}; batch rolled back.`,
            );
          }
        }

        // Independent post-write verification readback inside the same transaction
        const verifiedRows = await tx.product.findMany({
          where: { id: { in: expectedIds } },
          orderBy: [{ sku: "asc" }],
        });
        const verifiedMap = new Map(verifiedRows.map((p) => [p.id, p]));

        const updatedProducts: PriceConfirmResultDto["updatedProducts"] = [];
        for (const item of preview.items) {
          const after = verifiedMap.get(item.productId);
          if (!after) {
            throw new AppError(
              500,
              "VERIFICATION_FAILED",
              `Product ${item.sku} missing post-write.`,
            );
          }
          const actualPrice = paiseToInrString(decimalToPaise(after.priceInr));
          if (actualPrice !== item.newPriceInr || after.version !== item.expectedVersion + 1) {
            throw new AppError(
              500,
              "VERIFICATION_FAILED",
              `Post-write verification mismatch for product ${item.sku}.`,
            );
          }
          updatedProducts.push({
            productId: after.id,
            sku: after.sku,
            oldPriceInr: item.oldPriceInr,
            newPriceInr: actualPrice,
            previousVersion: item.expectedVersion,
            newVersion: after.version,
          });
        }

        const resultDto: PriceConfirmResultDto = {
          confirmationId: locked.id,
          idempotentReplay: false,
          updatedCount: updatedProducts.length,
          updatedProducts,
          verification: {
            verified: true,
            checkedAt: new Date().toISOString(),
            checkedCount: updatedProducts.length,
            details: "All product prices and incremented versions independently verified.",
          },
        };
        return resultDto as unknown as Prisma.InputJsonValue;
      },
    });

    const parsed = execution.result as unknown as PriceConfirmResultDto;
    return {
      ...parsed,
      idempotentReplay: execution.idempotentReplay,
    };
  }
}
