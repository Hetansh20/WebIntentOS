import {
  BUSINESS_ERROR_CODES,
  type CategoryDto,
  type ListCategoriesQuery,
  type PaginationMeta,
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

const SORT_FIELD_MAP: Record<
  ListCategoriesQuery["sortBy"],
  Prisma.CategoryOrderByWithRelationInput
> = {
  name: { name: "asc" },
  slug: { slug: "asc" },
  createdAt: { createdAt: "asc" },
};

export class CategoriesService {
  private readonly prisma: PrismaClient;
  private readonly permissionEngine: PermissionEngine;

  constructor(prisma: PrismaClient, permissionEngine: PermissionEngine) {
    this.prisma = prisma;
    this.permissionEngine = permissionEngine;
  }

  async listCategories(
    ctx: BusinessAuthorizationContext,
    query: ListCategoriesQuery,
  ): Promise<{ items: CategoryDto[]; pagination: PaginationMeta }> {
    assertServicePermissions(this.permissionEngine, ctx, ["products:read"]);

    const where: Prisma.CategoryWhereInput = {};
    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }
    if (query.isPremium !== undefined) {
      where.isPremium = query.isPremium;
    }
    if (query.q) {
      where.OR = [
        { name: { contains: query.q, mode: "insensitive" } },
        { slug: { contains: query.q, mode: "insensitive" } },
      ];
    }

    const { skip, take } = computePaginationOffset(query.page, query.limit);
    const primarySortKey = query.sortBy;
    const orderBy: Prisma.CategoryOrderByWithRelationInput[] = [
      { [primarySortKey]: query.sortOrder } as Prisma.CategoryOrderByWithRelationInput,
      { id: "asc" },
    ];
    void SORT_FIELD_MAP[primarySortKey];

    const [totalItems, rows] = await Promise.all([
      this.prisma.category.count({ where }),
      this.prisma.category.findMany({
        where,
        orderBy,
        skip,
        take,
        include: {
          _count: {
            select: { products: true },
          },
        },
      }),
    ]);

    const items: CategoryDto[] = rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      isPremium: row.isPremium,
      isActive: row.isActive,
      productCount: row._count.products,
    }));

    return {
      items,
      pagination: buildPaginationMeta(query.page, query.limit, totalItems),
    };
  }

  async getCategoryById(ctx: BusinessAuthorizationContext, rawId: string): Promise<CategoryDto> {
    assertServicePermissions(this.permissionEngine, ctx, ["products:read"]);
    const id = assertValidUuid(rawId, "categoryId");

    const row = await this.prisma.category.findUnique({
      where: { id },
      include: {
        _count: {
          select: { products: true },
        },
      },
    });

    if (!row) {
      throw new AppError(404, BUSINESS_ERROR_CODES.NOT_FOUND, "Category not found.");
    }

    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      isPremium: row.isPremium,
      isActive: row.isActive,
      productCount: row._count.products,
    };
  }
}
