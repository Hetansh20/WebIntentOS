import crypto from "node:crypto";
import {
  BUSINESS_ERROR_CODES,
  type ListPurchaseOrdersQuery,
  type PaginationMeta,
  type PurchaseOrderConfirmRequest,
  type PurchaseOrderConfirmResultDto,
  type PurchaseOrderDto,
  type PurchaseOrderPreviewRequest,
} from "@intentflow/shared";
import {
  assertOwnerOrAdminAccess,
  assertServicePermissions,
  assertValidUuid,
  hasServicePermission,
  type BusinessAuthorizationContext,
} from "../../business/authorization-context.js";
import {
  canonicalJsonHash,
  OperationConfirmationService,
} from "../../business/confirmation.service.js";
import { buildPaginationMeta, computePaginationOffset } from "../../business/pagination.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { calculateAvailableStock, InventoryService } from "../inventory/inventory.service.js";

const purchaseOrderInclude = {
  supplier: {
    select: {
      id: true,
      code: true,
      name: true,
      leadTimeDays: true,
    },
  },
  items: {
    include: {
      product: {
        select: {
          sku: true,
          name: true,
        },
      },
    },
    orderBy: { product: { sku: "asc" as const } },
  },
} satisfies Prisma.PurchaseOrderInclude;

type PurchaseOrderWithDetails = Prisma.PurchaseOrderGetPayload<{
  include: typeof purchaseOrderInclude;
}>;

interface FrozenPoGroupPreview {
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  leadTimeDays: number;
  items: Array<{
    productId: string;
    sku: string;
    productName: string;
    currentStockSnapshot: number;
    targetStockSnapshot: number;
    orderQuantity: number;
    expectedInventoryVersion: number;
  }>;
}

interface FrozenPoConfirmationPayload {
  notes: string | null;
  groups: FrozenPoGroupPreview[];
}

export class PurchaseOrdersService {
  private readonly prisma: PrismaClient;
  private readonly permissionEngine: PermissionEngine;
  private readonly inventoryService: InventoryService;
  private readonly confirmationService: OperationConfirmationService;

  constructor(
    prisma: PrismaClient,
    permissionEngine: PermissionEngine,
    inventoryService?: InventoryService,
    confirmationService?: OperationConfirmationService,
  ) {
    this.prisma = prisma;
    this.permissionEngine = permissionEngine;
    this.inventoryService = inventoryService ?? new InventoryService(prisma, permissionEngine);
    this.confirmationService = confirmationService ?? new OperationConfirmationService(prisma);
  }

  private mapDto(row: PurchaseOrderWithDetails): PurchaseOrderDto {
    const totalUnits = row.items.reduce((acc, item) => acc + item.orderQuantity, 0);
    // Procurement cost is not stored on catalog items; persist 0.00 cleanly while reporting cost availability transparently
    const costAvailable = Number(row.totalEstimatedInr.toString()) > 0;
    return {
      id: row.id,
      poNumber: row.poNumber,
      status: row.status,
      createdByUserId: row.createdByUserId,
      supplier: row.supplier,
      totalItems: row.items.length,
      totalUnits,
      estimatedCostAvailable: costAvailable,
      totalEstimatedInr: costAvailable ? row.totalEstimatedInr.toString() : null,
      notes: row.notes,
      items: row.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        sku: item.product.sku,
        productName: item.product.name,
        currentStockSnapshot: item.currentStockSnapshot,
        targetStockSnapshot: item.targetStockSnapshot,
        orderQuantity: item.orderQuantity,
        estimatedCostAvailable: costAvailable,
        unitCostInr: costAvailable ? item.unitCostInr.toString() : null,
        lineTotalInr: costAvailable ? item.lineTotalInr.toString() : null,
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listPurchaseOrders(
    ctx: BusinessAuthorizationContext,
    query: ListPurchaseOrdersQuery,
  ): Promise<{ items: PurchaseOrderDto[]; pagination: PaginationMeta }> {
    assertServicePermissions(this.permissionEngine, ctx, [
      "purchase_orders:create",
      "suppliers:read",
    ]);
    const canReadAll = hasServicePermission(this.permissionEngine, ctx, "workflows:read_all");

    const where: Prisma.PurchaseOrderWhereInput = {
      ...(canReadAll ? {} : { createdByUserId: ctx.actor.userId }),
      ...(query.status ? { status: query.status } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
    };

    const { skip, take } = computePaginationOffset(query.page, query.limit);
    const orderBy: Prisma.PurchaseOrderOrderByWithRelationInput[] = [
      { [query.sortBy]: query.sortOrder } as Prisma.PurchaseOrderOrderByWithRelationInput,
      { id: "asc" },
    ];

    const [totalItems, rows] = await Promise.all([
      this.prisma.purchaseOrder.count({ where }),
      this.prisma.purchaseOrder.findMany({
        where,
        orderBy,
        skip,
        take,
        include: purchaseOrderInclude,
      }),
    ]);

    return {
      items: rows.map((r) => this.mapDto(r)),
      pagination: buildPaginationMeta(query.page, query.limit, totalItems),
    };
  }

  async getPurchaseOrderById(
    ctx: BusinessAuthorizationContext,
    rawId: string,
  ): Promise<PurchaseOrderDto> {
    assertServicePermissions(this.permissionEngine, ctx, [
      "purchase_orders:create",
      "suppliers:read",
    ]);
    const id = assertValidUuid(rawId, "purchaseOrderId");

    const row = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: purchaseOrderInclude,
    });

    if (!row) {
      throw new AppError(404, BUSINESS_ERROR_CODES.NOT_FOUND, "Purchase order draft not found.");
    }

    assertOwnerOrAdminAccess(this.permissionEngine, ctx, {
      ownPermission: "purchase_orders:create",
      allPermission: "workflows:read_all",
      resourceOwnerId: row.createdByUserId,
    });

    return this.mapDto(row);
  }

  async previewPurchaseOrderDrafts(
    ctx: BusinessAuthorizationContext,
    input: PurchaseOrderPreviewRequest,
  ) {
    assertServicePermissions(this.permissionEngine, ctx, [
      "purchase_orders:create",
      "inventory:read",
      "suppliers:read",
    ]);

    const replenishment = await this.inventoryService.previewReplenishment(ctx, {
      threshold: input.threshold,
      targetStock: input.targetStock,
      productIds: input.productIds,
      categorySlug: input.categorySlug,
      supplierIds: input.supplierIds,
      activeOnly: input.activeOnly,
    });

    if (replenishment.supplierGroups.length === 0) {
      return {
        confirmationId: null,
        expiresAt: null,
        proposedDraftCount: 0,
        totalReorderUnits: 0,
        estimatedCostAvailable: false as const,
        estimatedTotalInr: null,
        costUnavailableReason: replenishment.costUnavailableReason,
        supplierGroups: [],
        excludedProducts: replenishment.excludedProducts,
      };
    }

    const frozenGroups: FrozenPoGroupPreview[] = replenishment.supplierGroups.map((g) => ({
      supplierId: g.supplierId,
      supplierCode: g.supplierCode,
      supplierName: g.supplierName,
      leadTimeDays: g.leadTimeDays,
      items: g.items.map((item) => ({
        productId: item.productId,
        sku: item.sku,
        productName: item.productName,
        currentStockSnapshot: item.availableStock,
        targetStockSnapshot: item.targetStock,
        orderQuantity: item.reorderQuantity,
        expectedInventoryVersion: item.inventoryVersion,
      })),
    }));

    const snapshotSignature = frozenGroups.flatMap((g) =>
      g.items.map((i) => ({
        supplierId: g.supplierId,
        productId: i.productId,
        availableStock: i.currentStockSnapshot,
        inventoryVersion: i.expectedInventoryVersion,
        orderQuantity: i.orderQuantity,
      })),
    );

    const previewPayload: FrozenPoConfirmationPayload = {
      notes: input.notes ?? null,
      groups: frozenGroups,
    };

    const confirmation = await this.confirmationService.createPendingConfirmation({
      ctx,
      operationType: "PURCHASE_ORDER_DRAFT",
      payload: input,
      snapshot: snapshotSignature,
      preview: previewPayload as unknown as Prisma.InputJsonValue,
    });

    return {
      confirmationId: confirmation.confirmationId,
      expiresAt: confirmation.expiresAt.toISOString(),
      proposedDraftCount: replenishment.supplierGroups.length,
      totalReorderUnits: replenishment.totalReorderUnits,
      estimatedCostAvailable: false as const,
      estimatedTotalInr: null,
      costUnavailableReason: replenishment.costUnavailableReason,
      supplierGroups: replenishment.supplierGroups,
      excludedProducts: replenishment.excludedProducts,
    };
  }

  async confirmPurchaseOrderDrafts(
    ctx: BusinessAuthorizationContext,
    input: PurchaseOrderConfirmRequest,
  ): Promise<PurchaseOrderConfirmResultDto> {
    assertServicePermissions(this.permissionEngine, ctx, [
      "purchase_orders:create",
      "inventory:read",
      "suppliers:read",
    ]);

    const confirmationId = assertValidUuid(input.confirmationId, "confirmationId");
    const execution = await this.confirmationService.executeWithConfirmation({
      ctx,
      operationType: "PURCHASE_ORDER_DRAFT",
      confirmationId,
      verifyAndApply: async (tx, locked) => {
        const preview = locked.previewJson as unknown as FrozenPoConfirmationPayload;
        if (!preview || !Array.isArray(preview.groups) || preview.groups.length === 0) {
          throw new AppError(
            409,
            BUSINESS_ERROR_CODES.CONFIRMATION_INVALID,
            "Purchase order preview payload is empty or invalid.",
          );
        }

        const allProductIds = preview.groups.flatMap((g) => g.items.map((i) => i.productId));
        const allSupplierIds = preview.groups.map((g) => g.supplierId);

        const [liveInventories, liveSuppliers] = await Promise.all([
          tx.inventory.findMany({
            where: { productId: { in: allProductIds } },
            include: {
              product: { select: { id: true, sku: true, isActive: true, defaultSupplierId: true } },
            },
          }),
          tx.supplier.findMany({
            where: { id: { in: allSupplierIds } },
          }),
        ]);

        const invMap = new Map(liveInventories.map((inv) => [inv.productId, inv]));
        const supMap = new Map(liveSuppliers.map((sup) => [sup.id, sup]));

        const liveSnapshotSignature: Array<{
          supplierId: string;
          productId: string;
          availableStock: number;
          inventoryVersion: number;
          orderQuantity: number;
        }> = [];

        for (const group of preview.groups) {
          const sup = supMap.get(group.supplierId);
          if (!sup || !sup.isActive) {
            throw new AppError(
              409,
              BUSINESS_ERROR_CODES.SUPPLIER_INACTIVE,
              `Supplier ${group.supplierCode} is no longer active.`,
            );
          }

          for (const item of group.items) {
            const liveInv = invMap.get(item.productId);
            if (!liveInv || !liveInv.product.isActive) {
              throw new AppError(
                409,
                BUSINESS_ERROR_CODES.CONFLICT_STALE_STATE,
                `Product ${item.sku} is missing or inactive.`,
              );
            }
            if (liveInv.product.defaultSupplierId !== group.supplierId) {
              throw new AppError(
                409,
                BUSINESS_ERROR_CODES.CONFLICT_STALE_STATE,
                `Default supplier changed for product ${item.sku} since preview.`,
              );
            }
            const liveAvailable = calculateAvailableStock(
              liveInv.quantityOnHand,
              liveInv.reservedQuantity,
            );
            if (
              liveInv.version !== item.expectedInventoryVersion ||
              liveAvailable !== item.currentStockSnapshot
            ) {
              throw new AppError(
                409,
                BUSINESS_ERROR_CODES.CONFLICT_STALE_STATE,
                `Inventory state changed for ${item.sku} since preview.`,
              );
            }
            liveSnapshotSignature.push({
              supplierId: group.supplierId,
              productId: item.productId,
              availableStock: liveAvailable,
              inventoryVersion: liveInv.version,
              orderQuantity: item.orderQuantity,
            });
          }
        }

        if (canonicalJsonHash(liveSnapshotSignature) !== locked.snapshotHash) {
          throw new AppError(
            409,
            BUSINESS_ERROR_CODES.CONFLICT_STALE_STATE,
            "Inventory snapshot diverged from purchase order preview.",
          );
        }

        const createdIds: string[] = [];
        const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
        const finalNotes =
          input.notes ??
          preview.notes ??
          "Internal local draft purchase order (procurement unit cost unpriced; inventory unchanged).";

        for (let idx = 0; idx < preview.groups.length; idx += 1) {
          const group = preview.groups[idx]!;
          const randomHex = crypto.randomBytes(3).toString("hex").toUpperCase();
          const poNumber = `PO-${dateStamp}-${randomHex}-${String(idx + 1).padStart(2, "0")}`;

          const createdPo = await tx.purchaseOrder.create({
            data: {
              poNumber,
              supplierId: group.supplierId,
              createdByUserId: ctx.actor.userId,
              status: "DRAFT",
              totalEstimatedInr: "0.00",
              notes: finalNotes,
              items: {
                create: group.items.map((item) => ({
                  productId: item.productId,
                  currentStockSnapshot: item.currentStockSnapshot,
                  targetStockSnapshot: item.targetStockSnapshot,
                  orderQuantity: item.orderQuantity,
                  unitCostInr: "0.00",
                  lineTotalInr: "0.00",
                })),
              },
            },
            select: { id: true },
          });
          createdIds.push(createdPo.id);
        }

        // Independent readback verification of created drafts and line items
        const verifiedRows = await tx.purchaseOrder.findMany({
          where: { id: { in: createdIds } },
          include: purchaseOrderInclude,
          orderBy: [{ supplier: { code: "asc" } }],
        });

        if (verifiedRows.length !== preview.groups.length) {
          throw new AppError(
            500,
            "VERIFICATION_FAILED",
            "Created purchase order draft count did not match expected supplier groups.",
          );
        }

        for (const row of verifiedRows) {
          if (row.status !== "DRAFT") {
            throw new AppError(500, "VERIFICATION_FAILED", "Purchase order status must be DRAFT.");
          }
        }

        const mappedDrafts = verifiedRows.map((r) => this.mapDto(r));
        const totalLineItems = mappedDrafts.reduce((sum, po) => sum + po.totalItems, 0);

        const resultDto: PurchaseOrderConfirmResultDto = {
          confirmationId: locked.id,
          idempotentReplay: false,
          createdCount: mappedDrafts.length,
          purchaseOrders: mappedDrafts,
          verification: {
            verified: true,
            checkedAt: new Date().toISOString(),
            checkedCount: totalLineItems,
            details: `Verified ${mappedDrafts.length} DRAFT purchase order(s) across ${totalLineItems} item(s).`,
          },
        };
        return resultDto as unknown as Prisma.InputJsonValue;
      },
    });

    const parsed = execution.result as unknown as PurchaseOrderConfirmResultDto;
    return {
      ...parsed,
      idempotentReplay: execution.idempotentReplay,
    };
  }
}
