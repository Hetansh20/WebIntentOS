import type {
  SalesCompareRequest,
  SalesSummaryQuery,
  SalesTopProductsQuery,
  SalesTrendsQuery,
} from "@intentflow/shared";
import {
  assertServicePermissions,
  type BusinessAuthorizationContext,
} from "../../business/authorization-context.js";
import {
  buildPrismaTimestampFilter,
  formatIstDayKey,
  formatIstMonthKey,
  resolveDateWindow,
} from "../../business/date-range.js";
import {
  computePercentageChange,
  decimalToPaise,
  paiseToInrString,
  signedPaiseToDeltaString,
} from "../../business/money.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import type { OrderStatus, Prisma, PrismaClient } from "../../generated/prisma/client.js";

const QUALIFYING_ORDER_STATUSES: OrderStatus[] = ["CONFIRMED", "FULFILLED"];

export interface SalesSummaryResult {
  currency: "INR";
  timezone: "Asia/Kolkata";
  revenueRule: "CONFIRMED_OR_FULFILLED_WITH_SUCCEEDED_PAYMENT";
  from: string | null;
  to: string | null;
  qualifyingOrderCount: number;
  unitsSold: number;
  netRevenueInr: string;
  averageOrderValueInr: string;
}

export interface SalesTrendPoint {
  bucket: string;
  qualifyingOrderCount: number;
  unitsSold: number;
  netRevenueInr: string;
}

export interface TopProductSalesEntry {
  rank: number;
  productId: string;
  sku: string;
  name: string;
  categorySlug: string;
  categoryName: string;
  unitsSold: number;
  orderCount: number;
  revenueInr: string;
}

export class SalesService {
  private readonly prisma: PrismaClient;
  private readonly permissionEngine: PermissionEngine;

  constructor(prisma: PrismaClient, permissionEngine: PermissionEngine) {
    this.prisma = prisma;
    this.permissionEngine = permissionEngine;
  }

  private buildQualifyingOrderWhere(params: {
    from?: string;
    to?: string;
    categoryId?: string;
    categorySlug?: string;
  }): { where: Prisma.OrderWhereInput; window: ReturnType<typeof resolveDateWindow> } {
    const window = resolveDateWindow({ from: params.from, to: params.to });
    const placedAtFilter = buildPrismaTimestampFilter(window);

    const where: Prisma.OrderWhereInput = {
      status: { in: QUALIFYING_ORDER_STATUSES },
      payments: { some: { status: "SUCCEEDED" } },
      ...(placedAtFilter ? { placedAt: placedAtFilter } : {}),
    };

    if (params.categoryId || params.categorySlug) {
      where.items = {
        some: {
          product: {
            ...(params.categoryId ? { categoryId: params.categoryId } : {}),
            ...(params.categorySlug ? { category: { slug: params.categorySlug } } : {}),
          },
        },
      };
    }

    return { where, window };
  }

  private async computePeriodSummary(params: {
    from?: string;
    to?: string;
    categoryId?: string;
    categorySlug?: string;
  }): Promise<SalesSummaryResult & { netRevenuePaise: number }> {
    const { where, window } = this.buildQualifyingOrderWhere(params);
    const hasCategoryFilter = Boolean(params.categoryId || params.categorySlug);

    const orders = await this.prisma.order.findMany({
      where,
      select: {
        id: true,
        totalInr: true,
        items: {
          select: {
            quantity: true,
            lineTotalInr: true,
            product: {
              select: {
                categoryId: true,
                category: { select: { slug: true } },
              },
            },
          },
        },
      },
    });

    let revenuePaise = 0;
    let unitsSold = 0;

    for (const order of orders) {
      if (!hasCategoryFilter) {
        revenuePaise += decimalToPaise(order.totalInr);
        for (const item of order.items) {
          unitsSold += item.quantity;
        }
      } else {
        for (const item of order.items) {
          const matchesId = !params.categoryId || item.product.categoryId === params.categoryId;
          const matchesSlug =
            !params.categorySlug || item.product.category.slug === params.categorySlug;
          if (matchesId && matchesSlug) {
            revenuePaise += decimalToPaise(item.lineTotalInr);
            unitsSold += item.quantity;
          }
        }
      }
    }

    const qualifyingOrderCount = orders.length;
    const avgOrderPaise =
      qualifyingOrderCount > 0 ? Math.round(revenuePaise / qualifyingOrderCount) : 0;

    return {
      currency: "INR",
      timezone: "Asia/Kolkata",
      revenueRule: "CONFIRMED_OR_FULFILLED_WITH_SUCCEEDED_PAYMENT",
      from: window.from ? window.from.toISOString() : null,
      to: window.to ? window.to.toISOString() : null,
      qualifyingOrderCount,
      unitsSold,
      netRevenueInr: paiseToInrString(revenuePaise),
      averageOrderValueInr: paiseToInrString(avgOrderPaise),
      netRevenuePaise: revenuePaise,
    };
  }

  async getSalesSummary(
    ctx: BusinessAuthorizationContext,
    query: SalesSummaryQuery,
  ): Promise<SalesSummaryResult> {
    assertServicePermissions(this.permissionEngine, ctx, ["sales:read"]);
    const { netRevenuePaise: _ignored, ...summary } = await this.computePeriodSummary(query);
    return summary;
  }

  async getSalesTrends(
    ctx: BusinessAuthorizationContext,
    query: SalesTrendsQuery,
  ): Promise<{
    granularity: "DAY" | "MONTH";
    timezone: "Asia/Kolkata";
    currency: "INR";
    points: SalesTrendPoint[];
  }> {
    assertServicePermissions(this.permissionEngine, ctx, ["sales:read"]);
    const { where } = this.buildQualifyingOrderWhere({
      from: query.from,
      to: query.to,
      categorySlug: query.categorySlug,
    });
    const hasCategoryFilter = Boolean(query.categorySlug);

    const orders = await this.prisma.order.findMany({
      where,
      select: {
        placedAt: true,
        totalInr: true,
        items: {
          select: {
            quantity: true,
            lineTotalInr: true,
            product: { select: { category: { select: { slug: true } } } },
          },
        },
      },
      orderBy: [{ placedAt: "asc" }],
    });

    const buckets = new Map<
      string,
      { orderCount: number; unitsSold: number; revenuePaise: number }
    >();

    for (const order of orders) {
      const bucket =
        query.granularity === "MONTH"
          ? formatIstMonthKey(order.placedAt)
          : formatIstDayKey(order.placedAt);

      let orderRevPaise = 0;
      let orderUnits = 0;
      if (!hasCategoryFilter) {
        orderRevPaise = decimalToPaise(order.totalInr);
        orderUnits = order.items.reduce((acc, i) => acc + i.quantity, 0);
      } else {
        for (const item of order.items) {
          if (item.product.category.slug === query.categorySlug) {
            orderRevPaise += decimalToPaise(item.lineTotalInr);
            orderUnits += item.quantity;
          }
        }
      }

      const existing = buckets.get(bucket);
      if (existing) {
        existing.orderCount += 1;
        existing.unitsSold += orderUnits;
        existing.revenuePaise += orderRevPaise;
      } else {
        buckets.set(bucket, {
          orderCount: 1,
          unitsSold: orderUnits,
          revenuePaise: orderRevPaise,
        });
      }
    }

    const points: SalesTrendPoint[] = [...buckets.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([bucket, data]) => ({
        bucket,
        qualifyingOrderCount: data.orderCount,
        unitsSold: data.unitsSold,
        netRevenueInr: paiseToInrString(data.revenuePaise),
      }));

    return {
      granularity: query.granularity,
      timezone: "Asia/Kolkata",
      currency: "INR",
      points,
    };
  }

  async getTopProducts(
    ctx: BusinessAuthorizationContext,
    query: SalesTopProductsQuery,
  ): Promise<{
    rankingMetric: "NET_REVENUE_DESC_UNITS_DESC_SKU_ASC";
    currency: "INR";
    items: TopProductSalesEntry[];
  }> {
    assertServicePermissions(this.permissionEngine, ctx, ["sales:read"]);
    const window = resolveDateWindow({ from: query.from, to: query.to });
    const placedAtFilter = buildPrismaTimestampFilter(window);

    const itemWhere: Prisma.OrderItemWhereInput = {
      order: {
        status: { in: QUALIFYING_ORDER_STATUSES },
        payments: { some: { status: "SUCCEEDED" } },
        ...(placedAtFilter ? { placedAt: placedAtFilter } : {}),
      },
      ...(query.categorySlug ? { product: { category: { slug: query.categorySlug } } } : {}),
    };

    const orderItems = await this.prisma.orderItem.findMany({
      where: itemWhere,
      select: {
        orderId: true,
        quantity: true,
        lineTotalInr: true,
        product: {
          select: {
            id: true,
            sku: true,
            name: true,
            category: { select: { slug: true, name: true } },
          },
        },
      },
    });

    const aggMap = new Map<
      string,
      {
        productId: string;
        sku: string;
        name: string;
        categorySlug: string;
        categoryName: string;
        unitsSold: number;
        revenuePaise: number;
        orderIds: Set<string>;
      }
    >();

    for (const row of orderItems) {
      const p = row.product;
      const linePaise = decimalToPaise(row.lineTotalInr);
      const existing = aggMap.get(p.id);
      if (existing) {
        existing.unitsSold += row.quantity;
        existing.revenuePaise += linePaise;
        existing.orderIds.add(row.orderId);
      } else {
        aggMap.set(p.id, {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          categorySlug: p.category.slug,
          categoryName: p.category.name,
          unitsSold: row.quantity,
          revenuePaise: linePaise,
          orderIds: new Set([row.orderId]),
        });
      }
    }

    const sorted = [...aggMap.values()]
      .sort((a, b) => {
        if (b.revenuePaise !== a.revenuePaise) return b.revenuePaise - a.revenuePaise;
        if (b.unitsSold !== a.unitsSold) return b.unitsSold - a.unitsSold;
        return a.sku.localeCompare(b.sku);
      })
      .slice(0, query.limit);

    return {
      rankingMetric: "NET_REVENUE_DESC_UNITS_DESC_SKU_ASC",
      currency: "INR",
      items: sorted.map((entry, idx) => ({
        rank: idx + 1,
        productId: entry.productId,
        sku: entry.sku,
        name: entry.name,
        categorySlug: entry.categorySlug,
        categoryName: entry.categoryName,
        unitsSold: entry.unitsSold,
        orderCount: entry.orderIds.size,
        revenueInr: paiseToInrString(entry.revenuePaise),
      })),
    };
  }

  async compareSalesPeriods(ctx: BusinessAuthorizationContext, input: SalesCompareRequest) {
    assertServicePermissions(this.permissionEngine, ctx, ["sales:read"]);

    const [periodASummary, periodBSummary, periodBTop] = await Promise.all([
      this.computePeriodSummary({
        from: input.periodA.from,
        to: input.periodA.to,
        categorySlug: input.categorySlug,
      }),
      this.computePeriodSummary({
        from: input.periodB.from,
        to: input.periodB.to,
        categorySlug: input.categorySlug,
      }),
      this.getTopProducts(ctx, {
        from: input.periodB.from,
        to: input.periodB.to,
        limit: input.topLimit,
        categorySlug: input.categorySlug,
      }),
    ]);

    const diffPaise = periodBSummary.netRevenuePaise - periodASummary.netRevenuePaise;
    const pctChange = computePercentageChange(
      periodBSummary.netRevenuePaise,
      periodASummary.netRevenuePaise,
    );

    const { netRevenuePaise: _aPaise, ...periodAClean } = periodASummary;
    const { netRevenuePaise: _bPaise, ...periodBClean } = periodBSummary;

    return {
      currency: "INR" as const,
      timezone: "Asia/Kolkata" as const,
      rankingMetric: "NET_REVENUE_DESC_UNITS_DESC_SKU_ASC" as const,
      periodA: {
        label: input.periodA.label ?? `${input.periodA.from} to ${input.periodA.to}`,
        ...periodAClean,
      },
      periodB: {
        label: input.periodB.label ?? `${input.periodB.from} to ${input.periodB.to}`,
        ...periodBClean,
      },
      delta: {
        absoluteRevenueDifferenceInr: signedPaiseToDeltaString(diffPaise),
        percentageChange: pctChange,
        percentageChangeAvailable: pctChange !== null,
        orderCountDifference: periodBClean.qualifyingOrderCount - periodAClean.qualifyingOrderCount,
        unitsSoldDifference: periodBClean.unitsSold - periodAClean.unitsSold,
      },
      topProductsInPeriodB: periodBTop.items,
    };
  }
}
