import type { PricePreviewResultDto, PurchaseOrderPreviewResultDto } from "@intentflow/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCatalog } from "../prisma/seed/catalog.seed.js";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
import { seedSales } from "../prisma/seed/sales.seed.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";
import { resolveActionInputBindings } from "../src/engines/action-registry/action-bindings.js";
import {
  createActionExecutionContext,
  toBusinessAuthorizationContext,
} from "../src/engines/action-registry/action-context.js";
import type { ActionRegistry } from "../src/engines/action-registry/action-registry.js";
import { createActionRegistry } from "../src/engines/action-registry/action-registry.factory.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../src/engines/permissions/permission.types.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import {
  buildBusinessServices,
  type BusinessServicesBundle,
} from "../src/modules/business.wiring.js";

const DATABASE_URL = assertSafeTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  devDatabaseUrl:
    process.env.INTENTFLOW_TEST_GUARD_VERIFIED === "1" ? undefined : process.env.DATABASE_URL,
}).url;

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
      sessionVersion: 1,
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });

  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role.name as AuthenticatedUser["role"],
    permissions: user.role.rolePermissions.map(
      (rp) => rp.permission.code,
    ) as AuthenticatedUser["permissions"],
    sessionId: session.id,
    sessionVersion: session.sessionVersion,
  };
}

describe("Phase 06-V Action Registry, Auth Revalidation, Report & Mutation Security Suite", () => {
  let registry: ActionRegistry;
  let services: BusinessServicesBundle;
  let adminActor: AuthenticatedUser;
  let managerActor: AuthenticatedUser;
  let viewerActor: AuthenticatedUser;

  beforeAll(async () => {
    initDatabasePool(DATABASE_URL);
    const prisma = getPrismaClient();
    await assertConnectedTestDatabaseIdentity(prisma);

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

    await seedRbac(prisma);
    const catalog = await seedCatalog(prisma);
    await seedSales(prisma, catalog.products);

    const permissionEngine = new PermissionEngine();
    services = buildBusinessServices(prisma, { permissionEngine });
    registry = createActionRegistry(services, permissionEngine, { prisma });

    adminActor = await loadSeededActor("admin@intentflow.demo");
    managerActor = await loadSeededActor("manager@intentflow.demo");
    viewerActor = await loadSeededActor("viewer@intentflow.demo");
  }, 30_000);

  afterAll(async () => {
    await closeDatabase();
  });

  it("IF-001, IF-016 & IF-020: revalidates DB permissions, session, account status, and role changes on every execution", async () => {
    const prisma = getPrismaClient();
    const originalManagerCtx = createActionExecutionContext({
      actor: managerActor,
      correlationId: "corr-if020",
    });

    // 1. Authorized execution succeeds
    const initial = await registry.execute<{ summary: { totalFailedPayments: number } }>(
      "payments.analyze_failures",
      {
        lastDays: 7,
        amountOperator: "GT",
        thresholdAmountInr: 5000,
        referenceDateIso: "2026-12-02T12:00:00.000Z",
      },
      originalManagerCtx,
    );
    expect(initial.summary.totalFailedPayments).toBe(8);

    // 2. Revoke payments:read from MANAGER in PostgreSQL and reuse exact original context -> DENIED
    const managerRole = await prisma.role.findUniqueOrThrow({ where: { name: "MANAGER" } });
    const paymentsPerm = await prisma.permission.findUniqueOrThrow({
      where: { code: "payments:read" },
    });
    await prisma.rolePermission.delete({
      where: { roleId_permissionId: { roleId: managerRole.id, permissionId: paymentsPerm.id } },
    });

    await expect(
      registry.execute(
        "payments.analyze_failures",
        {
          lastDays: 7,
          amountOperator: "GT",
          thresholdAmountInr: 5000,
          referenceDateIso: "2026-12-02T12:00:00.000Z",
        },
        originalManagerCtx,
      ),
    ).rejects.toThrow(/lacks required permission/i);

    // 3. Restore permission -> original context succeeds again
    await prisma.rolePermission.create({
      data: { roleId: managerRole.id, permissionId: paymentsPerm.id },
    });
    const restored = await registry.execute<{ summary: { totalFailedPayments: number } }>(
      "payments.analyze_failures",
      {
        lastDays: 7,
        amountOperator: "GT",
        thresholdAmountInr: 5000,
        referenceDateIso: "2026-12-02T12:00:00.000Z",
      },
      originalManagerCtx,
    );
    expect(restored.summary.totalFailedPayments).toBe(8);

    // 4. Role change in DB (MANAGER -> VIEWER) takes effect on original context
    const viewerRole = await prisma.role.findUniqueOrThrow({ where: { name: "VIEWER" } });
    await prisma.user.update({
      where: { id: managerActor.userId },
      data: { roleId: viewerRole.id },
    });
    await expect(
      registry.execute(
        "payments.analyze_failures",
        { lastDays: 7, amountOperator: "GT", thresholdAmountInr: 5000 },
        originalManagerCtx,
      ),
    ).rejects.toThrow(/lacks required permission/i);
    await prisma.user.update({
      where: { id: managerActor.userId },
      data: { roleId: managerRole.id },
    });

    // 5. Revoke AuthSession -> DENIED
    await prisma.authSession.update({
      where: { id: managerActor.sessionId },
      data: { revokedAt: new Date() },
    });
    await expect(
      registry.execute("products.search", { q: "Serum" }, originalManagerCtx),
    ).rejects.toThrow(/REVOKED/i);

    // 6. Expired AuthSession -> DENIED
    const expiredSession = await prisma.authSession.create({
      data: {
        userId: managerActor.userId,
        sessionVersion: managerActor.sessionVersion ?? 1,
        createdAt: new Date(Date.now() - 7200_000),
        expiresAt: new Date(Date.now() - 3600_000),
      },
    });
    const expiredCtx = createActionExecutionContext({
      actor: { ...managerActor, sessionId: expiredSession.id },
      correlationId: "corr-expired-sess",
    });
    await expect(registry.execute("products.search", { q: "Serum" }, expiredCtx)).rejects.toThrow(
      /EXPIRED/i,
    );

    // 7. Deactivated account -> DENIED
    const freshSession = await prisma.authSession.create({
      data: {
        userId: managerActor.userId,
        sessionVersion: managerActor.sessionVersion ?? 1,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const activeCtx = createActionExecutionContext({
      actor: { ...managerActor, sessionId: freshSession.id },
      correlationId: "corr-inactive-user",
    });
    await prisma.user.update({
      where: { id: managerActor.userId },
      data: { isActive: false },
    });
    await expect(registry.execute("products.search", { q: "Serum" }, activeCtx)).rejects.toThrow(
      /INACTIVE/i,
    );
    await prisma.user.update({
      where: { id: managerActor.userId },
      data: { isActive: true },
    });

    // Refresh managerActor sessionId for subsequent tests
    managerActor = { ...managerActor, sessionId: freshSession.id };

    // 8. Unknown sessionId & unavailable DB resolver fail closed
    const unknownSessionCtx = createActionExecutionContext({
      actor: { ...managerActor, sessionId: "99999999-9999-4999-8999-999999999999" },
      correlationId: "corr-unknown-sess",
    });
    await expect(
      registry.execute("products.search", { q: "Serum" }, unknownSessionCtx),
    ).rejects.toThrow(/NOT_FOUND/i);

    const brokenRegistry = createActionRegistry(services, new PermissionEngine(), {
      prisma: {
        authSession: {
          findUnique: async () => {
            throw new Error("Simulated PostgreSQL outage");
          },
        },
      } as unknown as PrismaClient,
    });
    await expect(
      brokenRegistry.execute("products.search", { q: "Serum" }, activeCtx),
    ).rejects.toThrow(/failing closed/i);
  });

  it("IF-017, IF-019, IF-011, IF-004, IF-005 & IF-013: executes payment analysis -> bound report generation -> semantic & permission checks", async () => {
    const prisma = getPrismaClient();
    const managerCtx = createActionExecutionContext({
      actor: managerActor,
      correlationId: "corr-report-flow",
    });

    // IF-017: Paginated search explicitly marks incomplete dataset
    const pagedProducts = await registry.execute<{
      matchingCount: number;
      returnedCount: number;
      isCompleteDataset: boolean;
      canonicalFilterScopeId: string;
    }>("products.search", { page: 1, limit: 10 }, managerCtx);
    expect(pagedProducts.matchingCount).toBe(100);
    expect(pagedProducts.returnedCount).toBe(10);
    expect(pagedProducts.isCompleteDataset).toBe(false);
    expect(pagedProducts.canonicalFilterScopeId).toHaveLength(64);

    // IF-019: Execute payments.analyze_failures and bind reportFilter -> reports.generate.filters
    const analysis = await registry.execute<Record<string, unknown>>(
      "payments.analyze_failures",
      {
        lastDays: 7,
        amountOperator: "GT",
        thresholdAmountInr: 5000,
        referenceDateIso: "2026-12-02T12:00:00.000Z",
      },
      managerCtx,
    );

    const boundReportInput = resolveActionInputBindings({
      targetMetadata: registry.getPublicMetadata("reports.generate"),
      baseInput: {
        reportType: "FAILED_PAYMENTS",
        format: "CSV",
        title: "IF-019 Bound Payment Failures",
      },
      bindings: [
        {
          sourceStepId: "step-analyze",
          outputKey: "reportFilter",
          targetInputKey: "filters",
        },
      ],
      stepOutputs: new Map([
        [
          "step-analyze",
          {
            metadata: registry.getPublicMetadata("payments.analyze_failures"),
            output: analysis,
          },
        ],
      ]),
      validateResolvedTargetInput: (input) => registry.validateInput("reports.generate", input),
    });

    const generated = await registry.execute<{ reportId: string; report: { rowCount: number } }>(
      "reports.generate",
      boundReportInput,
      managerCtx,
    );
    expect(generated.report.rowCount).toBe(8);

    const exported = await registry.execute<{ protectedDownloadPath: string; rowCount: number }>(
      "reports.export",
      { reportId: generated.reportId },
      managerCtx,
    );
    expect(exported.rowCount).toBe(8);
    expect(exported.protectedDownloadPath).toBe(`/api/v1/reports/${generated.reportId}/download`);

    // IF-004: Revoking payments:read removes report from listReports & pagination totals and denies export
    const managerRole = await prisma.role.findUniqueOrThrow({ where: { name: "MANAGER" } });
    const paymentsPerm = await prisma.permission.findUniqueOrThrow({
      where: { code: "payments:read" },
    });
    await prisma.rolePermission.delete({
      where: { roleId_permissionId: { roleId: managerRole.id, permissionId: paymentsPerm.id } },
    });

    const bCtxNoPay = toBusinessAuthorizationContext(
      createActionExecutionContext({
        actor: {
          ...managerActor,
          permissions: managerActor.permissions.filter((p) => p !== "payments:read"),
        },
        correlationId: "corr-no-pay",
      }),
    );
    const listedAfterRevoke = await services.reportsService.listReports(bCtxNoPay, {
      page: 1,
      limit: 20,
      sortBy: "createdAt",
      sortOrder: "desc",
    });
    expect(listedAfterRevoke.items.some((r) => r.id === generated.reportId)).toBe(false);
    expect(listedAfterRevoke.pagination.totalItems).toBe(0);
    await expect(
      services.reportsService.getReportById(bCtxNoPay, generated.reportId),
    ).rejects.toThrow(/permission/i);
    await expect(
      registry.execute("reports.export", { reportId: generated.reportId }, managerCtx),
    ).rejects.toThrow(/permission/i);

    await prisma.rolePermission.create({
      data: { roleId: managerRole.id, permissionId: paymentsPerm.id },
    });

    // IF-005: Artifact-specific supplier permission requirements on INVENTORY_REPLENISHMENT
    const invReportWithSuppliers = await registry.execute<{ reportId: string }>(
      "reports.generate",
      {
        reportType: "INVENTORY_REPLENISHMENT",
        format: "CSV",
        filters: { threshold: 10, targetStock: 50, activeOnly: true },
      },
      managerCtx,
    );
    const fullCsv = await services.reportsService.downloadReportCsv(
      toBusinessAuthorizationContext(managerCtx),
      invReportWithSuppliers.reportId,
    );
    expect(fullCsv.csvContent).toContain("Supplier Code");
    expect(fullCsv.csvContent).toContain("Supplier Name");

    // Revoke suppliers:read while retaining inventory:read -> original artifact DENIED
    const suppliersPerm = await prisma.permission.findUniqueOrThrow({
      where: { code: "suppliers:read" },
    });
    await prisma.rolePermission.delete({
      where: { roleId_permissionId: { roleId: managerRole.id, permissionId: suppliersPerm.id } },
    });

    const bCtxNoSup = toBusinessAuthorizationContext(
      createActionExecutionContext({
        actor: {
          ...managerActor,
          permissions: managerActor.permissions.filter((p) => p !== "suppliers:read"),
        },
        correlationId: "corr-no-sup",
      }),
    );
    await expect(
      services.reportsService.downloadReportCsv(bCtxNoSup, invReportWithSuppliers.reportId),
    ).rejects.toThrow(/permission/i);

    // Generate a new redacted report without suppliers:read -> permitted & contains NO supplier columns
    const redactedReport = await services.reportsService.generateReport(bCtxNoSup, {
      reportType: "INVENTORY_REPLENISHMENT",
      format: "CSV",
      filters: { threshold: 10, targetStock: 50, activeOnly: true },
    });
    const redactedCsv = await services.reportsService.downloadReportCsv(
      bCtxNoSup,
      redactedReport.id,
    );
    expect(redactedCsv.csvContent).not.toContain("Supplier Code");
    expect(redactedCsv.csvContent).not.toContain("Supplier Name");

    await prisma.rolePermission.create({
      data: { roleId: managerRole.id, permissionId: suppliersPerm.id },
    });

    // Cleanup Viewer reference
    expect(viewerActor.role).toBe("VIEWER");
  });

  it("IF-014, IF-021, IF-002, IF-003, IF-006, IF-007 & IF-009: blocks autonomous EXECUTE and enforces confirmation session, expiry, payload integrity, PO readback & concurrency", async () => {
    const prisma = getPrismaClient();
    const adminCtx = createActionExecutionContext({
      actor: adminActor,
      correlationId: "corr-mut-sec",
      idempotencyKey: "idem-mut-sec-1",
    });

    // PREPARE works, autonomous EXECUTE via ActionRegistry is blocked until Phase 10
    const pricePrepare = await registry.execute<{
      stage: "PREVIEW";
      preview: PricePreviewResultDto;
    }>(
      "products.update_price",
      {
        mode: "PREPARE",
        request: {
          selection: { categorySlug: "skincare", isPremium: true },
          operation: "PERCENTAGE_INCREASE",
          percentage: 10,
        },
      },
      adminCtx,
    );
    expect(pricePrepare.stage).toBe("PREVIEW");
    expect(pricePrepare.preview.affectedCount).toBe(6);

    await expect(
      registry.execute(
        "products.update_price",
        { mode: "EXECUTE", confirmationId: pricePrepare.preview.confirmationId! },
        adminCtx,
      ),
    ).rejects.toThrow(
      /requires complete workflow, execution, claim, step, confirmation, and approval bindings/i,
    );

    // IF-003: Expired confirmation persists EXPIRED status in PostgreSQL
    await prisma.operationConfirmation.update({
      where: { id: pricePrepare.preview.confirmationId! },
      data: {
        createdAt: new Date(Date.now() - 120_000),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await expect(
      services.productsService.confirmPriceAdjustment(toBusinessAuthorizationContext(adminCtx), {
        confirmationId: pricePrepare.preview.confirmationId!,
      }),
    ).rejects.toThrow(/expired/i);

    const persistedExpired = await prisma.operationConfirmation.findUniqueOrThrow({
      where: { id: pricePrepare.preview.confirmationId! },
    });
    expect(persistedExpired.status).toBe("EXPIRED");

    // PO preview + IF-006 (notes tampering) + IF-002 (cross-session replay) + IF-007 + IF-009
    const managerCtx = createActionExecutionContext({
      actor: managerActor,
      correlationId: "corr-po-sec",
      idempotencyKey: "idem-po-sec-1",
    });
    const poPrepare = await registry.execute<{
      stage: "PREVIEW";
      preview: PurchaseOrderPreviewResultDto;
    }>(
      "purchase_orders.create_draft",
      {
        mode: "PREPARE",
        request: {
          threshold: 10,
          targetStock: 50,
          activeOnly: true,
          notes: "Approved preview note",
        },
      },
      managerCtx,
    );
    expect(poPrepare.preview.proposedDraftCount).toBe(9);
    const poConfId = poPrepare.preview.confirmationId!;

    // IF-006: Changing notes at confirmation time is rejected
    await expect(
      services.purchaseOrdersService.confirmPurchaseOrderDrafts(
        toBusinessAuthorizationContext(managerCtx),
        { confirmationId: poConfId, notes: "Tampered note" },
      ),
    ).rejects.toThrow(/do not match the frozen preview/i);

    // Legitimate manual confirmation succeeds & verifies exact 9 POs / 12 items / 556 units
    const confirmedPo = await services.purchaseOrdersService.confirmPurchaseOrderDrafts(
      toBusinessAuthorizationContext(managerCtx),
      { confirmationId: poConfId, notes: "Approved preview note" },
    );
    expect(confirmedPo.createdCount).toBe(9);
    expect(confirmedPo.verification.verified).toBe(true);
    expect(confirmedPo.verification.checkedCount).toBe(12);

    // IF-002: Same-user replay from a DIFFERENT session is rejected (403)
    const secondManagerSession = await prisma.authSession.create({
      data: {
        userId: managerActor.userId,
        sessionVersion: managerActor.sessionVersion ?? 1,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const secondSessionCtx = toBusinessAuthorizationContext(
      createActionExecutionContext({
        actor: { ...managerActor, sessionId: secondManagerSession.id },
        correlationId: "corr-cross-session",
        idempotencyKey: "idem-po-sec-1",
      }),
    );
    await expect(
      services.purchaseOrdersService.confirmPurchaseOrderDrafts(secondSessionCtx, {
        confirmationId: poConfId,
      }),
    ).rejects.toThrow(/different login session/i);

    // Same-session replay succeeds idempotently without duplicating POs
    const replayedPo = await services.purchaseOrdersService.confirmPurchaseOrderDrafts(
      toBusinessAuthorizationContext(managerCtx),
      { confirmationId: poConfId },
    );
    expect(replayedPo.idempotentReplay).toBe(true);
    expect(replayedPo.createdCount).toBe(9);

    // IF-009: Stock change invalidates stale PO preview
    const stalePreview = await services.purchaseOrdersService.previewPurchaseOrderDrafts(
      toBusinessAuthorizationContext(managerCtx),
      { threshold: 10, targetStock: 50, activeOnly: true },
    );
    const firstProdId = stalePreview.supplierGroups[0]!.items[0]!.productId;
    await prisma.inventory.update({
      where: { productId: firstProdId },
      data: { quantityOnHand: { increment: 1 }, version: { increment: 1 } },
    });
    await expect(
      services.purchaseOrdersService.confirmPurchaseOrderDrafts(
        {
          ...toBusinessAuthorizationContext(managerCtx),
          idempotencyKey: "idem-po-stale-2",
        },
        { confirmationId: stalePreview.confirmationId! },
      ),
    ).rejects.toThrow(/Inventory state changed/i);
  });
});
