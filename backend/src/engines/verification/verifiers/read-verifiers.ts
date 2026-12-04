import { buildPrismaTimestampFilter, resolveDateWindow } from "../../../business/date-range.js";
import {
  decimalToPaise,
  paiseToInrString,
  signedPaiseToDeltaString,
} from "../../../business/money.js";
import type { OrderStatus, PaymentStatus, PrismaClient } from "../../../generated/prisma/client.js";
import type { StepVerificationOutcome } from "./mutation-verifiers.js";

const QUALIFYING_ORDER_STATUSES: OrderStatus[] = ["CONFIRMED", "FULFILLED"];

export async function verifyPaymentSearchReadback(params: {
  prisma: PrismaClient;
  resolvedInput: Record<string, unknown>;
  stepOutput: Record<string, unknown>;
}): Promise<StepVerificationOutcome> {
  const { prisma, resolvedInput, stepOutput } = params;
  const status = resolvedInput.status as PaymentStatus | undefined;
  const from = resolvedInput.from as string | undefined;
  const to = resolvedInput.to as string | undefined;
  const amountOperator = resolvedInput.amountOperator as string | undefined;
  const amountValue =
    (resolvedInput.amountValue as number | undefined) ??
    (resolvedInput.amountInr as number | undefined);
  const minAmount = resolvedInput.minAmount as number | undefined;

  const where: Record<string, unknown> = {};
  if (status) where.status = status;
  const transactedAtFilter = buildPrismaTimestampFilter(resolveDateWindow({ from, to }));
  if (transactedAtFilter) {
    where.transactedAt = transactedAtFilter;
  }
  if (amountValue !== undefined) {
    const thresholdStr = paiseToInrString(decimalToPaise(amountValue));
    if (amountOperator === "GT") where.amountInr = { gt: thresholdStr };
    else if (amountOperator === "GTE") where.amountInr = { gte: thresholdStr };
    else if (amountOperator === "LT") where.amountInr = { lt: thresholdStr };
    else if (amountOperator === "LTE") where.amountInr = { lte: thresholdStr };
    else if (amountOperator === "EQ") where.amountInr = { equals: thresholdStr };
  } else if (minAmount !== undefined) {
    where.amountInr = { gte: paiseToInrString(decimalToPaise(minAmount as string | number)) };
  }

  const liveCount = await prisma.payment.count({ where });
  const totalCount =
    typeof stepOutput.matchingCount === "number"
      ? stepOutput.matchingCount
      : typeof stepOutput.totalCount === "number"
        ? stepOutput.totalCount
        : Array.isArray(stepOutput.items)
          ? stepOutput.items.length
          : null;

  if (totalCount !== null && totalCount !== liveCount) {
    return {
      status: "MISMATCH",
      expectedState: { liveMatchingCount: liveCount },
      observedState: { stepOutputCount: totalCount },
      operationRef: null,
      explanation: `Payment search count (${totalCount}) does not match independent PostgreSQL count (${liveCount}).`,
    };
  }

  return {
    status: "PASSED",
    expectedState: { liveMatchingCount: liveCount },
    observedState: { verifiedCount: liveCount },
    operationRef: null,
    explanation: `Independently verified ${liveCount} matching payment record(s).`,
  };
}

export async function verifyPaymentFailureAnalysisReadback(params: {
  prisma: PrismaClient;
  resolvedInput: Record<string, unknown>;
  stepOutput: Record<string, unknown>;
}): Promise<StepVerificationOutcome> {
  const { prisma, resolvedInput, stepOutput } = params;
  const applied = stepOutput.appliedFilters as
    | {
        from?: string | null;
        to?: string | null;
        thresholdAmountInr?: string;
        amountOperator?: string;
      }
    | undefined;
  const from = (resolvedInput.from as string | undefined) ?? applied?.from ?? undefined;
  const to = (resolvedInput.to as string | undefined) ?? applied?.to ?? undefined;
  const amountOperator =
    (resolvedInput.amountOperator as string | undefined) ?? applied?.amountOperator ?? "GT";
  const amountInr =
    (resolvedInput.thresholdAmountInr as number | undefined) ??
    (resolvedInput.amountInr as number | undefined) ??
    (resolvedInput.minAmount as number | undefined) ??
    (applied?.thresholdAmountInr ? Number(applied.thresholdAmountInr) : undefined);

  const where: Record<string, unknown> = { status: "FAILED" as PaymentStatus };
  const transactedAtFilter = buildPrismaTimestampFilter(resolveDateWindow({ from, to }));
  if (transactedAtFilter) {
    where.transactedAt = transactedAtFilter;
  }
  if (amountInr !== undefined) {
    const thresholdStr = paiseToInrString(decimalToPaise(amountInr));
    if (amountOperator === "GT") where.amountInr = { gt: thresholdStr };
    else if (amountOperator === "GTE") where.amountInr = { gte: thresholdStr };
  }

  const rows = await prisma.payment.findMany({
    where,
    select: { amountInr: true, failureCode: true },
  });

  let totalPaise = 0;
  const groups = new Map<string, number>();
  for (const r of rows) {
    totalPaise += decimalToPaise(r.amountInr);
    const code = r.failureCode ?? "UNKNOWN";
    groups.set(code, (groups.get(code) ?? 0) + 1);
  }
  const expectedTotalInr = paiseToInrString(totalPaise);

  const summary = stepOutput.summary as
    { totalFailedPayments?: number; totalFailedAmountInr?: string } | undefined;
  const observedCount =
    typeof summary?.totalFailedPayments === "number"
      ? summary.totalFailedPayments
      : typeof stepOutput.totalFailedCount === "number"
        ? stepOutput.totalFailedCount
        : typeof stepOutput.failedCount === "number"
          ? stepOutput.failedCount
          : null;
  const observedTotal =
    typeof summary?.totalFailedAmountInr === "string"
      ? summary.totalFailedAmountInr
      : typeof stepOutput.totalFailedAmountInr === "string"
        ? stepOutput.totalFailedAmountInr
        : typeof stepOutput.totalAmountInr === "string"
          ? stepOutput.totalAmountInr
          : null;

  if (
    (observedCount !== null && observedCount !== rows.length) ||
    (observedTotal !== null && observedTotal !== expectedTotalInr)
  ) {
    return {
      status: "MISMATCH",
      expectedState: {
        failedCount: rows.length,
        totalAmountInr: expectedTotalInr,
        failureCategories: groups.size,
      },
      observedState: {
        observedCount,
        observedTotal,
      },
      operationRef: null,
      explanation:
        "Payment failure analysis aggregates do not match independent PostgreSQL readback.",
    };
  }

  return {
    status: "PASSED",
    expectedState: {
      failedCount: rows.length,
      totalAmountInr: expectedTotalInr,
      failureCategories: groups.size,
    },
    observedState: {
      failedCount: rows.length,
      totalAmountInr: expectedTotalInr,
      failureCategories: groups.size,
    },
    operationRef: null,
    explanation: `Independently verified ${rows.length} failed payments totalling ₹${expectedTotalInr} across ${groups.size} categories.`,
  };
}

export async function verifySalesSummaryOrCompareReadback(params: {
  prisma: PrismaClient;
  actionId: "sales.get_summary" | "sales.compare";
  resolvedInput: Record<string, unknown>;
  stepOutput: Record<string, unknown>;
}): Promise<StepVerificationOutcome> {
  const { prisma, actionId, resolvedInput, stepOutput } = params;

  const computePeriodRevenue = async (from?: string, to?: string) => {
    const orders = await prisma.order.findMany({
      where: {
        status: { in: QUALIFYING_ORDER_STATUSES },
        payments: { some: { status: "SUCCEEDED" } },
        ...(from || to
          ? {
              placedAt: {
                ...(from ? { gte: new Date(from) } : {}),
                ...(to ? { lt: new Date(to) } : {}),
              },
            }
          : {}),
      },
      select: { totalInr: true },
    });
    const paise = orders.reduce((acc, o) => acc + decimalToPaise(o.totalInr), 0);
    return { orderCount: orders.length, paise, inr: paiseToInrString(paise) };
  };

  if (actionId === "sales.get_summary") {
    const res = await computePeriodRevenue(
      resolvedInput.from as string | undefined,
      resolvedInput.to as string | undefined,
    );
    const observedRev = stepOutput.netRevenueInr as string | undefined;
    const observedCount = stepOutput.qualifyingOrderCount as number | undefined;

    if (
      (observedRev !== undefined && observedRev !== res.inr) ||
      (observedCount !== undefined && observedCount !== res.orderCount)
    ) {
      return {
        status: "MISMATCH",
        expectedState: { orderCount: res.orderCount, netRevenueInr: res.inr },
        observedState: { observedCount, observedRev },
        operationRef: null,
        explanation: "Sales summary aggregates do not match independent PostgreSQL readback.",
      };
    }

    return {
      status: "PASSED",
      expectedState: { orderCount: res.orderCount, netRevenueInr: res.inr },
      observedState: { orderCount: res.orderCount, netRevenueInr: res.inr },
      operationRef: null,
      explanation: `Independently verified ${res.orderCount} qualifying orders with ₹${res.inr} net revenue.`,
    };
  }

  const pAObj = resolvedInput.periodA as { from?: string; to?: string } | undefined;
  const pBObj = resolvedInput.periodB as { from?: string; to?: string } | undefined;
  const pAFrom = pAObj?.from ?? (resolvedInput.periodAFrom as string | undefined);
  const pATo = pAObj?.to ?? (resolvedInput.periodATo as string | undefined);
  const pBFrom = pBObj?.from ?? (resolvedInput.periodBFrom as string | undefined);
  const pBTo = pBObj?.to ?? (resolvedInput.periodBTo as string | undefined);

  const [revA, revB] = await Promise.all([
    computePeriodRevenue(pAFrom, pATo),
    computePeriodRevenue(pBFrom, pBTo),
  ]);
  const expectedDelta = signedPaiseToDeltaString(revB.paise - revA.paise);

  const periodAOut = (stepOutput.periodA ?? stepOutput.currentPeriod) as
    { netRevenueInr?: string } | undefined;
  const periodBOut = (stepOutput.periodB ?? stepOutput.previousPeriod) as
    { netRevenueInr?: string } | undefined;
  const deltaOut = stepOutput.delta as
    { netRevenueDiffInr?: string; revenueDeltaInr?: string } | undefined;
  const observedDelta =
    deltaOut?.netRevenueDiffInr ??
    deltaOut?.revenueDeltaInr ??
    (stepOutput.revenueDeltaInr as string | undefined);

  if (
    (periodAOut?.netRevenueInr && periodAOut.netRevenueInr !== revA.inr) ||
    (periodBOut?.netRevenueInr && periodBOut.netRevenueInr !== revB.inr) ||
    (observedDelta && observedDelta !== expectedDelta)
  ) {
    return {
      status: "MISMATCH",
      expectedState: {
        periodARevenueInr: revA.inr,
        periodBRevenueInr: revB.inr,
        revenueDeltaInr: expectedDelta,
      },
      observedState: {
        periodAOut: periodAOut?.netRevenueInr ?? null,
        periodBOut: periodBOut?.netRevenueInr ?? null,
        observedDelta: observedDelta ?? null,
      },
      operationRef: null,
      explanation: "Sales comparison values do not match independent PostgreSQL readback.",
    };
  }

  return {
    status: "PASSED",
    expectedState: {
      periodARevenueInr: revA.inr,
      periodBRevenueInr: revB.inr,
      revenueDeltaInr: expectedDelta,
    },
    observedState: {
      periodARevenueInr: revA.inr,
      periodBRevenueInr: revB.inr,
      revenueDeltaInr: expectedDelta,
    },
    operationRef: null,
    explanation: `Independently verified sales comparison (Period A ₹${revA.inr}, Period B ₹${revB.inr}, delta ${expectedDelta}).`,
  };
}

export async function verifyCatalogAndOrderReadback(params: {
  prisma: PrismaClient;
  actionId:
    | "products.search"
    | "products.compare"
    | "inventory.search"
    | "inventory.calculate_reorder"
    | "suppliers.resolve"
    | "orders.search";
  resolvedInput: Record<string, unknown>;
  stepOutput: Record<string, unknown>;
}): Promise<StepVerificationOutcome> {
  const { prisma, actionId, resolvedInput, stepOutput } = params;

  if (actionId === "products.search") {
    const items = (stepOutput.items as Array<{ id: string }> | undefined) ?? [];
    const ids = items.map((i) => i.id);
    const liveCount =
      ids.length > 0 ? await prisma.product.count({ where: { id: { in: ids } } }) : 0;
    if (liveCount !== ids.length) {
      return {
        status: "MISMATCH",
        expectedState: { returnedCount: ids.length },
        observedState: { existingCount: liveCount },
        operationRef: null,
        explanation: "Some returned product IDs do not exist in PostgreSQL.",
      };
    }
    return {
      status: "PASSED",
      expectedState: { returnedCount: ids.length },
      observedState: { existingCount: liveCount },
      operationRef: null,
      explanation: `Independently verified ${liveCount} product search record(s).`,
    };
  }

  if (actionId === "products.compare") {
    const requestedIds = (resolvedInput.productIds as string[] | undefined) ?? [];
    const liveProducts = await prisma.product.findMany({
      where: { id: { in: requestedIds } },
      select: { id: true },
    });
    if (liveProducts.length !== requestedIds.length) {
      return {
        status: "MISMATCH",
        expectedState: { requestedCount: requestedIds.length },
        observedState: { foundCount: liveProducts.length },
        operationRef: null,
        explanation: "Product comparison target cardinality mismatch.",
      };
    }
    return {
      status: "PASSED",
      expectedState: { requestedCount: requestedIds.length },
      observedState: { foundCount: liveProducts.length },
      operationRef: null,
      explanation: `Independently verified ${liveProducts.length} compared product(s).`,
    };
  }

  if (actionId === "inventory.search") {
    const items =
      (stepOutput.items as Array<{ productId?: string; id?: string }> | undefined) ?? [];
    const productIds = items.map((i) => i.productId ?? i.id).filter((v): v is string => Boolean(v));
    const liveCount =
      productIds.length > 0
        ? await prisma.inventory.count({ where: { productId: { in: productIds } } })
        : 0;
    if (liveCount !== productIds.length) {
      return {
        status: "MISMATCH",
        expectedState: { returnedCount: productIds.length },
        observedState: { existingCount: liveCount },
        operationRef: null,
        explanation: "Inventory search items do not match live PostgreSQL inventory rows.",
      };
    }
    return {
      status: "PASSED",
      expectedState: { returnedCount: productIds.length },
      observedState: { existingCount: liveCount },
      operationRef: null,
      explanation: `Independently verified ${liveCount} inventory record(s).`,
    };
  }

  if (actionId === "inventory.calculate_reorder") {
    const threshold = (resolvedInput.threshold as number | undefined) ?? 10;
    const targetStock = (resolvedInput.targetStock as number | undefined) ?? 50;
    const invRows = await prisma.inventory.findMany({
      where: { product: { isActive: true } },
      select: { productId: true, quantityOnHand: true, reservedQuantity: true },
    });
    const eligible = invRows.filter((r) => r.quantityOnHand - r.reservedQuantity < threshold);
    const expectedUnits = eligible.reduce(
      (acc, r) => acc + Math.max(0, targetStock - (r.quantityOnHand - r.reservedQuantity)),
      0,
    );
    const observedUnits = stepOutput.totalUnitsToOrder as number | undefined;
    if (observedUnits !== undefined && observedUnits !== expectedUnits) {
      return {
        status: "MISMATCH",
        expectedState: { eligibleCount: eligible.length, expectedUnits },
        observedState: { observedUnits },
        operationRef: null,
        explanation: `Reorder calculation units (${observedUnits}) do not match independent calculation (${expectedUnits}).`,
      };
    }
    return {
      status: "PASSED",
      expectedState: { eligibleCount: eligible.length, expectedUnits },
      observedState: {
        eligibleCount: eligible.length,
        observedUnits: observedUnits ?? expectedUnits,
      },
      operationRef: null,
      explanation: `Independently verified ${eligible.length} low-stock products requiring ${expectedUnits} replenishment units.`,
    };
  }

  if (actionId === "suppliers.resolve") {
    const supplierIds = (resolvedInput.supplierIds as string[] | undefined) ?? [];
    const liveCount =
      supplierIds.length > 0
        ? await prisma.supplier.count({ where: { id: { in: supplierIds } } })
        : 0;
    if (liveCount !== supplierIds.length) {
      return {
        status: "MISMATCH",
        expectedState: { requestedSuppliers: supplierIds.length },
        observedState: { foundSuppliers: liveCount },
        operationRef: null,
        explanation: "Resolved supplier IDs do not match PostgreSQL suppliers.",
      };
    }
    return {
      status: "PASSED",
      expectedState: { requestedSuppliers: supplierIds.length },
      observedState: { foundSuppliers: liveCount },
      operationRef: null,
      explanation: `Independently verified ${liveCount} supplier(s).`,
    };
  }

  // orders.search
  const items = (stepOutput.items as Array<{ id: string }> | undefined) ?? [];
  const ids = items.map((i) => i.id);
  const liveCount = ids.length > 0 ? await prisma.order.count({ where: { id: { in: ids } } }) : 0;
  if (liveCount !== ids.length) {
    return {
      status: "MISMATCH",
      expectedState: { returnedOrders: ids.length },
      observedState: { existingOrders: liveCount },
      operationRef: null,
      explanation: "Order search records do not match PostgreSQL orders.",
    };
  }
  return {
    status: "PASSED",
    expectedState: { returnedOrders: ids.length },
    observedState: { existingOrders: liveCount },
    operationRef: null,
    explanation: `Independently verified ${liveCount} order record(s).`,
  };
}
