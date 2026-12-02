import type { OrderSummaryDto } from "@intentflow/shared";
import {
  assertServicePermissions,
  hasServicePermission,
  type BusinessAuthorizationContext,
} from "../../business/authorization-context.js";
import { decimalToPaise, paiseToInrString } from "../../business/money.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { calculateAvailableStock } from "../inventory/inventory.service.js";
import { OrdersService } from "../orders/orders.service.js";
import { SalesService } from "../sales/sales.service.js";

export interface DashboardSummaryDto {
  role: string;
  currency: "INR";
  timezone: "Asia/Kolkata";
  availableModules: string[];
  restrictedModules: string[];
  metrics: {
    activeProductCount: number | null;
    totalInventoryUnits: number | null;
    lowStockProductCount: number | null;
    totalOrderCount: number | null;
    pendingOrderCount: number | null;
    qualifyingSalesRevenueInr: string | null;
    qualifyingSalesOrderCount: number | null;
    failedPaymentCount: number | null;
    failedPaymentAmountInr: string | null;
    activeSupplierCount: number | null;
    draftPurchaseOrderCount: number | null;
    generatedReportCount: number | null;
  };
  recentOrders: OrderSummaryDto[] | null;
}

export class DashboardService {
  private readonly prisma: PrismaClient;
  private readonly permissionEngine: PermissionEngine;
  private readonly salesService: SalesService;
  private readonly ordersService: OrdersService;

  constructor(
    prisma: PrismaClient,
    permissionEngine: PermissionEngine,
    deps?: { salesService?: SalesService; ordersService?: OrdersService },
  ) {
    this.prisma = prisma;
    this.permissionEngine = permissionEngine;
    this.salesService = deps?.salesService ?? new SalesService(prisma, permissionEngine);
    this.ordersService = deps?.ordersService ?? new OrdersService(prisma, permissionEngine);
  }

  async getDashboardSummary(ctx: BusinessAuthorizationContext): Promise<DashboardSummaryDto> {
    // Baseline authentication check via PermissionEngine
    assertServicePermissions(this.permissionEngine, ctx, ["products:read"]);

    const canProducts = hasServicePermission(this.permissionEngine, ctx, "products:read");
    const canInventory = hasServicePermission(this.permissionEngine, ctx, "inventory:read");
    const canOrders = hasServicePermission(this.permissionEngine, ctx, "orders:read");
    const canSales = hasServicePermission(this.permissionEngine, ctx, "sales:read");
    const canPayments = hasServicePermission(this.permissionEngine, ctx, "payments:read");
    const canSuppliers = hasServicePermission(this.permissionEngine, ctx, "suppliers:read");
    const canPoCreate = hasServicePermission(this.permissionEngine, ctx, "purchase_orders:create");
    const canReports = hasServicePermission(this.permissionEngine, ctx, "reports:generate");
    const canReadAll = hasServicePermission(this.permissionEngine, ctx, "workflows:read_all");

    const availableModules: string[] = [];
    const restrictedModules: string[] = [];
    const track = (name: string, allowed: boolean) => {
      (allowed ? availableModules : restrictedModules).push(name);
    };
    track("products", canProducts);
    track("inventory", canInventory);
    track("orders", canOrders);
    track("sales", canSales);
    track("payments", canPayments);
    track("suppliers", canSuppliers);
    track("purchase_orders", canPoCreate);
    track("reports", canReports);

    const [
      activeProductCount,
      inventoryRows,
      totalOrderCount,
      pendingOrderCount,
      recentOrdersRes,
      salesSummary,
      failedPaymentsRows,
      activeSupplierCount,
      draftPurchaseOrderCount,
      generatedReportCount,
    ] = await Promise.all([
      canProducts
        ? this.prisma.product.count({ where: { isActive: true } })
        : Promise.resolve(null),
      canInventory
        ? this.prisma.inventory.findMany({
            where: { product: { isActive: true } },
            select: { quantityOnHand: true, reservedQuantity: true, reorderThreshold: true },
          })
        : Promise.resolve(null),
      canOrders ? this.prisma.order.count() : Promise.resolve(null),
      canOrders ? this.prisma.order.count({ where: { status: "PENDING" } }) : Promise.resolve(null),
      canOrders
        ? this.ordersService.listOrders(ctx, {
            page: 1,
            limit: 5,
            sortBy: "placedAt",
            sortOrder: "desc",
          })
        : Promise.resolve(null),
      canSales ? this.salesService.getSalesSummary(ctx, {}) : Promise.resolve(null),
      canPayments
        ? this.prisma.payment.findMany({
            where: { status: "FAILED" },
            select: { amountInr: true },
          })
        : Promise.resolve(null),
      canSuppliers
        ? this.prisma.supplier.count({ where: { isActive: true } })
        : Promise.resolve(null),
      canPoCreate && canSuppliers
        ? this.prisma.purchaseOrder.count({
            where: {
              status: "DRAFT",
              ...(canReadAll ? {} : { createdByUserId: ctx.actor.userId }),
            },
          })
        : Promise.resolve(null),
      canReports
        ? this.prisma.report.count({
            where: {
              status: "GENERATED",
              ...(canReadAll ? {} : { ownerUserId: ctx.actor.userId }),
            },
          })
        : Promise.resolve(null),
    ]);

    let totalInventoryUnits: number | null = null;
    let lowStockProductCount: number | null = null;
    if (inventoryRows) {
      totalInventoryUnits = 0;
      lowStockProductCount = 0;
      for (const inv of inventoryRows) {
        const available = calculateAvailableStock(inv.quantityOnHand, inv.reservedQuantity);
        totalInventoryUnits += inv.quantityOnHand;
        if (available < inv.reorderThreshold) {
          lowStockProductCount += 1;
        }
      }
    }

    let failedPaymentCount: number | null = null;
    let failedPaymentAmountInr: string | null = null;
    if (failedPaymentsRows) {
      failedPaymentCount = failedPaymentsRows.length;
      const totalFailedPaise = failedPaymentsRows.reduce(
        (sum, p) => sum + decimalToPaise(p.amountInr),
        0,
      );
      failedPaymentAmountInr = paiseToInrString(totalFailedPaise);
    }

    return {
      role: ctx.actor.role,
      currency: "INR",
      timezone: "Asia/Kolkata",
      availableModules,
      restrictedModules,
      metrics: {
        activeProductCount,
        totalInventoryUnits,
        lowStockProductCount,
        totalOrderCount,
        pendingOrderCount,
        qualifyingSalesRevenueInr: salesSummary ? salesSummary.netRevenueInr : null,
        qualifyingSalesOrderCount: salesSummary ? salesSummary.qualifyingOrderCount : null,
        failedPaymentCount,
        failedPaymentAmountInr,
        activeSupplierCount,
        draftPurchaseOrderCount,
        generatedReportCount,
      },
      recentOrders: recentOrdersRes ? recentOrdersRes.items : null,
    };
  }
}
