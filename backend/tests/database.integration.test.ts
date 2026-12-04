import { Prisma } from "../src/generated/prisma/client.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCatalog } from "../prisma/seed/catalog.seed.js";
import { getSeedReferenceDate, istToUtcDate } from "../prisma/seed/config.js";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
import { seedSales } from "../prisma/seed/sales.seed.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";

const testDbUrl = assertSafeTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  devDatabaseUrl:
    process.env.INTENTFLOW_TEST_GUARD_VERIFIED === "1" ? undefined : process.env.DATABASE_URL,
}).url;

async function cleanTestTables(): Promise<void> {
  const prisma = getPrismaClient();
  // Clean in reverse dependency order without touching schema or migrations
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

describe("Phase 02 Real PostgreSQL Integration Suite", () => {
  beforeAll(async () => {
    initDatabasePool(testDbUrl);
    await assertConnectedTestDatabaseIdentity(getPrismaClient());
    await cleanTestTables();
  });

  afterAll(async () => {
    await cleanTestTables();
    await closeDatabase();
  });

  it("1. connects Prisma Client to isolated PostgreSQL test database", async () => {
    const prisma = getPrismaClient();
    const res = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1 AS ok`;
    expect(res[0]?.ok).toBe(1);
  });

  it("2. verifies migrations created all core and auth tables", async () => {
    const prisma = getPrismaClient();
    const rows = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    `;
    const names = new Set(rows.map((r) => r.table_name));
    const expected = [
      "roles",
      "permissions",
      "role_permissions",
      "users",
      "auth_sessions",
      "operation_confirmations",
      "categories",
      "suppliers",
      "products",
      "inventory",
      "customers",
      "orders",
      "order_items",
      "payments",
      "purchase_orders",
      "purchase_order_items",
      "reports",
      "workflows",
      "workflow_steps",
      "workflow_approvals",
      "audit_logs",
    ];
    for (const t of expected) {
      expect(names.has(t)).toBe(true);
    }
  });

  it("3–13. enforces relational integrity, unique constraints, and PostgreSQL CHECK invariants", async () => {
    const prisma = getPrismaClient();

    const role = await prisma.role.create({
      data: { name: "ADMIN", description: "Test Admin" },
    });
    const perm = await prisma.permission.create({
      data: { code: "test:perm", description: "Test Perm" },
    });
    await prisma.rolePermission.create({
      data: { roleId: role.id, permissionId: perm.id },
    });

    const user = await prisma.user.create({
      data: { name: "Test Admin", email: "test.admin@example.invalid", roleId: role.id },
    });
    const category = await prisma.category.create({
      data: { slug: "test-cat", name: "Test Cat", description: "Cat" },
    });
    const supplier = await prisma.supplier.create({
      data: {
        code: "TSUP-1",
        name: "Test Sup",
        contactName: "Test",
        contactEmail: "sup@example.invalid",
        contactPhone: "000",
        leadTimeDays: 3,
      },
    });
    const product = await prisma.product.create({
      data: {
        sku: "TSKU-1",
        name: "Test Product",
        description: "Desc",
        categoryId: category.id,
        defaultSupplierId: supplier.id,
        priceInr: "100.00",
      },
    });
    const inventory = await prisma.inventory.create({
      data: { productId: product.id, quantityOnHand: 20, reservedQuantity: 5 },
    });
    const customer = await prisma.customer.create({
      data: {
        code: "TCUST-1",
        fullName: "Cust",
        email: "cust@example.invalid",
        city: "Mumbai",
        segment: "RETAIL",
      },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: "TORD-1",
        customerId: customer.id,
        status: "CONFIRMED",
        subtotalInr: "200.00",
        totalInr: "200.00",
        placedAt: new Date("2026-11-15T10:00:00.000Z"),
        items: {
          create: {
            productId: product.id,
            quantity: 2,
            unitPriceInr: "100.00",
            lineTotalInr: "200.00",
          },
        },
        payments: {
          create: {
            paymentRef: "TPAY-1",
            amountInr: "200.00",
            method: "UPI",
            status: "SUCCEEDED",
            transactedAt: new Date("2026-11-15T10:01:00.000Z"),
          },
        },
      },
    });
    expect(inventory.id).toBeTruthy();

    // 4. FK rejection
    await expect(
      prisma.user.create({
        data: {
          name: "Bad FK",
          email: "badfk@example.invalid",
          roleId: "00000000-0000-0000-0000-000000000099",
        },
      }),
    ).rejects.toThrow();

    // 5. Duplicate user email rejected
    await expect(
      prisma.user.create({
        data: { name: "Dup", email: "test.admin@example.invalid", roleId: role.id },
      }),
    ).rejects.toThrow();

    // 6. Duplicate SKU rejected
    await expect(
      prisma.product.create({
        data: {
          sku: "TSKU-1",
          name: "Dup",
          description: "Dup",
          categoryId: category.id,
          defaultSupplierId: supplier.id,
          priceInr: "50.00",
        },
      }),
    ).rejects.toThrow();

    // 7. Duplicate paymentRef rejected
    await expect(
      prisma.payment.create({
        data: {
          paymentRef: "TPAY-1",
          orderId: order.id,
          amountInr: "200.00",
          method: "UPI",
          status: "FAILED",
          transactedAt: new Date(),
        },
      }),
    ).rejects.toThrow();

    // 8. Duplicate role-permission grant rejected
    await expect(
      prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: perm.id },
      }),
    ).rejects.toThrow();

    // 9. Negative inventory rejected
    await expect(
      prisma.inventory.update({
        where: { id: inventory.id },
        data: { quantityOnHand: -1 },
      }),
    ).rejects.toThrow();

    // 10. Reserved > quantityOnHand & negative reserved rejected
    await expect(
      prisma.inventory.update({
        where: { id: inventory.id },
        data: { reservedQuantity: 25 },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.inventory.update({
        where: { id: inventory.id },
        data: { reservedQuantity: -2 },
      }),
    ).rejects.toThrow();

    // 11. Negative product price rejected
    await expect(
      prisma.product.create({
        data: {
          sku: "TSKU-NEG",
          name: "Neg",
          description: "Neg",
          categoryId: category.id,
          defaultSupplierId: supplier.id,
          priceInr: "-10.00",
        },
      }),
    ).rejects.toThrow();

    // 12. Non-positive order item quantity rejected
    await expect(
      prisma.orderItem.create({
        data: {
          orderId: order.id,
          productId: product.id,
          quantity: 0,
          unitPriceInr: "100.00",
          lineTotalInr: "0.00",
        },
      }),
    ).rejects.toThrow();

    // 13. Non-positive purchase order quantity rejected
    const po = await prisma.purchaseOrder.create({
      data: {
        poNumber: "TPO-1",
        supplierId: supplier.id,
        createdByUserId: user.id,
        totalEstimatedInr: "100.00",
      },
    });
    await expect(
      prisma.purchaseOrderItem.create({
        data: {
          purchaseOrderId: po.id,
          productId: product.id,
          currentStockSnapshot: 5,
          targetStockSnapshot: 50,
          orderQuantity: 0,
          unitCostInr: "100.00",
          lineTotalInr: "0.00",
        },
      }),
    ).rejects.toThrow();
  });

  it("14–16. preserves Decimal precision, transaction rollback, and historical order prices", async () => {
    const prisma = getPrismaClient();
    const cat = await prisma.category.findUniqueOrThrow({ where: { slug: "test-cat" } });
    const sup = await prisma.supplier.findUniqueOrThrow({ where: { code: "TSUP-1" } });

    // 14. Exact Decimal arithmetic (no float drift on 0.1 + 0.2 or large INR values)
    const d1 = new Prisma.Decimal("1499.00");
    const d2 = d1.mul(new Prisma.Decimal("1.10")).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    expect(d2.toFixed(2)).toBe("1648.90");

    const preciseProd = await prisma.product.create({
      data: {
        sku: "TSKU-PREC",
        name: "Precise Serum",
        description: "Precise",
        categoryId: cat.id,
        defaultSupplierId: sup.id,
        priceInr: "99999999.99",
      },
    });
    expect(preciseProd.priceInr.toFixed(2)).toBe("99999999.99");

    // 15. Transaction rollback
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.product.create({
          data: {
            sku: "TSKU-ROLLBACK",
            name: "Should Rollback",
            description: "Desc",
            categoryId: cat.id,
            defaultSupplierId: sup.id,
            priceInr: "250.00",
          },
        });
        throw new Error("Force rollback");
      }),
    ).rejects.toThrow("Force rollback");
    expect(await prisma.product.findUnique({ where: { sku: "TSKU-ROLLBACK" } })).toBeNull();

    // 16. Historical order price isolation after product price update
    await prisma.product.update({
      where: { sku: "TSKU-1" },
      data: { priceInr: "555.00", version: { increment: 1 } },
    });
    const historicalOrder = await prisma.order.findUniqueOrThrow({
      where: { orderNumber: "TORD-1" },
      include: { items: true },
    });
    expect(historicalOrder.totalInr.toFixed(2)).toBe("200.00");
    expect(historicalOrder.items[0]?.unitPriceInr.toFixed(2)).toBe("100.00");
  });

  it("17–20. enforces workflow persistence, step uniqueness, approval consumption, and idempotency", async () => {
    const prisma = getPrismaClient();
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: "test.admin@example.invalid" },
    });

    const wf = await prisma.workflow.create({
      data: {
        ownerUserId: user.id,
        rawObjective: "Increase premium skincare prices by 10%",
        status: "AWAITING_APPROVAL",
        idempotencyKey: "idem-wf-1",
      },
    });

    await prisma.workflowStep.create({
      data: {
        workflowId: wf.id,
        stepIndex: 0,
        logicalStepId: "search-skincare",
        actionId: "products.search",
        dependsOnStepIndices: [],
        inputJson: { category: "skincare", isPremium: true },
        cost: 1,
        idempotencyKey: "step-idem-0",
      },
    });

    // 18. Duplicate stepIndex or logicalStepId rejected
    await expect(
      prisma.workflowStep.create({
        data: {
          workflowId: wf.id,
          stepIndex: 0,
          logicalStepId: "other-id",
          actionId: "products.search",
          dependsOnStepIndices: [],
          inputJson: {},
          cost: 1,
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.workflowStep.create({
        data: {
          workflowId: wf.id,
          stepIndex: 1,
          logicalStepId: "search-skincare",
          actionId: "products.search",
          dependsOnStepIndices: [],
          inputJson: {},
          cost: 1,
        },
      }),
    ).rejects.toThrow();

    // 20. Duplicate idempotencyKey rejected for same owner / workflow / PO user
    await expect(
      prisma.workflow.create({
        data: {
          ownerUserId: user.id,
          rawObjective: "Duplicate",
          idempotencyKey: "idem-wf-1",
        },
      }),
    ).rejects.toThrow();

    // 19. Atomic approval consumption guard
    const approval = await prisma.workflowApproval.create({
      data: {
        workflowId: wf.id,
        requestedByUserId: user.id,
        status: "APPROVED",
        actionId: "products.update_price",
        payloadJson: { percentage: 10 },
        payloadHash: "sha256-payload",
        snapshotHash: "sha256-snapshot",
        expectedVersionsJson: { "TSKU-1": 2 },
        previewJson: { affectedCount: 1 },
        expiresAt: new Date(Date.now() + 15 * 60_000),
      },
    });

    const firstConsume = await prisma.workflowApproval.updateMany({
      where: { id: approval.id, status: "APPROVED", expiresAt: { gt: new Date() } },
      data: { status: "CONSUMED", consumedAt: new Date() },
    });
    const secondConsume = await prisma.workflowApproval.updateMany({
      where: { id: approval.id, status: "APPROVED" },
      data: { status: "CONSUMED", consumedAt: new Date() },
    });
    expect(firstConsume.count).toBe(1);
    expect(secondConsume.count).toBe(0);
  });

  it("21–25. seeds deterministic demo dataset, verifies canonical fixtures, and preserves user edits on rerun", async () => {
    await cleanTestTables();
    const prisma = getPrismaClient();

    await seedRbac(prisma);
    const { products } = await seedCatalog(prisma);
    await seedSales(prisma, products);

    // 21. Scenario 01 boundaries
    const refDate = getSeedReferenceDate();
    const sevenDaysAgo = new Date(refDate.getTime() - 7 * 24 * 60 * 60 * 1000);
    const s1Matches = await prisma.payment.count({
      where: {
        status: "FAILED",
        amountInr: { gt: "5000.00" },
        transactedAt: { gte: sevenDaysAgo, lte: refDate },
      },
    });
    const s1Exact5000 = await prisma.payment.count({
      where: {
        status: "FAILED",
        amountInr: "5000.00",
        transactedAt: { gte: sevenDaysAgo, lte: refDate },
      },
    });
    expect(s1Matches).toBe(8);
    expect(s1Exact5000).toBe(2);

    // 22. Scenario 02 boundaries
    const lowStock = await prisma.inventory.count({ where: { quantityOnHand: { lt: 10 } } });
    const zeroStock = await prisma.inventory.count({ where: { quantityOnHand: 0 } });
    expect(lowStock).toBe(12);
    expect(zeroStock).toBe(4);

    // 23. Scenario 04 Oct vs Nov sales
    const octStart = istToUtcDate(2026, 10, 1, 0, 0, 0);
    const novStart = istToUtcDate(2026, 11, 1, 0, 0, 0);
    const decStart = istToUtcDate(2026, 12, 1, 0, 0, 0);
    const octSum = await prisma.order.aggregate({
      where: {
        status: { in: ["CONFIRMED", "FULFILLED"] },
        placedAt: { gte: octStart, lt: novStart },
        payments: { some: { status: "SUCCEEDED" } },
      },
      _sum: { totalInr: true },
    });
    const novSum = await prisma.order.aggregate({
      where: {
        status: { in: ["CONFIRMED", "FULFILLED"] },
        placedAt: { gte: novStart, lt: decStart },
        payments: { some: { status: "SUCCEEDED" } },
      },
      _sum: { totalInr: true },
    });
    expect(Number(novSum._sum.totalInr)).toBeGreaterThan(Number(octSum._sum.totalInr));

    // 24. Scenario 03 & Scenario 07 fixtures
    const premiumSkincare = await prisma.product.count({
      where: { category: { slug: "skincare" }, isPremium: true, isActive: true },
    });
    const serums = await prisma.product.count({
      where: { name: { contains: "Serum", mode: "insensitive" }, isActive: true },
    });
    expect(premiumSkincare).toBe(6);
    expect(serums).toBeGreaterThanOrEqual(4);

    // 25. Repeatability & non-overwrite of user modifications
    await prisma.product.update({
      where: { sku: "SKU-SKN-001" },
      data: { priceInr: "1648.90", version: { increment: 1 } },
    });

    await seedRbac(prisma);
    const { products: productsSecondRun } = await seedCatalog(prisma);
    await seedSales(prisma, productsSecondRun);

    expect(await prisma.product.count()).toBe(100);
    expect(await prisma.order.count()).toBe(500);
    expect(await prisma.payment.count()).toBe(500);
    const modified = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-001" } });
    expect(modified.priceInr.toFixed(2)).toBe("1648.90");
    expect(modified.version).toBe(2);
  }, 30_000);
});
