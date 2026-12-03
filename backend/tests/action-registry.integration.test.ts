import type {
  PriceConfirmResultDto,
  PricePreviewResultDto,
  PurchaseOrderConfirmResultDto,
  ReplenishmentPreviewResultDto,
} from "@intentflow/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import {
  createActionExecutionContext,
  createTrustedApprovalCapability,
} from "../src/engines/action-registry/action-context.js";
import type { ActionRegistry } from "../src/engines/action-registry/action-registry.js";
import { createActionRegistry } from "../src/engines/action-registry/action-registry.factory.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../src/engines/permissions/permission.types.js";
import {
  buildBusinessServices,
  type BusinessServicesBundle,
} from "../src/modules/business.wiring.js";
import { seedCatalog } from "../prisma/seed/catalog.seed.js";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
import { seedSales } from "../prisma/seed/sales.seed.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
if (!DATABASE_URL || !new URL(DATABASE_URL).pathname.endsWith("_test")) {
  throw new Error(
    "Refusing to run Phase 06 action registry integration suite without an isolated *_test DB.",
  );
}

async function loadSeededActor(email: string): Promise<AuthenticatedUser> {
  const prisma = getPrismaClient();
  const user = await prisma.user.findUnique({
    where: { email },
    include: {
      role: {
        include: {
          rolePermissions: { include: { permission: true } },
        },
      },
    },
  });
  if (!user) throw new Error(`Seeded user ${email} not found`);

  const session = await prisma.authSession.create({
    data: {
      userId: user.id,
      sessionVersion: user.sessionVersion,
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });

  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role.code,
    permissions: user.role.rolePermissions.map(
      (rp) => rp.permission.code,
    ) as AuthenticatedUser["permissions"],
    sessionId: session.id,
    sessionVersion: user.sessionVersion,
  };
}

describe("Phase 06 Action Registry Real PostgreSQL Integration Suite", () => {
  let registry: ActionRegistry;
  let services: BusinessServicesBundle;
  let adminActor: AuthenticatedUser;
  let managerActor: AuthenticatedUser;
  let viewerActor: AuthenticatedUser;

  beforeAll(async () => {
    initDatabasePool(DATABASE_URL);
    const prisma = getPrismaClient();
    await prisma.auditLog.deleteMany();
    await prisma.workflowApproval.deleteMany();
    await prisma.workflowStep.deleteMany();
    await prisma.report.deleteMany();
    await prisma.purchaseOrderItem.deleteMany();
    await prisma.purchaseOrder.deleteMany();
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
    await seedRbac(prisma);
    const catalog = await seedCatalog(prisma);
    await seedSales(prisma, catalog.products);

    const permissionEngine = new PermissionEngine();
    services = buildBusinessServices(prisma, {
      permissionEngine,
    } as unknown as Parameters<typeof buildBusinessServices>[1]);
    registry = createActionRegistry(services, permissionEngine);

    adminActor = await loadSeededActor("admin@intentflow.demo");
    managerActor = await loadSeededActor("manager@intentflow.demo");
    viewerActor = await loadSeededActor("viewer@intentflow.demo");
  }, 30_000);

  afterAll(async () => {
    await closeDatabase();
  });

  it("verifies read-only actions and canonical demo fixtures through ActionRegistry", async () => {
    const adminCtx = createActionExecutionContext({
      actor: adminActor,
      correlationId: "int-admin",
    });
    const viewerCtx = createActionExecutionContext({
      actor: viewerActor,
      correlationId: "int-viewer",
    });

    // 1. products.search (canonical Serum search -> 5 active matches)
    const serumRes = await registry.execute<{
      items: Array<{ id: string }>;
      matchingCount: number;
    }>("products.search", { q: "Serum", isActive: true, page: 1, limit: 20 }, adminCtx);
    expect(serumRes.matchingCount).toBe(5);

    // 2. products.compare
    const compareRes = await registry.execute<{ comparisonSummary: { count: number } }>(
      "products.compare",
      { ids: serumRes.items.slice(0, 2).map((p) => p.id) },
      adminCtx,
    );
    expect(compareRes.comparisonSummary.count).toBe(2);

    // 3. inventory.search & inventory.calculate_reorder (12 low stock, 556 units, 9 groups)
    const invSearch = await registry.execute<{ matchingCount: number }>(
      "inventory.search",
      { stockStatus: "LOW_STOCK", activeOnly: true },
      adminCtx,
    );
    expect(invSearch.matchingCount).toBe(12);

    const reorderAdmin = await registry.execute<ReplenishmentPreviewResultDto>(
      "inventory.calculate_reorder",
      { threshold: 10, targetStock: 50, activeOnly: true },
      adminCtx,
    );
    expect(reorderAdmin.matchingProductCount).toBe(12);
    expect(reorderAdmin.totalReorderUnits).toBe(556);
    expect(reorderAdmin.supplierGroupCount).toBe(9);
    expect(reorderAdmin.estimatedCostAvailable).toBe(false);

    // Viewer lacks suppliers:read so supplierGroups are redacted cleanly
    const reorderViewer = await registry.execute<ReplenishmentPreviewResultDto>(
      "inventory.calculate_reorder",
      { threshold: 10, targetStock: 50, activeOnly: true },
      viewerCtx,
    );
    expect(reorderViewer.matchingProductCount).toBe(12);
    expect(reorderViewer.supplierGroups).toEqual([]);

    // 4. suppliers.resolve
    const supRes = await registry.execute<{ resolvedSupplierCount: number }>(
      "suppliers.resolve",
      { productIds: serumRes.items.map((p) => p.id) },
      adminCtx,
    );
    expect(supRes.resolvedSupplierCount).toBeGreaterThanOrEqual(1);

    // 5. orders.search
    const ordRes = await registry.execute<{ matchingCount: number }>(
      "orders.search",
      { page: 1, limit: 10 },
      adminCtx,
    );
    expect(ordRes.matchingCount).toBe(500);

    // 6. payments.search (strict GT 5000 excludes 5000.00) & payments.analyze_failures canonical fixture
    const paySearch = await registry.execute<{ items: Array<{ amountInr: string }> }>(
      "payments.search",
      { status: "FAILED", amountOperator: "GT", amountValue: 5000, limit: 50 },
      adminCtx,
    );
    expect(paySearch.items.every((p) => Number(p.amountInr) > 5000)).toBe(true);

    const payAnalysis = await registry.execute<{
      summary: {
        totalFailedPayments: number;
        totalFailedAmountInr: string;
        distinctFailureCodes: number;
      };
    }>(
      "payments.analyze_failures",
      {
        lastDays: 7,
        amountOperator: "GT",
        thresholdAmountInr: 5000,
        referenceDateIso: "2026-12-02T12:00:00.000Z",
      },
      adminCtx,
    );
    expect(payAnalysis.summary.totalFailedPayments).toBe(8);
    expect(payAnalysis.summary.totalFailedAmountInr).toBe("73794.00");
    expect(payAnalysis.summary.distinctFailureCodes).toBe(5);

    // 7. sales.get_summary & sales.compare (Oct vs Nov 2026 canonical)
    const salesSummary = await registry.execute<{ summary: { qualifyingOrderCount: number } }>(
      "sales.get_summary",
      { includeTopProductsLimit: 5, trendGranularity: "MONTH" },
      adminCtx,
    );
    expect(salesSummary.summary.qualifyingOrderCount).toBeGreaterThan(0);

    const salesCmp = await registry.execute<{
      periodA: { netRevenueInr: string };
      periodB: { netRevenueInr: string };
      delta: { absoluteRevenueDifferenceInr: string };
    }>(
      "sales.compare",
      {
        periodA: { label: "Oct 2026", from: "2026-10-01", to: "2026-10-31" },
        periodB: { label: "Nov 2026", from: "2026-11-01", to: "2026-11-30" },
        topLimit: 5,
      },
      adminCtx,
    );
    expect(salesCmp.periodA.netRevenueInr).toBe("303494.00");
    expect(salesCmp.periodB.netRevenueInr).toBe("1239869.00");
    expect(salesCmp.delta.absoluteRevenueDifferenceInr).toBe("+936375.00");
  });

  it("enforces approval gating and executes confirmed price update & draft PO mutations safely in isolated test DB", async () => {
    const prisma = getPrismaClient();
    const adminCtx = createActionExecutionContext({
      actor: adminActor,
      correlationId: "int-mut-admin",
      idempotencyKey: "11111111-1111-4111-8111-111111111191",
    });

    // 1. Price update PREPARE -> canonical 6 active premium skincare items (1499 -> 1648.90)
    const prepPrice = await registry.execute<{ stage: "PREVIEW"; preview: PricePreviewResultDto }>(
      "products.update_price",
      {
        mode: "PREPARE",
        request: {
          selection: { categorySlug: "skincare", isPremium: true, activeOnly: true },
          operation: "PERCENTAGE_INCREASE",
          percentage: 10,
        },
      },
      adminCtx,
    );
    expect(prepPrice.preview.affectedCount).toBe(6);
    const serumPreview = prepPrice.preview.changes.find((c) => c.sku === "SKU-SKN-001");
    expect(serumPreview?.oldPriceInr).toBe("1499.00");
    expect(serumPreview?.newPriceInr).toBe("1648.90");

    // Unapproved EXECUTE is rejected
    await expect(
      registry.execute(
        "products.update_price",
        { mode: "EXECUTE", confirmationId: prepPrice.preview.confirmationId! },
        adminCtx,
      ),
    ).rejects.toThrow(/requires a trusted server-validated approval capability/i);

    // Approved EXECUTE succeeds with server-issued capability and restores cleanly
    const priceCap = createTrustedApprovalCapability({
      confirmationId: prepPrice.preview.confirmationId!,
      issuedToUserId: adminActor.userId,
      actionId: "products.update_price",
      expiresAtIso: prepPrice.preview.expiresAt!,
    });
    const execPrice = await registry.execute<{ stage: "EXECUTED"; result: PriceConfirmResultDto }>(
      "products.update_price",
      { mode: "EXECUTE", confirmationId: prepPrice.preview.confirmationId! },
      createActionExecutionContext({
        actor: adminActor,
        correlationId: "int-mut-price-exec",
        idempotencyKey: "11111111-1111-4111-8111-111111111192",
        approvalCapability: priceCap,
      }),
    );
    expect(execPrice.result.updatedCount).toBe(6);
    expect(execPrice.result.verification.verified).toBe(true);

    // Restore original prices on isolated test DB
    for (const upd of execPrice.result.updatedProducts) {
      await prisma.product.update({
        where: { id: upd.productId },
        data: { priceInr: upd.oldPriceInr, version: upd.previousVersion },
      });
    }

    // 2. Purchase Order PREPARE -> 9 drafts, 556 units -> unapproved blocked -> approved EXECUTE
    const prepPo = await registry.execute<{
      stage: "PREVIEW";
      preview: {
        confirmationId: string | null;
        expiresAt: string | null;
        proposedDraftCount: number;
        totalReorderUnits: number;
      };
    }>(
      "purchase_orders.create_draft",
      {
        mode: "PREPARE",
        request: { threshold: 10, targetStock: 50, activeOnly: true },
      },
      adminCtx,
    );
    expect(prepPo.preview.proposedDraftCount).toBe(9);
    expect(prepPo.preview.totalReorderUnits).toBe(556);

    const poCap = createTrustedApprovalCapability({
      confirmationId: prepPo.preview.confirmationId!,
      issuedToUserId: adminActor.userId,
      actionId: "purchase_orders.create_draft",
      expiresAtIso: prepPo.preview.expiresAt!,
    });
    const execPo = await registry.execute<{
      stage: "EXECUTED";
      result: PurchaseOrderConfirmResultDto;
    }>(
      "purchase_orders.create_draft",
      { mode: "EXECUTE", confirmationId: prepPo.preview.confirmationId! },
      createActionExecutionContext({
        actor: adminActor,
        correlationId: "int-mut-po-exec",
        idempotencyKey: "11111111-1111-4111-8111-111111111193",
        approvalCapability: poCap,
      }),
    );
    expect(execPo.result.createdCount).toBe(9);
    expect(execPo.result.verification.verified).toBe(true);
    const totalPoItems = execPo.result.purchaseOrders.reduce((acc, po) => acc + po.items.length, 0);
    expect(totalPoItems).toBe(12);

    // Cleanup test PO rows
    const createdPoIds = execPo.result.purchaseOrders.map((po) => po.id);
    await prisma.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: { in: createdPoIds } } });
    await prisma.purchaseOrder.deleteMany({ where: { id: { in: createdPoIds } } });
  });

  it("enforces report ownership, dynamic source-data permissions, and execution-time permission changes", async () => {
    const prisma = getPrismaClient();
    const mgrCtx = createActionExecutionContext({
      actor: managerActor,
      correlationId: "int-rep-mgr",
    });

    const genRes = await registry.execute<{
      reportId: string;
      artifactDescriptor: { protectedDownloadPath: string };
    }>(
      "reports.generate",
      {
        reportType: "FAILED_PAYMENTS",
        format: "CSV",
        title: "Phase 06 Registry Test Report",
        filters: {
          lastDays: 7,
          amountOperator: "GT",
          thresholdAmountInr: 5000,
          referenceDateIso: "2026-12-02T12:00:00.000Z",
        },
      },
      mgrCtx,
    );
    expect(genRes.artifactDescriptor.protectedDownloadPath).toBe(
      `/api/v1/reports/${genRes.reportId}/download`,
    );

    // Owner (Manager) can export
    const expRes = await registry.execute<{ rowCount: number; checksumSha256: string | null }>(
      "reports.export",
      { reportId: genRes.reportId },
      mgrCtx,
    );
    expect(expRes.rowCount).toBe(8);
    expect(expRes.checksumSha256).toBeTruthy();

    // Non-owner Viewer cannot export (ownership + source-data permission enforced)
    await expect(
      registry.execute(
        "reports.export",
        { reportId: genRes.reportId },
        createActionExecutionContext({ actor: viewerActor, correlationId: "int-rep-viewer" }),
      ),
    ).rejects.toThrow(/permission/i);

    // Permission revocation after discovery/generation is still enforced at execution time
    const downgradedManager: AuthenticatedUser = {
      ...managerActor,
      permissions: managerActor.permissions.filter((p) => p !== "payments:read"),
    };
    await expect(
      registry.execute(
        "reports.export",
        { reportId: genRes.reportId },
        createActionExecutionContext({
          actor: downgradedManager,
          correlationId: "int-rep-revoked",
        }),
      ),
    ).rejects.toThrow(/permission/i);

    await prisma.report.delete({ where: { id: genRes.reportId } });
  });
});
