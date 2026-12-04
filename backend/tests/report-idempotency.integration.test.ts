import { randomUUID } from "node:crypto";
import { PERMISSION_CODES } from "@intentflow/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedCatalog } from "../prisma/seed/catalog.seed.js";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
import { seedSales } from "../prisma/seed/sales.seed.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import { AppError } from "../src/errors/app-error.js";
import { ReportsService } from "../src/modules/reports/reports.service.js";
import { PasswordService } from "../src/security/password.service.js";

const verifiedTarget = assertSafeTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  devDatabaseUrl:
    process.env.INTENTFLOW_TEST_GUARD_VERIFIED === "1" ? undefined : process.env.DATABASE_URL,
});
const testDbUrl = verifiedTarget.url;

describe("IF-010 Persistent Report Idempotency Integration Suite", () => {
  let prisma: ReturnType<typeof getPrismaClient>;
  let reportsService: ReportsService;
  let adminActorId: string;

  beforeAll(async () => {
    initDatabasePool(testDbUrl);
    prisma = getPrismaClient(testDbUrl);
    await assertConnectedTestDatabaseIdentity(prisma, verifiedTarget.databaseName);

    await prisma.auditLog.deleteMany({});
    await prisma.workflowStepAttempt.deleteMany({});
    await prisma.workflowExecution.deleteMany({});
    await prisma.workflowApproval.deleteMany({});
    await prisma.workflowStep.deleteMany({});
    await prisma.report.deleteMany({});
    await prisma.purchaseOrderItem.deleteMany({});
    await prisma.purchaseOrder.deleteMany({});
    await prisma.workflowClarification.deleteMany({});
    await prisma.workflow.deleteMany({});
    await prisma.payment.deleteMany({});
    await prisma.orderItem.deleteMany({});
    await prisma.order.deleteMany({});
    await prisma.customer.deleteMany({});
    await prisma.inventory.deleteMany({});
    await prisma.product.deleteMany({});
    await prisma.supplier.deleteMany({});
    await prisma.category.deleteMany({});
    await prisma.operationConfirmation.deleteMany({});
    await prisma.authSession.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.rolePermission.deleteMany({});
    await prisma.permission.deleteMany({});
    await prisma.role.deleteMany({});

    await seedRbac(prisma);
    const catalog = await seedCatalog(prisma);
    await seedSales(prisma, catalog.products);

    const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: "ADMIN" } });
    const pw = new PasswordService(10);
    const admin = await prisma.user.create({
      data: {
        email: "admin-idem@intentflow.test",
        passwordHash: await pw.hash("AdminPass123!"),
        name: "Admin Idem",
        roleId: adminRole.id,
        isActive: true,
      },
    });
    adminActorId = admin.id;
    reportsService = new ReportsService(prisma, new PermissionEngine());
  });

  beforeEach(async () => {
    await prisma.report.deleteMany({});
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it("deduplicates sequential and concurrent report generation with identical idempotencyKey", async () => {
    const ctx = {
      actor: {
        userId: adminActorId,
        email: "admin-idem@intentflow.test",
        name: "Admin Idem",
        role: "ADMIN" as const,
        permissions: [...PERMISSION_CODES],
        sessionId: randomUUID(),
        sessionVersion: 1,
      },
      correlationId: randomUUID(),
    };
    const key = "report-idem-key-001";
    const input = {
      reportType: "FAILED_PAYMENTS" as const,
      format: "CSV" as const,
      filters: {
        amountOperator: "GT" as const,
        thresholdAmountInr: 5000,
      },
    };

    const first = await reportsService.generateReport(ctx, input, { idempotencyKey: key });
    const second = await reportsService.generateReport(ctx, input, { idempotencyKey: key });
    expect(second.id).toBe(first.id);
    expect(second.checksumSha256).toBe(first.checksumSha256);

    const countAfterSeq = await prisma.report.count({ where: { ownerUserId: adminActorId } });
    expect(countAfterSeq).toBe(1);

    // Concurrent race with a fresh key
    const raceKey = "report-idem-race-002";
    const results = await Promise.allSettled([
      reportsService.generateReport(ctx, input, { idempotencyKey: raceKey }),
      reportsService.generateReport(ctx, input, { idempotencyKey: raceKey }),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    const countAfterRace = await prisma.report.count({
      where: { ownerUserId: adminActorId, idempotencyKey: raceKey },
    });
    expect(countAfterRace).toBe(1);
  });

  it("rejects idempotencyKey reuse with different parameters (409) and enforces current permissions on replay (403)", async () => {
    const fullCtx = {
      actor: {
        userId: adminActorId,
        email: "admin-idem@intentflow.test",
        name: "Admin Idem",
        role: "ADMIN" as const,
        permissions: [...PERMISSION_CODES],
        sessionId: randomUUID(),
        sessionVersion: 1,
      },
      correlationId: randomUUID(),
    };
    const key = "report-idem-mismatch-003";
    const input = {
      reportType: "FAILED_PAYMENTS" as const,
      format: "CSV" as const,
      filters: { amountOperator: "GT" as const, thresholdAmountInr: 5000 },
    };

    await reportsService.generateReport(fullCtx, input, { idempotencyKey: key });

    await expect(
      reportsService.generateReport(
        fullCtx,
        {
          ...input,
          filters: { amountOperator: "GT" as const, thresholdAmountInr: 9000 },
        },
        { idempotencyKey: key },
      ),
    ).rejects.toThrowError(AppError);

    // Revoked payments:read cannot replay the cached artifact even with matching key & parameters
    const revokedCtx = {
      ...fullCtx,
      actor: {
        ...fullCtx.actor,
        permissions: fullCtx.actor.permissions.filter((p) => p !== "payments:read"),
      },
    };
    await expect(
      reportsService.generateReport(revokedCtx, input, { idempotencyKey: key }),
    ).rejects.toThrow(/permission/i);
  });
});
