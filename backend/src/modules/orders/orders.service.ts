import {
  BUSINESS_ERROR_CODES,
  type ListOrdersQuery,
  type OrderDetailDto,
  type OrderSummaryDto,
  type PaginationMeta,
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

const orderSummaryInclude = {
  customer: {
    select: {
      id: true,
      code: true,
      fullName: true,
      city: true,
      segment: true,
    },
  },
  _count: {
    select: { items: true },
  },
} as const;

const orderDetailInclude = {
  customer: {
    select: {
      id: true,
      code: true,
      fullName: true,
      city: true,
      segment: true,
    },
  },
  items: {
    include: {
      product: {
        select: {
          sku: true,
          name: true,
        },
      },
    },
    orderBy: { id: "asc" as const },
  },
} satisfies Prisma.OrderInclude;

export class OrdersService {
  private readonly prisma: PrismaClient;
  private readonly permissionEngine: PermissionEngine;

  constructor(prisma: PrismaClient, permissionEngine: PermissionEngine) {
    this.prisma = prisma;
    this.permissionEngine = permissionEngine;
  }

  async listOrders(
    ctx: BusinessAuthorizationContext,
    query: ListOrdersQuery,
  ): Promise<{ items: OrderSummaryDto[]; pagination: PaginationMeta }> {
    assertServicePermissions(this.permissionEngine, ctx, ["orders:read"]);

    if (
      query.minTotal !== undefined &&
      query.maxTotal !== undefined &&
      query.minTotal > query.maxTotal
    ) {
      throw new AppError(
        400,
        BUSINESS_ERROR_CODES.VALIDATION_ERROR,
        "minTotal cannot exceed maxTotal.",
      );
    }

    const window = resolveDateWindow({ from: query.from, to: query.to });
    const placedAtFilter = buildPrismaTimestampFilter(window);

    const where: Prisma.OrderWhereInput = {};
    if (query.status) {
      where.status = query.status;
    }
    if (query.customerId) {
      where.customerId = query.customerId;
    }
    if (placedAtFilter) {
      where.placedAt = placedAtFilter;
    }
    if (query.minTotal !== undefined || query.maxTotal !== undefined) {
      where.totalInr = {
        ...(query.minTotal !== undefined ? { gte: query.minTotal.toFixed(2) } : {}),
        ...(query.maxTotal !== undefined ? { lte: query.maxTotal.toFixed(2) } : {}),
      };
    }
    if (query.q) {
      where.OR = [
        { orderNumber: { contains: query.q, mode: "insensitive" } },
        { customer: { fullName: { contains: query.q, mode: "insensitive" } } },
        { customer: { code: { contains: query.q, mode: "insensitive" } } },
      ];
    }

    const { skip, take } = computePaginationOffset(query.page, query.limit);
    const orderBy: Prisma.OrderOrderByWithRelationInput[] = [
      { [query.sortBy]: query.sortOrder } as Prisma.OrderOrderByWithRelationInput,
      { id: "asc" },
    ];

    const [totalItems, rows] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy,
        skip,
        take,
        include: orderSummaryInclude,
      }),
    ]);

    const items: OrderSummaryDto[] = rows.map((row) => ({
      id: row.id,
      orderNumber: row.orderNumber,
      status: row.status,
      subtotalInr: paiseToInrString(decimalToPaise(row.subtotalInr)),
      discountInr: paiseToInrString(decimalToPaise(row.discountInr)),
      taxInr: paiseToInrString(decimalToPaise(row.taxInr)),
      totalInr: paiseToInrString(decimalToPaise(row.totalInr)),
      currency: "INR",
      placedAt: row.placedAt.toISOString(),
      customer: row.customer,
      itemCount: row._count.items,
    }));

    return {
      items,
      pagination: buildPaginationMeta(query.page, query.limit, totalItems),
    };
  }

  async getOrderById(ctx: BusinessAuthorizationContext, rawId: string): Promise<OrderDetailDto> {
    assertServicePermissions(this.permissionEngine, ctx, ["orders:read"]);
    const id = assertValidUuid(rawId, "orderId");

    // Deliberately omits Payment records and customer contact email for data minimization
    const row = await this.prisma.order.findUnique({
      where: { id },
      include: orderDetailInclude,
    });

    if (!row) {
      throw new AppError(404, BUSINESS_ERROR_CODES.NOT_FOUND, "Order not found.");
    }

    return {
      id: row.id,
      orderNumber: row.orderNumber,
      status: row.status,
      subtotalInr: paiseToInrString(decimalToPaise(row.subtotalInr)),
      discountInr: paiseToInrString(decimalToPaise(row.discountInr)),
      taxInr: paiseToInrString(decimalToPaise(row.taxInr)),
      totalInr: paiseToInrString(decimalToPaise(row.totalInr)),
      currency: "INR",
      placedAt: row.placedAt.toISOString(),
      customer: row.customer,
      itemCount: row.items.length,
      items: row.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        sku: item.product.sku,
        productName: item.product.name,
        quantity: item.quantity,
        unitPriceInr: paiseToInrString(decimalToPaise(item.unitPriceInr)),
        discountInr: paiseToInrString(decimalToPaise(item.discountInr)),
        lineTotalInr: paiseToInrString(decimalToPaise(item.lineTotalInr)),
      })),
    };
  }
}
