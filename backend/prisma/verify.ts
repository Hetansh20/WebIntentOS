import { parseEnv } from "../src/config/env.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import { getSeedReferenceDate, istToUtcDate } from "./seed/config.js";
import { PERMISSIONS_SEED, ROLE_DEFINITIONS } from "./seed/rbac.seed.js";

function assertCheck(name: string, passed: boolean, detail: unknown): void {
  if (!passed) {
    throw new Error(`Integrity check FAILED [${name}]: ${JSON.stringify(detail)}`);
  }
}

function decimalToPaise(val: { toString(): string }): number {
  const [wholeStr, fracStr = ""] = val.toString().split(".");
  const whole = Number(wholeStr);
  const frac = Number(fracStr.padEnd(2, "0").slice(0, 2));
  return whole * 100 + frac;
}

async function main(): Promise<void> {
  const env = parseEnv(process.env);
  const refDate = getSeedReferenceDate();

  initDatabasePool(env.DATABASE_URL);
  const prisma = getPrismaClient();

  // 1. Entity counts
  const [
    roles,
    permissions,
    rolePermissions,
    users,
    categories,
    suppliers,
    products,
    inventory,
    customers,
    orders,
    orderItems,
    payments,
    purchaseOrders,
    workflows,
    workflowSteps,
    approvals,
    auditLogs,
    reports,
  ] = await Promise.all([
    prisma.role.count(),
    prisma.permission.count(),
    prisma.rolePermission.count(),
    prisma.user.count(),
    prisma.category.count(),
    prisma.supplier.count(),
    prisma.product.count(),
    prisma.inventory.count(),
    prisma.customer.count(),
    prisma.order.count(),
    prisma.orderItem.count(),
    prisma.payment.count(),
    prisma.purchaseOrder.count(),
    prisma.workflow.count(),
    prisma.workflowStep.count(),
    prisma.workflowApproval.count(),
    prisma.auditLog.count(),
    prisma.report.count(),
  ]);

  assertCheck("roles_count", roles === 3, { expected: 3, actual: roles });
  assertCheck("permissions_count", permissions === PERMISSIONS_SEED.length, {
    expected: PERMISSIONS_SEED.length,
    actual: permissions,
  });
  assertCheck("users_count", users === 3, { expected: 3, actual: users });
  assertCheck("categories_count", categories === 10, { expected: 10, actual: categories });
  assertCheck("suppliers_count", suppliers === 15, { expected: 15, actual: suppliers });
  assertCheck("products_count", products === 100, { expected: 100, actual: products });
  assertCheck("inventory_count", inventory === 100, { expected: 100, actual: inventory });
  assertCheck("customers_count", customers === 200, { expected: 200, actual: customers });
  assertCheck("orders_count", orders === 500, { expected: 500, actual: orders });
  assertCheck("payments_count", payments === 500, { expected: 500, actual: payments });
  assertCheck(
    "initial_empty_operational_tables",
    purchaseOrders + workflows + workflowSteps + approvals + auditLogs + reports === 0,
    {
      purchaseOrders,
      workflows,
      workflowSteps,
      approvals,
      auditLogs,
      reports,
    },
  );

  // 2. Role-permission matrix & non-authenticatable Phase 02 users
  const dbRoles = await prisma.role.findMany({
    include: { rolePermissions: { include: { permission: true } } },
  });
  for (const expectedRole of ROLE_DEFINITIONS) {
    const found = dbRoles.find((r) => r.name === expectedRole.name);
    assertCheck(`role_exists_${expectedRole.name}`, Boolean(found), { role: expectedRole.name });
    const actualCodes = new Set(found!.rolePermissions.map((rp) => rp.permission.code));
    assertCheck(
      `role_perm_count_${expectedRole.name}`,
      actualCodes.size === expectedRole.permissions.length,
      {
        expected: expectedRole.permissions.length,
        actual: actualCodes.size,
      },
    );
    for (const p of expectedRole.permissions) {
      assertCheck(`role_perm_${expectedRole.name}_${p}`, actualCodes.has(p), { missing: p });
    }
  }
  const dbUsers = await prisma.user.findMany();
  const bcryptHashPattern = /^\$2[aby]\$\d{2}\$.{53}$/;
  for (const u of dbUsers) {
    const isValidNullOrBcrypt = u.passwordHash === null || bcryptHashPattern.test(u.passwordHash);
    assertCheck(`user_no_plaintext_password_${u.email}`, isValidNullOrBcrypt, {
      email: u.email,
      hasPasswordHash: u.passwordHash !== null,
    });
  }

  // 3. Inventory invariants & Scenario 02 boundaries
  const allInventory = await prisma.inventory.findMany({
    include: { product: { include: { defaultSupplier: true } } },
  });
  for (const inv of allInventory) {
    assertCheck(
      `inv_bounds_${inv.product.sku}`,
      inv.quantityOnHand >= 0 &&
        inv.reservedQuantity >= 0 &&
        inv.reservedQuantity <= inv.quantityOnHand,
      { sku: inv.product.sku, onHand: inv.quantityOnHand, reserved: inv.reservedQuantity },
    );
  }
  const lowStock = allInventory.filter((i) => i.quantityOnHand < 10);
  const zeroStock = allInventory.filter((i) => i.quantityOnHand === 0);
  const exactTen = allInventory.filter((i) => i.quantityOnHand === 10);
  const between11And49 = allInventory.filter(
    (i) => i.quantityOnHand >= 11 && i.quantityOnHand <= 49,
  );
  const atLeast50 = allInventory.filter((i) => i.quantityOnHand >= 50);
  const totalRestockUnits = lowStock.reduce(
    (sum, i) => sum + Math.max(0, 50 - i.quantityOnHand),
    0,
  );
  const lowStockSupplierCodes = new Set(lowStock.map((i) => i.product.defaultSupplier.code));
  assertCheck("scenario02_low_stock_count", lowStock.length === 12, { actual: lowStock.length });
  assertCheck("scenario02_zero_stock_count", zeroStock.length === 4, { actual: zeroStock.length });
  assertCheck("scenario02_exact_ten_count", exactTen.length === 3, { actual: exactTen.length });
  assertCheck("scenario02_mid_range_count", between11And49.length === 16, {
    actual: between11And49.length,
  });
  assertCheck("scenario02_above_target_count", atLeast50.length === 69, {
    actual: atLeast50.length,
  });
  assertCheck("scenario02_multiple_suppliers", lowStockSupplierCodes.size >= 5, {
    supplierCount: lowStockSupplierCodes.size,
  });

  // 4. Financial consistency across all 500 orders & payments
  const fullOrders = await prisma.order.findMany({
    include: { items: true, payments: true },
  });
  for (const ord of fullOrders) {
    let sumLinesPaise = 0;
    for (const item of ord.items) {
      const expectedLine =
        decimalToPaise(item.unitPriceInr) * item.quantity - decimalToPaise(item.discountInr);
      const actualLine = decimalToPaise(item.lineTotalInr);
      assertCheck(`line_total_${ord.orderNumber}`, actualLine === expectedLine, {
        expectedLine,
        actualLine,
      });
      sumLinesPaise += actualLine;
    }
    const subtotalPaise = decimalToPaise(ord.subtotalInr);
    const totalPaise = decimalToPaise(ord.totalInr);
    const expectedTotal =
      subtotalPaise - decimalToPaise(ord.discountInr) + decimalToPaise(ord.taxInr);
    assertCheck(`order_subtotal_${ord.orderNumber}`, subtotalPaise === sumLinesPaise, {
      subtotalPaise,
      sumLinesPaise,
    });
    assertCheck(`order_total_${ord.orderNumber}`, totalPaise === expectedTotal, {
      totalPaise,
      expectedTotal,
    });
    for (const pay of ord.payments) {
      assertCheck(
        `payment_amount_${pay.paymentRef}`,
        decimalToPaise(pay.amountInr) === totalPaise,
        {
          paymentAmount: pay.amountInr.toString(),
          orderTotal: ord.totalInr.toString(),
        },
      );
    }
  }

  // 5. Scenario 01 boundary verification (last 7 days from refDate, FAILED, > ₹5000)
  const sevenDaysAgo = new Date(refDate.getTime() - 7 * 24 * 60 * 60 * 1000);
  const s1Matching = await prisma.payment.findMany({
    where: {
      status: "FAILED",
      amountInr: { gt: "5000.00" },
      transactedAt: { gte: sevenDaysAgo, lte: refDate },
    },
    orderBy: { transactedAt: "desc" },
  });
  const s1Exact5000 = await prisma.payment.count({
    where: {
      status: "FAILED",
      amountInr: "5000.00",
      transactedAt: { gte: sevenDaysAgo, lte: refDate },
    },
  });
  const s1FailedBelow5000 = await prisma.payment.count({
    where: {
      status: "FAILED",
      amountInr: { lt: "5000.00" },
      transactedAt: { gte: sevenDaysAgo, lte: refDate },
    },
  });
  const s1FailedOutsideWindow = await prisma.payment.count({
    where: {
      status: "FAILED",
      amountInr: { gt: "5000.00" },
      transactedAt: { lt: sevenDaysAgo },
    },
  });
  const s1SucceededAbove5000 = await prisma.payment.count({
    where: {
      status: "SUCCEEDED",
      amountInr: { gt: "5000.00" },
      transactedAt: { gte: sevenDaysAgo, lte: refDate },
    },
  });
  const s1MatchingTotalPaise = s1Matching.reduce((acc, p) => acc + decimalToPaise(p.amountInr), 0);
  const s1Reasons = new Set(s1Matching.map((p) => p.failureCode));

  assertCheck("scenario01_matching_count", s1Matching.length === 8, { actual: s1Matching.length });
  assertCheck("scenario01_exact_5000_excluded", s1Exact5000 === 2, { actual: s1Exact5000 });
  assertCheck("scenario01_below_5000_excluded", s1FailedBelow5000 === 6, {
    actual: s1FailedBelow5000,
  });
  assertCheck("scenario01_outside_window_exists", s1FailedOutsideWindow >= 5, {
    actual: s1FailedOutsideWindow,
  });
  assertCheck("scenario01_succeeded_above_5000_exists", s1SucceededAbove5000 >= 25, {
    actual: s1SucceededAbove5000,
  });
  assertCheck("scenario01_multiple_failure_reasons", s1Reasons.size === 5, {
    reasons: [...s1Reasons],
  });

  // 6. Scenario 03 & Scenario 07 fixtures
  const s3Targets = await prisma.product.findMany({
    where: {
      category: { slug: "skincare" },
      isPremium: true,
      isActive: true,
    },
    orderBy: { sku: "asc" },
  });
  const serumMatches = await prisma.product.findMany({
    where: {
      name: { contains: "Serum", mode: "insensitive" },
      isActive: true,
    },
    orderBy: { sku: "asc" },
  });
  assertCheck("scenario03_premium_active_skincare", s3Targets.length === 6, {
    actual: s3Targets.length,
  });
  assertCheck("scenario07_ambiguous_serums", serumMatches.length >= 4, {
    actual: serumMatches.length,
  });

  // 7. Scenario 04 sales comparison (Oct 2026 vs Nov 2026 IST, CONFIRMED/FULFILLED + SUCCEEDED)
  const octStart = istToUtcDate(2026, 10, 1, 0, 0, 0);
  const novStart = istToUtcDate(2026, 11, 1, 0, 0, 0);
  const decStart = istToUtcDate(2026, 12, 1, 0, 0, 0);

  const octOrders = await prisma.order.findMany({
    where: {
      status: { in: ["CONFIRMED", "FULFILLED"] },
      placedAt: { gte: octStart, lt: novStart },
      payments: { some: { status: "SUCCEEDED" } },
    },
  });
  const novOrders = await prisma.order.findMany({
    where: {
      status: { in: ["CONFIRMED", "FULFILLED"] },
      placedAt: { gte: novStart, lt: decStart },
      payments: { some: { status: "SUCCEEDED" } },
    },
    include: { items: { include: { product: true } } },
  });

  const octRevenuePaise = octOrders.reduce((s, o) => s + decimalToPaise(o.totalInr), 0);
  const novRevenuePaise = novOrders.reduce((s, o) => s + decimalToPaise(o.totalInr), 0);
  assertCheck(
    "scenario04_oct_nov_growth",
    novRevenuePaise > octRevenuePaise && octRevenuePaise > 0,
    {
      octRevenuePaise,
      novRevenuePaise,
    },
  );

  const productRevenue = new Map<
    string,
    { sku: string; name: string; revenuePaise: number; units: number }
  >();
  for (const ord of novOrders) {
    for (const item of ord.items) {
      const prev = productRevenue.get(item.product.sku) ?? {
        sku: item.product.sku,
        name: item.product.name,
        revenuePaise: 0,
        units: 0,
      };
      prev.revenuePaise += decimalToPaise(item.lineTotalInr);
      prev.units += item.quantity;
      productRevenue.set(item.product.sku, prev);
    }
  }
  const top5Nov = [...productRevenue.values()]
    .sort(
      (a, b) => b.revenuePaise - a.revenuePaise || b.units - a.units || a.sku.localeCompare(b.sku),
    )
    .slice(0, 5);
  assertCheck("scenario04_top5_products", top5Nov.length === 5, { top5Nov });

  console.log(
    JSON.stringify(
      {
        verified: true,
        referenceDate: refDate.toISOString(),
        counts: {
          roles,
          permissions,
          rolePermissions,
          users,
          categories,
          suppliers,
          products,
          inventory,
          customers,
          orders,
          orderItems,
          payments,
          purchaseOrders,
          workflows,
        },
        fixtures: {
          scenario01: {
            matchingFailedPaymentsAbove5000Count: s1Matching.length,
            matchingTotalInr: (s1MatchingTotalPaise / 100).toFixed(2),
            exact5000ExcludedCount: s1Exact5000,
            below5000ExcludedCount: s1FailedBelow5000,
            outsideWindowExcludedCount: s1FailedOutsideWindow,
            succeededAbove5000ExcludedCount: s1SucceededAbove5000,
            distinctFailureCodes: [...s1Reasons].sort(),
          },
          scenario02: {
            lowStockCount: lowStock.length,
            zeroStockCount: zeroStock.length,
            exactTenBoundaryCount: exactTen.length,
            supplierGroupCount: lowStockSupplierCodes.size,
            totalRestockUnitsTo50: totalRestockUnits,
          },
          scenario03: {
            activePremiumSkincareCount: s3Targets.length,
            skus: s3Targets.map((p) => ({ sku: p.sku, priceInr: p.priceInr.toString() })),
          },
          scenario04: {
            octOrders: octOrders.length,
            octRevenueInr: (octRevenuePaise / 100).toFixed(2),
            novOrders: novOrders.length,
            novRevenueInr: (novRevenuePaise / 100).toFixed(2),
            top5NovemberProducts: top5Nov.map((p) => ({
              sku: p.sku,
              name: p.name,
              units: p.units,
              revenueInr: (p.revenuePaise / 100).toFixed(2),
            })),
          },
          scenario07: {
            activeSerumMatchesCount: serumMatches.length,
            serumNames: serumMatches.map((p) => p.name),
          },
        },
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error("Verification failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
