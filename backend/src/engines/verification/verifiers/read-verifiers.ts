import { buildPrismaTimestampFilter, resolveDateWindow } from "../../../business/date-range.js";
import {
  decimalToPaise,
  paiseToInrString,
  signedPaiseToDeltaString,
} from "../../../business/money.js";
import type {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PrismaClient,
} from "../../../generated/prisma/client.js";
import type { StepVerificationOutcome } from "./mutation-verifiers.js";

const QUALIFYING_ORDER_STATUSES: OrderStatus[] = ["CONFIRMED", "FULFILLED"];

export async function verifyPaymentSearchReadback(params: {
  prisma: PrismaClient;
  resolvedInput: Record<string, unknown>;
  stepOutput: Record<string, unknown>;
}): Promise<StepVerificationOutcome> {
  const { prisma, resolvedInput, stepOutput } = params;
  const status = resolvedInput.status as PaymentStatus | undefined;
  const method = resolvedInput.method as PaymentMethod | undefined;
  const failureCode = resolvedInput.failureCode as string | undefined;
  const from = resolvedInput.from as string | undefined;
  const to = resolvedInput.to as string | undefined;
  const amountOperator = resolvedInput.amountOperator as string | undefined;
  const amountValue =
    (resolvedInput.amountValue as number | undefined) ??
    (resolvedInput.amountInr as number | undefined);
  const minAmount = resolvedInput.minAmount as number | undefined;

  const where: Record<string, unknown> = {};
  if (status) where.status = status;
  if (method) where.method = method;
  if (failureCode) where.failureCode = failureCode;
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

  const liveRows = await prisma.payment.findMany({
    where,
    select: { id: true, amountInr: true, status: true },
  });
  const liveById = new Map(
    liveRows.map((r) => [
      r.id,
      { amountInr: paiseToInrString(decimalToPaise(r.amountInr)), status: r.status },
    ]),
  );

  const matchingCount = stepOutput.matchingCount as number | undefined;
  const items = stepOutput.items as
    Array<{ id: string; amountInr?: string; status?: string }> | undefined;

  if (typeof matchingCount !== "number" || !Array.isArray(items)) {
    return {
      status: "MISMATCH",
      expectedState: { hasMatchingCount: true, hasItems: true },
      observedState: {
        hasMatchingCount: typeof matchingCount === "number",
        hasItems: Array.isArray(items),
      },
      operationRef: null,
      explanation: "Payment search output is missing mandatory matchingCount or items array.",
    };
  }

  if (matchingCount !== liveRows.length) {
    return {
      status: "MISMATCH",
      expectedState: { liveMatchingCount: liveRows.length },
      observedState: { matchingCount },
      operationRef: null,
      explanation: `Payment search count (${matchingCount}) does not match independent PostgreSQL count (${liveRows.length}).`,
    };
  }

  for (const item of items) {
    const live = liveById.get(item.id);
    if (!live) {
      return {
        status: "MISMATCH",
        expectedState: { validMemberId: true, paymentId: item.id },
        observedState: { validMemberId: false },
        operationRef: null,
        explanation: `Returned payment '${item.id}' does not match requested filters in PostgreSQL.`,
      };
    }
    if (item.amountInr !== undefined && item.amountInr !== live.amountInr) {
      return {
        status: "MISMATCH",
        expectedState: { paymentId: item.id, amountInr: live.amountInr },
        observedState: { paymentId: item.id, amountInr: item.amountInr },
        operationRef: null,
        explanation: `Returned payment '${item.id}' amountInr (${item.amountInr}) differs from PostgreSQL (${live.amountInr}).`,
      };
    }
  }

  return {
    status: "PASSED",
    expectedState: { liveMatchingCount: liveRows.length },
    observedState: { verifiedCount: liveRows.length, verifiedItems: items.length },
    operationRef: null,
    explanation: `Independently verified ${liveRows.length} matching payment record(s) and ${items.length} returned item(s).`,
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
  const groups = new Map<string, { count: number; paise: number }>();
  for (const r of rows) {
    const p = decimalToPaise(r.amountInr);
    totalPaise += p;
    const code = r.failureCode ?? "UNKNOWN";
    const cur = groups.get(code) ?? { count: 0, paise: 0 };
    cur.count += 1;
    cur.paise += p;
    groups.set(code, cur);
  }
  const expectedTotalInr = paiseToInrString(totalPaise);

  const summary = stepOutput.summary as
    | { totalFailedPayments?: number; totalFailedAmountInr?: string; distinctFailureCodes?: number }
    | undefined;
  if (
    !summary ||
    typeof summary.totalFailedPayments !== "number" ||
    typeof summary.totalFailedAmountInr !== "string"
  ) {
    return {
      status: "MISMATCH",
      expectedState: { hasSummary: true },
      observedState: { hasSummary: false },
      operationRef: null,
      explanation: "Payment failure analysis output is missing mandatory summary metrics.",
    };
  }

  if (
    summary.totalFailedPayments !== rows.length ||
    summary.totalFailedAmountInr !== expectedTotalInr ||
    (summary.distinctFailureCodes !== undefined && summary.distinctFailureCodes !== groups.size)
  ) {
    return {
      status: "MISMATCH",
      expectedState: {
        failedCount: rows.length,
        totalAmountInr: expectedTotalInr,
        failureCategories: groups.size,
      },
      observedState: {
        observedCount: summary.totalFailedPayments,
        observedTotal: summary.totalFailedAmountInr,
        observedCategories: summary.distinctFailureCodes ?? null,
      },
      operationRef: null,
      explanation:
        "Payment failure analysis aggregates do not match independent PostgreSQL readback.",
    };
  }

  const breakdown = stepOutput.failureBreakdown as
    Array<{ failureCode: string; count: number; totalAmountInr: string }> | undefined;
  if (Array.isArray(breakdown)) {
    for (const b of breakdown) {
      const exp = groups.get(b.failureCode);
      if (!exp || exp.count !== b.count || paiseToInrString(exp.paise) !== b.totalAmountInr) {
        return {
          status: "MISMATCH",
          expectedState: { failureCode: b.failureCode, expectedCount: exp?.count ?? null },
          observedState: {
            failureCode: b.failureCode,
            observedCount: b.count,
            observedTotal: b.totalAmountInr,
          },
          operationRef: null,
          explanation: `Failure breakdown mismatch for code '${b.failureCode}'.`,
        };
      }
    }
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
    const placedAtFilter = buildPrismaTimestampFilter(resolveDateWindow({ from, to }));
    const orders = await prisma.order.findMany({
      where: {
        status: { in: QUALIFYING_ORDER_STATUSES },
        payments: { some: { status: "SUCCEEDED" } },
        ...(placedAtFilter ? { placedAt: placedAtFilter } : {}),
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
    const summaryObj = (stepOutput.summary ?? stepOutput) as {
      netRevenueInr?: string;
      qualifyingOrderCount?: number;
    };
    if (
      typeof summaryObj.netRevenueInr !== "string" ||
      typeof summaryObj.qualifyingOrderCount !== "number"
    ) {
      return {
        status: "MISMATCH",
        expectedState: { hasSummaryMetrics: true },
        observedState: { hasSummaryMetrics: false },
        operationRef: null,
        explanation:
          "Sales summary output is missing mandatory netRevenueInr or qualifyingOrderCount.",
      };
    }

    if (
      summaryObj.netRevenueInr !== res.inr ||
      summaryObj.qualifyingOrderCount !== res.orderCount
    ) {
      return {
        status: "MISMATCH",
        expectedState: { orderCount: res.orderCount, netRevenueInr: res.inr },
        observedState: {
          observedCount: summaryObj.qualifyingOrderCount,
          observedRev: summaryObj.netRevenueInr,
        },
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
    | {
        absoluteRevenueDifferenceInr?: string;
        netRevenueDiffInr?: string;
        revenueDeltaInr?: string;
      }
    | undefined;
  const observedDelta =
    deltaOut?.absoluteRevenueDifferenceInr ??
    deltaOut?.netRevenueDiffInr ??
    deltaOut?.revenueDeltaInr ??
    (stepOutput.revenueDeltaInr as string | undefined);

  if (!periodAOut?.netRevenueInr || !periodBOut?.netRevenueInr || !observedDelta) {
    return {
      status: "MISMATCH",
      expectedState: { hasPeriodA: true, hasPeriodB: true, hasDelta: true },
      observedState: {
        hasPeriodA: Boolean(periodAOut?.netRevenueInr),
        hasPeriodB: Boolean(periodBOut?.netRevenueInr),
        hasDelta: Boolean(observedDelta),
      },
      operationRef: null,
      explanation: "Sales comparison output is missing mandatory period or delta metrics.",
    };
  }

  if (
    periodAOut.netRevenueInr !== revA.inr ||
    periodBOut.netRevenueInr !== revB.inr ||
    observedDelta !== expectedDelta
  ) {
    return {
      status: "MISMATCH",
      expectedState: {
        periodARevenueInr: revA.inr,
        periodBRevenueInr: revB.inr,
        revenueDeltaInr: expectedDelta,
      },
      observedState: {
        periodAOut: periodAOut.netRevenueInr,
        periodBOut: periodBOut.netRevenueInr,
        observedDelta,
      },
      operationRef: null,
      explanation: "Sales comparison values do not match independent PostgreSQL readback.",
    };
  }

  // Verify topProductsInPeriodB ranking if requested
  const topLimit = resolvedInput.includeTopProductsLimit as number | undefined;
  if (topLimit !== undefined && topLimit > 0) {
    const topProducts = stepOutput.topProductsInPeriodB as
      Array<{ sku: string; revenueInr: string }> | undefined;
    if (!Array.isArray(topProducts) || topProducts.length > topLimit) {
      return {
        status: "MISMATCH",
        expectedState: { topProductsLimit: topLimit, nonEmpty: true },
        observedState: { count: Array.isArray(topProducts) ? topProducts.length : null },
        operationRef: null,
        explanation:
          "Sales comparison output is missing or violated requested topProducts ranking.",
      };
    }

    const periodBFilter = buildPrismaTimestampFilter(resolveDateWindow({ from: pBFrom, to: pBTo }));
    const liveOrders = await prisma.order.findMany({
      where: {
        status: { in: QUALIFYING_ORDER_STATUSES },
        payments: { some: { status: "SUCCEEDED" } },
        ...(periodBFilter ? { placedAt: periodBFilter } : {}),
      },
      select: {
        items: {
          select: {
            quantity: true,
            lineTotalInr: true,
            product: {
              select: {
                id: true,
                sku: true,
                name: true,
                category: { select: { slug: true } },
              },
            },
          },
        },
      },
    });
    const liveByProduct = new Map<
      string,
      {
        productId: string;
        sku: string;
        name: string;
        categorySlug: string;
        units: number;
        paise: number;
      }
    >();
    for (const order of liveOrders) {
      for (const item of order.items) {
        const current = liveByProduct.get(item.product.id) ?? {
          productId: item.product.id,
          sku: item.product.sku,
          name: item.product.name,
          categorySlug: item.product.category.slug,
          units: 0,
          paise: 0,
        };
        current.units += item.quantity;
        current.paise += decimalToPaise(item.lineTotalInr);
        liveByProduct.set(item.product.id, current);
      }
    }
    const liveTop = [...liveByProduct.values()]
      .sort((a, b) => b.paise - a.paise || b.units - a.units || a.sku.localeCompare(b.sku))
      .slice(0, topLimit)
      .map((item, index) => ({
        rank: index + 1,
        productId: item.productId,
        sku: item.sku,
        name: item.name,
        categorySlug: item.categorySlug,
        unitsSold: item.units,
        revenueInr: paiseToInrString(item.paise),
      }));

    if (topProducts.length !== liveTop.length) {
      return {
        status: "MISMATCH",
        expectedState: { liveTopCount: liveTop.length },
        observedState: { returnedTopCount: topProducts.length },
        operationRef: null,
        explanation: "Sales comparison top-product cardinality does not match PostgreSQL ranking.",
      };
    }
    for (let i = 0; i < liveTop.length; i++) {
      const expected = liveTop[i]!;
      const observed = topProducts[i] as
        | {
            rank?: number;
            productId?: string;
            sku?: string;
            name?: string;
            categorySlug?: string;
            unitsSold?: number;
            revenueInr?: string;
          }
        | undefined;
      if (
        observed?.rank !== expected.rank ||
        observed.productId !== expected.productId ||
        observed.sku !== expected.sku ||
        observed.name !== expected.name ||
        observed.categorySlug !== expected.categorySlug ||
        observed.unitsSold !== expected.unitsSold ||
        observed.revenueInr !== expected.revenueInr
      ) {
        return {
          status: "MISMATCH",
          expectedState: expected,
          observedState: observed ?? {},
          operationRef: null,
          explanation: "Sales comparison top-product membership or rank differs from PostgreSQL.",
        };
      }
    }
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
    const items = stepOutput.items as Array<{ id: string; priceInr?: string }> | undefined;
    const matchingCount = stepOutput.matchingCount as number | undefined;
    if (!Array.isArray(items) || typeof matchingCount !== "number") {
      return {
        status: "MISMATCH",
        expectedState: { hasItems: true, hasMatchingCount: true },
        observedState: {
          hasItems: Array.isArray(items),
          hasMatchingCount: typeof matchingCount === "number",
        },
        operationRef: null,
        explanation: "Product search output is missing items or matchingCount.",
      };
    }

    const where: Record<string, unknown> = {};
    if (typeof resolvedInput.isActive === "boolean") where.isActive = resolvedInput.isActive;
    if (typeof resolvedInput.isPremium === "boolean") where.isPremium = resolvedInput.isPremium;
    if (typeof resolvedInput.categorySlug === "string") {
      where.category = { slug: resolvedInput.categorySlug };
    }
    if (typeof resolvedInput.minPriceInr === "number") {
      where.priceInr = { gt: paiseToInrString(decimalToPaise(resolvedInput.minPriceInr)) };
    }

    const liveProducts = await prisma.product.findMany({
      where,
      select: { id: true, priceInr: true },
    });
    const liveById = new Map(liveProducts.map((p) => [p.id, p.priceInr.toFixed(2)]));

    if (matchingCount !== liveProducts.length) {
      return {
        status: "MISMATCH",
        expectedState: { matchingCount: liveProducts.length },
        observedState: { matchingCount },
        operationRef: null,
        explanation: `Product search count (${matchingCount}) differs from PostgreSQL (${liveProducts.length}).`,
      };
    }
    for (const item of items) {
      const livePrice = liveById.get(item.id);
      if (!livePrice || (item.priceInr !== undefined && item.priceInr !== livePrice)) {
        return {
          status: "MISMATCH",
          expectedState: { productId: item.id, priceInr: livePrice ?? null },
          observedState: { productId: item.id, priceInr: item.priceInr ?? null },
          operationRef: null,
          explanation: `Product search item '${item.id}' does not match filtered PostgreSQL state.`,
        };
      }
    }
    return {
      status: "PASSED",
      expectedState: { matchingCount: liveProducts.length },
      observedState: { matchingCount, verifiedItems: items.length },
      operationRef: null,
      explanation: `Independently verified ${liveProducts.length} matching product(s).`,
    };
  }

  if (actionId === "products.compare") {
    const requestedIds = (resolvedInput.productIds as string[] | undefined) ?? [];
    const returnedItems = stepOutput.items as Array<{ id: string; priceInr?: string }> | undefined;
    if (!Array.isArray(returnedItems)) {
      return {
        status: "MISMATCH",
        expectedState: { hasItems: true },
        observedState: { hasItems: false },
        operationRef: null,
        explanation: "Product compare output is missing items.",
      };
    }
    const liveProducts = await prisma.product.findMany({
      where: { id: { in: requestedIds } },
      select: { id: true, priceInr: true },
    });
    const liveById = new Map(liveProducts.map((p) => [p.id, p.priceInr.toFixed(2)]));
    if (
      liveProducts.length !== requestedIds.length ||
      returnedItems.length !== requestedIds.length
    ) {
      return {
        status: "MISMATCH",
        expectedState: { requestedCount: requestedIds.length },
        observedState: { foundCount: liveProducts.length, returnedCount: returnedItems.length },
        operationRef: null,
        explanation: "Product comparison target cardinality mismatch.",
      };
    }
    for (const item of returnedItems) {
      const livePrice = liveById.get(item.id);
      if (!livePrice || (item.priceInr !== undefined && item.priceInr !== livePrice)) {
        return {
          status: "MISMATCH",
          expectedState: { productId: item.id, priceInr: livePrice ?? null },
          observedState: { productId: item.id, priceInr: item.priceInr ?? null },
          operationRef: null,
          explanation: `Product compare item '${item.id}' value mismatch.`,
        };
      }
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
    const items = stepOutput.items as
      Array<{ productId?: string; id?: string; availableStock?: number }> | undefined;
    if (!Array.isArray(items)) {
      return {
        status: "MISMATCH",
        expectedState: { hasItems: true },
        observedState: { hasItems: false },
        operationRef: null,
        explanation: "Inventory search output is missing items.",
      };
    }
    const productIds = items.map((i) => i.productId ?? i.id).filter((v): v is string => Boolean(v));
    const liveRows =
      productIds.length > 0
        ? await prisma.inventory.findMany({
            where: { productId: { in: productIds } },
            select: { productId: true, quantityOnHand: true, reservedQuantity: true },
          })
        : [];
    const liveByPid = new Map(
      liveRows.map((r) => [r.productId, r.quantityOnHand - r.reservedQuantity]),
    );
    if (liveRows.length !== productIds.length) {
      return {
        status: "MISMATCH",
        expectedState: { returnedCount: productIds.length },
        observedState: { existingCount: liveRows.length },
        operationRef: null,
        explanation: "Inventory search items do not match live PostgreSQL inventory rows.",
      };
    }
    for (const item of items) {
      const pid = item.productId ?? item.id ?? "";
      const liveAvail = liveByPid.get(pid);
      if (
        liveAvail === undefined ||
        (item.availableStock !== undefined && item.availableStock !== liveAvail)
      ) {
        return {
          status: "MISMATCH",
          expectedState: { productId: pid, availableStock: liveAvail ?? null },
          observedState: { productId: pid, availableStock: item.availableStock ?? null },
          operationRef: null,
          explanation: `Inventory availableStock mismatch for product '${pid}'.`,
        };
      }
    }
    return {
      status: "PASSED",
      expectedState: { returnedCount: productIds.length },
      observedState: { existingCount: liveRows.length },
      operationRef: null,
      explanation: `Independently verified ${liveRows.length} inventory record(s).`,
    };
  }

  if (actionId === "inventory.calculate_reorder") {
    const threshold = (resolvedInput.threshold as number | undefined) ?? 10;
    const targetStock = (resolvedInput.targetStock as number | undefined) ?? 50;
    const invRows = await prisma.inventory.findMany({
      where: { product: { isActive: true } },
      select: { productId: true, quantityOnHand: true, reservedQuantity: true },
    });
    const eligible = invRows.filter(
      (r) => Math.max(0, r.quantityOnHand - r.reservedQuantity) < threshold,
    );
    const expectedUnits = eligible.reduce(
      (acc, r) =>
        acc + Math.max(0, targetStock - Math.max(0, r.quantityOnHand - r.reservedQuantity)),
      0,
    );
    const observedUnits = stepOutput.totalReorderUnits as number | undefined;
    if (typeof observedUnits !== "number") {
      return {
        status: "MISMATCH",
        expectedState: { hasTotalReorderUnits: true },
        observedState: { hasTotalReorderUnits: false },
        operationRef: null,
        explanation: "Inventory reorder output is missing totalReorderUnits.",
      };
    }
    if (observedUnits !== expectedUnits) {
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
      observedState: { eligibleCount: eligible.length, observedUnits },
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
  const items = stepOutput.items as Array<{ id: string; totalInr?: string }> | undefined;
  if (!Array.isArray(items)) {
    return {
      status: "MISMATCH",
      expectedState: { hasItems: true },
      observedState: { hasItems: false },
      operationRef: null,
      explanation: "Order search output is missing items.",
    };
  }
  const ids = items.map((i) => i.id);
  const liveOrders =
    ids.length > 0
      ? await prisma.order.findMany({
          where: { id: { in: ids } },
          select: { id: true, totalInr: true },
        })
      : [];
  const liveById = new Map(liveOrders.map((o) => [o.id, o.totalInr.toFixed(2)]));
  if (liveOrders.length !== ids.length) {
    return {
      status: "MISMATCH",
      expectedState: { returnedOrders: ids.length },
      observedState: { existingOrders: liveOrders.length },
      operationRef: null,
      explanation: "Order search records do not match PostgreSQL orders.",
    };
  }
  for (const item of items) {
    const liveTotal = liveById.get(item.id);
    if (!liveTotal || (item.totalInr !== undefined && item.totalInr !== liveTotal)) {
      return {
        status: "MISMATCH",
        expectedState: { orderId: item.id, totalInr: liveTotal ?? null },
        observedState: { orderId: item.id, totalInr: item.totalInr ?? null },
        operationRef: null,
        explanation: `Order search record '${item.id}' totalInr mismatch.`,
      };
    }
  }
  return {
    status: "PASSED",
    expectedState: { returnedOrders: ids.length },
    observedState: { existingOrders: liveOrders.length },
    operationRef: null,
    explanation: `Independently verified ${liveOrders.length} order record(s).`,
  };
}
