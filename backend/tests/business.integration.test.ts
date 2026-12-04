import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCatalog } from "../prisma/seed/catalog.seed.js";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
import { seedSales } from "../prisma/seed/sales.seed.js";
import type { BusinessAuthorizationContext } from "../src/business/authorization-context.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import { CategoriesService } from "../src/modules/categories/categories.service.js";
import { DashboardService } from "../src/modules/dashboard/dashboard.service.js";
import { InventoryService } from "../src/modules/inventory/inventory.service.js";
import { OrdersService } from "../src/modules/orders/orders.service.js";
import { PaymentsService } from "../src/modules/payments/payments.service.js";
import { ProductsService } from "../src/modules/products/products.service.js";
import { PurchaseOrdersService } from "../src/modules/purchase-orders/purchase-orders.service.js";
import { ReportsService } from "../src/modules/reports/reports.service.js";
import { SalesService } from "../src/modules/sales/sales.service.js";
import { SuppliersService } from "../src/modules/suppliers/suppliers.service.js";

const testDbUrl = assertSafeTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  devDatabaseUrl:
    process.env.INTENTFLOW_TEST_GUARD_VERIFIED === "1" ? undefined : process.env.DATABASE_URL,
}).url;

async function cleanAllTables(): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.auditLog.deleteMany();
  await prisma.workflowStepAttempt.deleteMany();
  await prisma.workflowExecution.deleteMany();
  await prisma.workflowApproval.deleteMany();
  await prisma.workflowStep.deleteMany();
  await prisma.report.deleteMany();
  await prisma.purchaseOrderItem.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.workflowClarification.deleteMany();
  await prisma.workflow.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.inventory.deleteMany();
  await prisma.product.deleteMany();
  await prisma.supplier.deleteMany();
  await prisma.category.deleteMany();
  await prisma.operationConfirmation.deleteMany();
  await prisma.authSession.deleteMany();
  await prisma.user.deleteMany();
  await prisma.rolePermission.deleteMany();
  await prisma.permission.deleteMany();
  await prisma.role.deleteMany();
}

describe("Phase 04 Real PostgreSQL Business Services & Canonical Fixture Suite", () => {
  let adminCtx: BusinessAuthorizationContext;
  let managerCtx: BusinessAuthorizationContext;
  let viewerCtx: BusinessAuthorizationContext;

  const permEngine = new PermissionEngine();

  beforeAll(async () => {
    initDatabasePool(testDbUrl);
    await assertConnectedTestDatabaseIdentity(getPrismaClient());
    await cleanAllTables();
    const prisma = getPrismaClient();

    await seedRbac(prisma);
    const { products } = await seedCatalog(prisma);
    await seedSales(prisma, products);

    const dbUsers = await prisma.user.findMany({
      include: {
        role: {
          include: {
            rolePermissions: { include: { permission: true } },
          },
        },
      },
    });

    const mkCtx = async (email: string): Promise<BusinessAuthorizationContext> => {
      const u = dbUsers.find((row) => row.email === email)!;
      const session = await prisma.authSession.create({
        data: {
          userId: u.id,
          sessionVersion: 1,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
      return {
        correlationId: `test-corr-${u.role.name.toLowerCase()}`,
        actor: {
          userId: u.id,
          sessionId: session.id,
          name: u.name,
          email: u.email,
          role: u.role.name,
          permissions: u.role.rolePermissions.map((rp) => rp.permission.code) as never,
        },
      };
    };

    adminCtx = await mkCtx("admin@intentflow.demo");
    managerCtx = await mkCtx("manager@intentflow.demo");
    viewerCtx = await mkCtx("viewer@intentflow.demo");
  }, 60_000);

  afterAll(async () => {
    await cleanAllTables();
    await closeDatabase();
  });

  it("verifies Products, Categories, Suppliers, and Product Comparison against canonical catalog", async () => {
    const prisma = getPrismaClient();
    const productsSvc = new ProductsService(prisma, permEngine);
    const categoriesSvc = new CategoriesService(prisma, permEngine);
    const suppliersSvc = new SuppliersService(prisma, permEngine);

    const cats = await categoriesSvc.listCategories(adminCtx, {
      page: 1,
      limit: 20,
      sortBy: "name",
      sortOrder: "asc",
    });
    expect(cats.pagination.totalItems).toBe(10);

    const sups = await suppliersSvc.listSuppliers(managerCtx, {
      page: 1,
      limit: 20,
      sortBy: "code",
      sortOrder: "asc",
    });
    expect(sups.pagination.totalItems).toBe(15);

    // Canonical Scenario 07 serum ambiguity fixture: 5 active matches
    const serums = await productsSvc.listProducts(adminCtx, {
      page: 1,
      limit: 20,
      sortBy: "name",
      sortOrder: "asc",
      q: "Serum",
      isActive: true,
    });
    expect(serums.items).toHaveLength(5);

    // Product comparison
    const compared = await productsSvc.compareProducts(viewerCtx, [
      serums.items[0]!.id,
      serums.items[1]!.id,
      serums.items[2]!.id,
    ]);
    expect(compared.comparisonSummary.count).toBe(3);
    // Viewer lacks suppliers:read -> supplier details hidden cleanly
    expect(compared.products.every((p) => p.supplier === null)).toBe(true);
  });

  it("verifies Payment Failure Analysis (Scenario 01) and Order data minimization against canonical fixtures", async () => {
    const prisma = getPrismaClient();
    const paymentsSvc = new PaymentsService(prisma, permEngine);
    const ordersSvc = new OrdersService(prisma, permEngine);

    // Canonical Scenario 01: FAILED > ₹5,000 from last 7 days anchored at 2026-12-02T12:00:00.000Z
    const analysis = await paymentsSvc.analyzePaymentFailures(managerCtx, {
      amountOperator: "GT",
      thresholdAmountInr: 5000,
      lastDays: 7,
      referenceDateIso: "2026-12-02T12:00:00.000Z",
      page: 1,
      limit: 20,
    });

    expect(analysis.summary.totalFailedPayments).toBe(8);
    expect(analysis.summary.totalFailedAmountInr).toBe("73794.00");
    expect(analysis.summary.distinctFailureCodes).toBe(5);
    // Ensure strict > excludes exact ₹5,000.00
    expect(analysis.items.every((p) => Number(p.amountInr) > 5000)).toBe(true);

    // Verify Orders listing & detail preserve historical order prices and omit payment records
    const ordersList = await ordersSvc.listOrders(viewerCtx, {
      page: 1,
      limit: 5,
      sortBy: "placedAt",
      sortOrder: "desc",
    });
    expect(ordersList.pagination.totalItems).toBe(500);
    const detail = await ordersSvc.getOrderById(viewerCtx, ordersList.items[0]!.id);
    expect("payments" in detail).toBe(false);
    expect("email" in detail.customer).toBe(false);
    expect(detail.items.length).toBeGreaterThanOrEqual(1);
  });

  it("verifies Sales Analytics, Oct vs Nov 2026 Comparison (Scenario 04), and double-count prevention", async () => {
    const prisma = getPrismaClient();
    const salesSvc = new SalesService(prisma, permEngine);

    const comparison = await salesSvc.compareSalesPeriods(viewerCtx, {
      periodA: { label: "October 2026", from: "2026-10-01", to: "2026-10-31" },
      periodB: { label: "November 2026", from: "2026-11-01", to: "2026-11-30" },
      topLimit: 5,
    });

    expect(comparison.periodA.qualifyingOrderCount).toBe(155);
    expect(comparison.periodA.netRevenueInr).toBe("303494.00");
    expect(comparison.periodB.qualifyingOrderCount).toBe(255);
    expect(comparison.periodB.netRevenueInr).toBe("1239869.00");
    expect(comparison.delta.absoluteRevenueDifferenceInr).toBe("+936375.00");
    expect(comparison.topProductsInPeriodB.map((p) => p.sku)).toEqual([
      "SKU-FRG-001",
      "SKU-GFT-001",
      "SKU-SKN-006",
      "SKU-SKN-004",
      "SKU-SKN-003",
    ]);

    // Trends & zero-denominator safety
    const monthlyTrends = await salesSvc.getSalesTrends(viewerCtx, {
      from: "2026-10-01",
      to: "2026-11-30",
      granularity: "MONTH",
    });
    expect(monthlyTrends.points).toHaveLength(2);

    const emptyBaseCompare = await salesSvc.compareSalesPeriods(viewerCtx, {
      periodA: { from: "2026-01-01", to: "2026-01-31" },
      periodB: { from: "2026-10-01", to: "2026-10-31" },
      topLimit: 5,
    });
    expect(emptyBaseCompare.delta.percentageChange).toBeNull();
    expect(emptyBaseCompare.delta.percentageChangeAvailable).toBe(false);

    // Double-count guard: add an extra FAILED payment attempt onto an existing FULFILLED November order
    const novFulfilled = await prisma.order.findFirstOrThrow({
      where: {
        status: "FULFILLED",
        placedAt: { gte: new Date("2026-11-01T00:00:00Z"), lt: new Date("2026-11-25T00:00:00Z") },
      },
    });
    await prisma.payment.create({
      data: {
        paymentRef: `PAY-RETRY-${crypto.randomBytes(3).toString("hex")}`,
        orderId: novFulfilled.id,
        amountInr: novFulfilled.totalInr,
        currency: "INR",
        method: "UPI",
        status: "FAILED",
        failureCode: "NETWORK_ERROR",
        failureReason: "Earlier failed attempt before retry succeeded",
        transactedAt: novFulfilled.placedAt,
      },
    });

    const afterExtraAttempt = await salesSvc.getSalesSummary(viewerCtx, {
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(afterExtraAttempt.netRevenueInr).toBe("1239869.00");
    expect(afterExtraAttempt.qualifyingOrderCount).toBe(255);
  });

  it("verifies Replenishment Preview, Purchase Order Drafts (Scenario 02), Inventory Adjustment, and Stale/Idempotent Concurrency", async () => {
    const prisma = getPrismaClient();
    const invSvc = new InventoryService(prisma, permEngine);
    const poSvc = new PurchaseOrdersService(prisma, permEngine, invSvc);

    // 1. Canonical Scenario 02 replenishment preview
    const preview = await poSvc.previewPurchaseOrderDrafts(managerCtx, {
      threshold: 10,
      targetStock: 50,
      activeOnly: true,
    });
    expect(preview.proposedDraftCount).toBe(9);
    expect(preview.totalReorderUnits).toBe(556);
    expect(preview.estimatedCostAvailable).toBe(false);
    expect(preview.estimatedTotalInr).toBeNull();
    expect(await prisma.purchaseOrder.count()).toBe(0);

    // 2. Confirm draft POs with idempotency key
    const confirmCtx: BusinessAuthorizationContext = {
      ...managerCtx,
      idempotencyKey: "po-confirm-idem-0001",
    };
    const created = await poSvc.confirmPurchaseOrderDrafts(confirmCtx, {
      confirmationId: preview.confirmationId!,
    });
    expect(created.idempotentReplay).toBe(false);
    expect(created.createdCount).toBe(9);
    expect(created.verification.verified).toBe(true);
    expect(created.verification.checkedCount).toBe(12);
    expect(created.purchaseOrders.every((po) => po.status === "DRAFT")).toBe(true);

    // Inventory MUST remain unchanged after PO draft creation
    const skn001 = await prisma.product.findUniqueOrThrow({
      where: { sku: "SKU-SKN-001" },
      include: { inventory: true },
    });
    expect(skn001.inventory!.quantityOnHand).toBe(4);

    // 3. Idempotent retry returns same drafts without creating duplicates
    const replay = await poSvc.confirmPurchaseOrderDrafts(confirmCtx, {
      confirmationId: preview.confirmationId!,
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(await prisma.purchaseOrder.count()).toBe(9);

    // 4. Stale confirmation rejected cleanly when stock changes between preview & confirm
    const preview2 = await poSvc.previewPurchaseOrderDrafts(managerCtx, {
      threshold: 10,
      targetStock: 50,
      activeOnly: true,
    });
    await invSvc.adjustInventoryStock(managerCtx, {
      productId: skn001.id,
      mode: "ADJUSTMENT_DELTA",
      quantity: 3,
      expectedVersion: skn001.inventory!.version,
      reason: "Receive 3 units manually",
    });
    await expect(
      poSvc.confirmPurchaseOrderDrafts(managerCtx, {
        confirmationId: preview2.confirmationId!,
      }),
    ).rejects.toThrow(/changed/i);

    // 5. Inventory adjustment reservedQuantity validation + availableStock check
    const updatedSkn001Inv = await invSvc.getInventoryByProductId(managerCtx, skn001.id);
    expect(updatedSkn001Inv.quantityOnHand).toBe(7);
    expect(updatedSkn001Inv.availableStock).toBe(7);
    await expect(
      invSvc.adjustInventoryStock(managerCtx, {
        productId: skn001.id,
        mode: "ADJUSTMENT_DELTA",
        quantity: -20,
        expectedVersion: updatedSkn001Inv.version,
        reason: "Invalid negative drop",
      }),
    ).rejects.toThrow(/negative/i);
  });

  it("verifies Price Preview, Transactional Price Update (Scenario 03), Atomic Rollback, and Historical Order Price Preservation", async () => {
    const prisma = getPrismaClient();
    const productsSvc = new ProductsService(prisma, permEngine);

    const skn001Before = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-001" } });
    const historicalItemBefore = await prisma.orderItem.findFirstOrThrow({
      where: { productId: skn001Before.id },
    });

    // 1. Canonical Scenario 03 preview: 6 active premium skincare +10% (excludes inactive SKU-SKN-007)
    const preview = await productsSvc.previewPriceAdjustment(adminCtx, {
      selection: { categorySlug: "skincare", isPremium: true, activeOnly: true },
      operation: "PERCENTAGE_INCREASE",
      percentage: 10,
    });
    expect(preview.affectedCount).toBe(6);
    expect(preview.excludedCount).toBe(10);
    expect(
      preview.excludedProducts.some(
        (p) => p.sku === "SKU-SKN-007" && p.reason === "Product is inactive",
      ),
    ).toBe(true);
    expect(
      preview.excludedProducts.filter((p) => p.reason === "Product is not premium"),
    ).toHaveLength(9);
    expect(preview.changes.find((c) => c.sku === "SKU-SKN-001")?.newPriceInr).toBe("1648.90");
    // Preview must NOT modify DB
    expect(
      (
        await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-001" } })
      ).priceInr.toString(),
    ).toBe("1499");

    // 2. Concurrent / partial failure atomicity test: bump the LAST product version only -> entire batch rolls back
    const lastTarget = preview.changes[preview.changes.length - 1]!;
    await prisma.product.update({
      where: { id: lastTarget.productId },
      data: { version: { increment: 1 } },
    });
    await expect(
      productsSvc.confirmPriceAdjustment(adminCtx, { confirmationId: preview.confirmationId! }),
    ).rejects.toThrow(/changed/i);

    // Verify SKU-SKN-001 (first item) was NOT partially updated!
    const skn001AfterRollback = await prisma.product.findUniqueOrThrow({
      where: { sku: "SKU-SKN-001" },
    });
    expect(skn001AfterRollback.version).toBe(skn001Before.version);
    expect(skn001AfterRollback.priceInr.toString()).toBe("1499");

    // 3. Fresh preview + confirm updates all 6 products cleanly and preserves historical order prices
    const freshPreview = await productsSvc.previewPriceAdjustment(adminCtx, {
      selection: { categorySlug: "skincare", isPremium: true, activeOnly: true },
      operation: "PERCENTAGE_INCREASE",
      percentage: 10,
    });
    const confirmed = await productsSvc.confirmPriceAdjustment(
      { ...adminCtx, idempotencyKey: "price-confirm-idem-01" },
      { confirmationId: freshPreview.confirmationId! },
    );
    expect(confirmed.updatedCount).toBe(6);
    expect(confirmed.verification.verified).toBe(true);
    expect(confirmed.updatedProducts.find((p) => p.sku === "SKU-SKN-001")?.newPriceInr).toBe(
      "1648.90",
    );

    // Historical order line item price remains ₹1,499.00
    const historicalItemAfter = await prisma.orderItem.findUniqueOrThrow({
      where: { id: historicalItemBefore.id },
    });
    expect(historicalItemAfter.unitPriceInr.toString()).toBe(
      historicalItemBefore.unitPriceInr.toString(),
    );
  });

  it("verifies Reports CSV Generation, Formula Injection Neutralization, Checksum Integrity, and Role-Aware Dashboard", async () => {
    const prisma = getPrismaClient();
    const reportsSvc = new ReportsService(prisma, permEngine);
    const dashboardSvc = new DashboardService(prisma, permEngine);

    // Inject a temporary formula-injection payload into a test product name before generating SALES_SUMMARY report
    const targetProd = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-FRG-001" } });
    const origName = targetProd.name;
    await prisma.product.update({
      where: { id: targetProd.id },
      data: { name: '=CMD("evil")' },
    });

    try {
      const salesReport = await reportsSvc.generateReport(viewerCtx, {
        reportType: "SALES_SUMMARY",
        format: "CSV",
        title: "November Top Sales CSV",
        filters: { from: "2026-11-01", to: "2026-11-30" },
      });
      expect(salesReport.status).toBe("GENERATED");
      expect(salesReport.rowCount).toBe(25);
      expect(salesReport.checksumSha256).toMatch(/^[a-f0-9]{64}$/);

      const download = await reportsSvc.downloadReportCsv(viewerCtx, salesReport.id);
      expect(download.csvContent).toContain(`"'=CMD(""evil"")"`);
      expect(download.csvContent).not.toContain(",=CMD(");
    } finally {
      await prisma.product.update({
        where: { id: targetProd.id },
        data: { name: origName },
      });
    }

    const failedPayReport = await reportsSvc.generateReport(managerCtx, {
      reportType: "FAILED_PAYMENTS",
      format: "CSV",
      filters: {
        amountOperator: "GT",
        thresholdAmountInr: 5000,
        lastDays: 7,
        referenceDateIso: "2026-12-02T12:00:00.000Z",
      },
    });
    expect(failedPayReport.rowCount).toBe(8);
    const dlPay = await reportsSvc.downloadReportCsv(managerCtx, failedPayReport.id);
    expect(dlPay.csvContent).toContain("Payment Reference,Order Number");

    // Role-aware dashboard omits restricted metrics for VIEWER while returning them for ADMIN
    const viewerDash = await dashboardSvc.getDashboardSummary(viewerCtx);
    expect(viewerDash.restrictedModules).toContain("payments");
    expect(viewerDash.metrics.failedPaymentCount).toBeNull();
    expect(viewerDash.metrics.failedPaymentAmountInr).toBeNull();
    expect(viewerDash.metrics.activeSupplierCount).toBeNull();

    const expectedActiveProducts = await prisma.product.count({ where: { isActive: true } });
    const adminDash = await dashboardSvc.getDashboardSummary(adminCtx);
    expect(adminDash.restrictedModules).toEqual([]);
    expect(adminDash.metrics.activeProductCount).toBe(expectedActiveProducts);
    expect(adminDash.metrics.activeProductCount).toBe(96);
    expect(adminDash.metrics.activeSupplierCount).toBe(15);
    expect(adminDash.metrics.failedPaymentCount).toBeGreaterThan(0);
  });
});
