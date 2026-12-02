import {
  BUSINESS_ERROR_CODES,
  type ListPaymentsQuery,
  type PaginationMeta,
  type PaymentDto,
  type PaymentFailureAnalysisRequest,
} from "@intentflow/shared";
import {
  assertServicePermissions,
  assertValidUuid,
  type BusinessAuthorizationContext,
} from "../../business/authorization-context.js";
import { buildPrismaTimestampFilter, resolveDateWindow } from "../../business/date-range.js";
import { decimalToPaise, paiseToInrString } from "../../business/money.js";
import { buildPaginationMeta, computePaginationOffset } from "../../business/pagination.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

const paymentInclude = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
    },
  },
} as const;

type PaymentWithOrder = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

export interface PaymentFailureBreakdownEntry {
  failureCode: string;
  count: number;
  totalAmountInr: string;
  percentageOfTotalAmount: number;
}

export interface PaymentFailureAnalysisResult {
  summary: {
    totalFailedPayments: number;
    totalFailedAmountInr: string;
    currency: "INR";
    distinctFailureCodes: number;
  };
  appliedFilters: {
    from: string | null;
    to: string | null;
    lastDays: number | null;
    amountOperator: string;
    thresholdAmountInr: string;
    method: string | null;
    failureCode: string | null;
  };
  failureBreakdown: PaymentFailureBreakdownEntry[];
  items: PaymentDto[];
  pagination: PaginationMeta;
}

function buildAmountOperatorFilter(
  operator: "GT" | "GTE" | "LT" | "LTE" | "EQ",
  amountInrStr: string,
): Prisma.DecimalFilter {
  switch (operator) {
    case "GT":
      return { gt: amountInrStr };
    case "GTE":
      return { gte: amountInrStr };
    case "LT":
      return { lt: amountInrStr };
    case "LTE":
      return { lte: amountInrStr };
    case "EQ":
      return { equals: amountInrStr };
  }
}

export class PaymentsService {
  private readonly prisma: PrismaClient;
  private readonly permissionEngine: PermissionEngine;

  constructor(prisma: PrismaClient, permissionEngine: PermissionEngine) {
    this.prisma = prisma;
    this.permissionEngine = permissionEngine;
  }

  private mapDto(row: PaymentWithOrder): PaymentDto {
    return {
      id: row.id,
      paymentRef: row.paymentRef,
      orderId: row.orderId,
      orderNumber: row.order.orderNumber,
      orderStatus: row.order.status,
      amountInr: paiseToInrString(decimalToPaise(row.amountInr)),
      currency: "INR",
      method: row.method,
      status: row.status,
      failureCode: row.failureCode,
      failureReason: row.failureReason,
      transactedAt: row.transactedAt.toISOString(),
    };
  }

  async listPayments(
    ctx: BusinessAuthorizationContext,
    query: ListPaymentsQuery,
  ): Promise<{ items: PaymentDto[]; pagination: PaginationMeta }> {
    assertServicePermissions(this.permissionEngine, ctx, ["payments:read"]);

    if (
      query.minAmount !== undefined &&
      query.maxAmount !== undefined &&
      query.minAmount > query.maxAmount
    ) {
      throw new AppError(
        400,
        BUSINESS_ERROR_CODES.VALIDATION_ERROR,
        "minAmount cannot exceed maxAmount.",
      );
    }

    const window = resolveDateWindow({ from: query.from, to: query.to });
    const transactedAtFilter = buildPrismaTimestampFilter(window);

    const where: Prisma.PaymentWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.method) where.method = query.method;
    if (query.failureCode) where.failureCode = query.failureCode;
    if (query.orderId) where.orderId = query.orderId;
    if (transactedAtFilter) where.transactedAt = transactedAtFilter;

    if (query.amountOperator && query.amountValue !== undefined) {
      const thresholdStr = paiseToInrString(decimalToPaise(query.amountValue));
      where.amountInr = buildAmountOperatorFilter(query.amountOperator, thresholdStr);
    } else if (query.minAmount !== undefined || query.maxAmount !== undefined) {
      where.amountInr = {
        ...(query.minAmount !== undefined ? { gte: query.minAmount.toFixed(2) } : {}),
        ...(query.maxAmount !== undefined ? { lte: query.maxAmount.toFixed(2) } : {}),
      };
    }

    if (query.q) {
      where.OR = [
        { paymentRef: { contains: query.q, mode: "insensitive" } },
        { failureReason: { contains: query.q, mode: "insensitive" } },
        { order: { orderNumber: { contains: query.q, mode: "insensitive" } } },
      ];
    }

    const { skip, take } = computePaginationOffset(query.page, query.limit);
    const orderBy: Prisma.PaymentOrderByWithRelationInput[] = [
      { [query.sortBy]: query.sortOrder } as Prisma.PaymentOrderByWithRelationInput,
      { id: "asc" },
    ];

    const [totalItems, rows] = await Promise.all([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        orderBy,
        skip,
        take,
        include: paymentInclude,
      }),
    ]);

    return {
      items: rows.map((r) => this.mapDto(r)),
      pagination: buildPaginationMeta(query.page, query.limit, totalItems),
    };
  }

  async getPaymentById(ctx: BusinessAuthorizationContext, rawId: string): Promise<PaymentDto> {
    assertServicePermissions(this.permissionEngine, ctx, ["payments:read"]);
    const id = assertValidUuid(rawId, "paymentId");

    const row = await this.prisma.payment.findUnique({
      where: { id },
      include: paymentInclude,
    });

    if (!row) {
      throw new AppError(404, BUSINESS_ERROR_CODES.NOT_FOUND, "Payment record not found.");
    }

    return this.mapDto(row);
  }

  async analyzePaymentFailures(
    ctx: BusinessAuthorizationContext,
    input: PaymentFailureAnalysisRequest,
    options?: { maxExportRows?: number },
  ): Promise<PaymentFailureAnalysisResult> {
    assertServicePermissions(this.permissionEngine, ctx, ["payments:read"]);

    const referenceDate = input.referenceDateIso ? new Date(input.referenceDateIso) : new Date();
    const window = resolveDateWindow({
      from: input.from,
      to: input.to,
      lastDays: input.lastDays,
      referenceDate,
    });
    const transactedAtFilter = buildPrismaTimestampFilter(window);
    const thresholdStr = paiseToInrString(decimalToPaise(input.thresholdAmountInr));

    const where: Prisma.PaymentWhereInput = {
      status: "FAILED",
      amountInr: buildAmountOperatorFilter(input.amountOperator, thresholdStr),
      ...(transactedAtFilter ? { transactedAt: transactedAtFilter } : {}),
      ...(input.method ? { method: input.method } : {}),
      ...(input.failureCode ? { failureCode: input.failureCode } : {}),
    };

    // Query full matching failed payments cleanly (bounded at maxExportRows ?? 5000)
    // so totals and breakdown reflect the complete matching dataset, never just one page.
    const maxFetch = options?.maxExportRows ?? 5_000;
    const allMatching = await this.prisma.payment.findMany({
      where,
      include: paymentInclude,
      orderBy: [{ transactedAt: "desc" }, { id: "asc" }],
      take: maxFetch,
    });

    let totalPaise = 0;
    const byCode = new Map<string, { count: number; totalPaise: number }>();

    for (const row of allMatching) {
      const amountPaise = decimalToPaise(row.amountInr);
      totalPaise += amountPaise;
      const code = row.failureCode ?? "UNKNOWN";
      const existing = byCode.get(code);
      if (existing) {
        existing.count += 1;
        existing.totalPaise += amountPaise;
      } else {
        byCode.set(code, { count: 1, totalPaise: amountPaise });
      }
    }

    const failureBreakdown: PaymentFailureBreakdownEntry[] = [...byCode.entries()]
      .sort((a, b) => {
        if (b[1].totalPaise !== a[1].totalPaise) return b[1].totalPaise - a[1].totalPaise;
        if (b[1].count !== a[1].count) return b[1].count - a[1].count;
        return a[0].localeCompare(b[0]);
      })
      .map(([code, agg]) => ({
        failureCode: code,
        count: agg.count,
        totalAmountInr: paiseToInrString(agg.totalPaise),
        percentageOfTotalAmount:
          totalPaise > 0 ? Math.round((agg.totalPaise / totalPaise) * 10_000) / 100 : 0,
      }));

    const { skip, take } = computePaginationOffset(input.page, input.limit);
    const pagedRows = options?.maxExportRows ? allMatching : allMatching.slice(skip, skip + take);

    return {
      summary: {
        totalFailedPayments: allMatching.length,
        totalFailedAmountInr: paiseToInrString(totalPaise),
        currency: "INR",
        distinctFailureCodes: failureBreakdown.length,
      },
      appliedFilters: {
        from: window.from ? window.from.toISOString() : null,
        to: window.to ? window.to.toISOString() : null,
        lastDays: input.lastDays ?? null,
        amountOperator: input.amountOperator,
        thresholdAmountInr: thresholdStr,
        method: input.method ?? null,
        failureCode: input.failureCode ?? null,
      },
      failureBreakdown,
      items: pagedRows.map((r) => this.mapDto(r)),
      pagination: buildPaginationMeta(
        options?.maxExportRows ? 1 : input.page,
        options?.maxExportRows ? Math.max(1, allMatching.length) : input.limit,
        allMatching.length,
      ),
    };
  }
}
