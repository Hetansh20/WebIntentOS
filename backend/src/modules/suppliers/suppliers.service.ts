import {
  BUSINESS_ERROR_CODES,
  type ListSuppliersQuery,
  type PaginationMeta,
  type SupplierSummaryDto,
} from "@intentflow/shared";
import {
  assertServicePermissions,
  assertValidUuid,
  type BusinessAuthorizationContext,
} from "../../business/authorization-context.js";
import { buildPaginationMeta, computePaginationOffset } from "../../business/pagination.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

export interface ResolvedProductSupplierGroup {
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  leadTimeDays: number;
  productIds: string[];
}

export class SuppliersService {
  private readonly prisma: PrismaClient;
  private readonly permissionEngine: PermissionEngine;

  constructor(prisma: PrismaClient, permissionEngine: PermissionEngine) {
    this.permissionEngine = permissionEngine;
    this.prisma = prisma;
  }

  async listSuppliers(
    ctx: BusinessAuthorizationContext,
    query: ListSuppliersQuery,
  ): Promise<{ items: SupplierSummaryDto[]; pagination: PaginationMeta }> {
    assertServicePermissions(this.permissionEngine, ctx, ["suppliers:read"]);

    const where: Prisma.SupplierWhereInput = {};
    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }
    if (query.q) {
      where.OR = [
        { name: { contains: query.q, mode: "insensitive" } },
        { code: { contains: query.q, mode: "insensitive" } },
        { contactName: { contains: query.q, mode: "insensitive" } },
      ];
    }

    const { skip, take } = computePaginationOffset(query.page, query.limit);
    const orderBy: Prisma.SupplierOrderByWithRelationInput[] = [
      { [query.sortBy]: query.sortOrder } as Prisma.SupplierOrderByWithRelationInput,
      { id: "asc" },
    ];

    const [totalItems, rows] = await Promise.all([
      this.prisma.supplier.count({ where }),
      this.prisma.supplier.findMany({
        where,
        orderBy,
        skip,
        take,
        include: {
          _count: {
            select: { products: { where: { isActive: true } } },
          },
        },
      }),
    ]);

    const items: SupplierSummaryDto[] = rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      contactName: row.contactName,
      contactEmail: row.contactEmail,
      contactPhone: row.contactPhone,
      leadTimeDays: row.leadTimeDays,
      isActive: row.isActive,
      activeProductCount: row._count.products,
    }));

    return {
      items,
      pagination: buildPaginationMeta(query.page, query.limit, totalItems),
    };
  }

  async getSupplierById(
    ctx: BusinessAuthorizationContext,
    rawId: string,
  ): Promise<SupplierSummaryDto> {
    assertServicePermissions(this.permissionEngine, ctx, ["suppliers:read"]);
    const id = assertValidUuid(rawId, "supplierId");

    const row = await this.prisma.supplier.findUnique({
      where: { id },
      include: {
        _count: {
          select: { products: { where: { isActive: true } } },
        },
      },
    });

    if (!row) {
      throw new AppError(404, BUSINESS_ERROR_CODES.NOT_FOUND, "Supplier not found.");
    }

    return {
      id: row.id,
      code: row.code,
      name: row.name,
      contactName: row.contactName,
      contactEmail: row.contactEmail,
      contactPhone: row.contactPhone,
      leadTimeDays: row.leadTimeDays,
      isActive: row.isActive,
      activeProductCount: row._count.products,
    };
  }

  /**
   * Reusable supplier-resolution helper for replenishment and purchase-order workflows.
   */
  async resolveSuppliersForProducts(
    ctx: BusinessAuthorizationContext,
    productIds: readonly string[],
  ): Promise<{
    groups: ResolvedProductSupplierGroup[];
    excluded: Array<{ productId: string; reason: string }>;
  }> {
    assertServicePermissions(this.permissionEngine, ctx, ["suppliers:read", "products:read"]);
    if (productIds.length === 0) {
      return { groups: [], excluded: [] };
    }

    const validatedIds = productIds.map((id) => assertValidUuid(id, "productId"));
    const products = await this.prisma.product.findMany({
      where: { id: { in: validatedIds } },
      include: { defaultSupplier: true },
    });

    const foundMap = new Map(products.map((p) => [p.id, p]));
    const groupMap = new Map<string, ResolvedProductSupplierGroup>();
    const excluded: Array<{ productId: string; reason: string }> = [];

    for (const id of validatedIds) {
      const product = foundMap.get(id);
      if (!product) {
        excluded.push({ productId: id, reason: "Product does not exist" });
        continue;
      }
      if (!product.defaultSupplier.isActive) {
        excluded.push({ productId: id, reason: "Default supplier is inactive" });
        continue;
      }

      const sup = product.defaultSupplier;
      const existing = groupMap.get(sup.id);
      if (existing) {
        existing.productIds.push(product.id);
      } else {
        groupMap.set(sup.id, {
          supplierId: sup.id,
          supplierCode: sup.code,
          supplierName: sup.name,
          leadTimeDays: sup.leadTimeDays,
          productIds: [product.id],
        });
      }
    }

    return {
      groups: [...groupMap.values()].sort((a, b) => a.supplierCode.localeCompare(b.supplierCode)),
      excluded,
    };
  }
}
