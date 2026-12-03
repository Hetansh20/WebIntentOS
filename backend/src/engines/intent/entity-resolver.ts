import type { ClarificationOption } from "@intentflow/shared";
import {
  hasServicePermission,
  type BusinessAuthorizationContext,
} from "../../business/authorization-context.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { BusinessServicesBundle } from "../../modules/business.wiring.js";

export type EntityResolutionStatus =
  | "EXACT_MATCH"
  | "UNIQUE_MATCH"
  | "MULTIPLE_MATCHES"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "INVALID_REFERENCE";

export interface CategoryResolutionResult {
  status: EntityResolutionStatus;
  categoryId?: string;
  categorySlug?: string;
  categoryName?: string;
}

export interface ProductResolutionResult {
  status: EntityResolutionStatus;
  productIds: string[];
  candidates: ClarificationOption[];
}

export interface SupplierResolutionResult {
  status: EntityResolutionStatus;
  supplierIds: string[];
  candidates: ClarificationOption[];
}

export interface ReportResolutionResult {
  status: EntityResolutionStatus;
  reportId?: string;
}

export class IntentEntityResolver {
  private readonly services: BusinessServicesBundle;
  private readonly permissionEngine: PermissionEngine;

  constructor(services: BusinessServicesBundle, permissionEngine: PermissionEngine) {
    this.services = services;
    this.permissionEngine = permissionEngine;
  }

  async resolveCategory(
    ctx: BusinessAuthorizationContext,
    nameOrSlug: string,
  ): Promise<CategoryResolutionResult> {
    if (!hasServicePermission(this.permissionEngine, ctx, "products:read")) {
      return { status: "FORBIDDEN" };
    }
    const normalized = nameOrSlug.trim().toLowerCase();
    const res = await this.services.categoriesService.listCategories(ctx, {
      page: 1,
      limit: 50,
      sortBy: "name",
      sortOrder: "asc",
    });

    const exact = res.items.find(
      (c) => c.slug.toLowerCase() === normalized || c.name.toLowerCase() === normalized,
    );
    if (exact) {
      return {
        status: "EXACT_MATCH",
        categoryId: exact.id,
        categorySlug: exact.slug,
        categoryName: exact.name,
      };
    }

    const partial = res.items.filter(
      (c) => c.slug.toLowerCase().includes(normalized) || c.name.toLowerCase().includes(normalized),
    );
    if (partial.length === 1) {
      return {
        status: "UNIQUE_MATCH",
        categoryId: partial[0]!.id,
        categorySlug: partial[0]!.slug,
        categoryName: partial[0]!.name,
      };
    }
    if (partial.length > 1) {
      return { status: "MULTIPLE_MATCHES" };
    }
    return { status: "NOT_FOUND" };
  }

  async resolveProductsByQuery(
    ctx: BusinessAuthorizationContext,
    params: {
      skus?: string[] | null;
      names?: string[] | null;
      searchQuery?: string | null;
      isActive?: boolean | null;
    },
  ): Promise<ProductResolutionResult> {
    if (!hasServicePermission(this.permissionEngine, ctx, "products:read")) {
      return { status: "FORBIDDEN", productIds: [], candidates: [] };
    }

    if (params.skus && params.skus.length > 0) {
      const matchedIds: string[] = [];
      const candidates: ClarificationOption[] = [];
      for (const sku of params.skus.slice(0, 10)) {
        const res = await this.services.productsService.listProducts(ctx, {
          q: sku.trim(),
          page: 1,
          limit: 10,
          sortBy: "name",
          sortOrder: "asc",
        });
        const exact = res.items.find((p) => p.sku.toLowerCase() === sku.trim().toLowerCase());
        if (exact) {
          matchedIds.push(exact.id);
          candidates.push({
            id: exact.id,
            label: `${exact.name} (${exact.sku})`,
            detail: `₹${exact.priceInr}`,
          });
        }
      }
      if (matchedIds.length === params.skus.length) {
        return { status: "EXACT_MATCH", productIds: matchedIds, candidates };
      }
      if (matchedIds.length === 0) {
        return { status: "NOT_FOUND", productIds: [], candidates: [] };
      }
      return { status: "MULTIPLE_MATCHES", productIds: matchedIds, candidates };
    }

    const term = (params.names?.[0] ?? params.searchQuery ?? "").trim();
    if (!term) {
      return { status: "NOT_FOUND", productIds: [], candidates: [] };
    }

    const res = await this.services.productsService.listProducts(ctx, {
      q: term,
      ...(params.isActive !== null && params.isActive !== undefined
        ? { isActive: params.isActive }
        : { isActive: true }),
      page: 1,
      limit: 10,
      sortBy: "name",
      sortOrder: "asc",
    });

    if (res.items.length === 0) {
      return { status: "NOT_FOUND", productIds: [], candidates: [] };
    }

    const exact = res.items.find(
      (p) =>
        p.name.toLowerCase() === term.toLowerCase() || p.sku.toLowerCase() === term.toLowerCase(),
    );
    if (exact && res.items.length === 1) {
      return {
        status: "EXACT_MATCH",
        productIds: [exact.id],
        candidates: [
          { id: exact.id, label: `${exact.name} (${exact.sku})`, detail: `₹${exact.priceInr}` },
        ],
      };
    }

    if (res.items.length === 1) {
      const only = res.items[0]!;
      return {
        status: "UNIQUE_MATCH",
        productIds: [only.id],
        candidates: [
          { id: only.id, label: `${only.name} (${only.sku})`, detail: `₹${only.priceInr}` },
        ],
      };
    }

    return {
      status: "MULTIPLE_MATCHES",
      productIds: [],
      candidates: res.items.slice(0, 10).map((p) => ({
        id: p.id,
        label: `${p.name} (${p.sku})`,
        detail: `${p.category.name} • ₹${p.priceInr}`,
      })),
    };
  }

  async resolveSuppliers(
    ctx: BusinessAuthorizationContext,
    nameOrCode: string,
  ): Promise<SupplierResolutionResult> {
    if (!hasServicePermission(this.permissionEngine, ctx, "suppliers:read")) {
      return { status: "FORBIDDEN", supplierIds: [], candidates: [] };
    }

    const term = nameOrCode.trim();
    const res = await this.services.suppliersService.listSuppliers(ctx, {
      q: term,
      isActive: true,
      page: 1,
      limit: 10,
      sortBy: "name",
      sortOrder: "asc",
    });

    if (res.items.length === 0) {
      return { status: "NOT_FOUND", supplierIds: [], candidates: [] };
    }
    if (res.items.length === 1) {
      const s = res.items[0]!;
      return {
        status: "UNIQUE_MATCH",
        supplierIds: [s.id],
        candidates: [{ id: s.id, label: `${s.name} (${s.code})` }],
      };
    }
    return {
      status: "MULTIPLE_MATCHES",
      supplierIds: [],
      candidates: res.items.slice(0, 10).map((s) => ({
        id: s.id,
        label: `${s.name} (${s.code})`,
      })),
    };
  }

  async resolveReportReference(
    ctx: BusinessAuthorizationContext,
    reportId: string,
  ): Promise<ReportResolutionResult> {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidRe.test(reportId.trim())) {
      return { status: "INVALID_REFERENCE" };
    }
    try {
      const report = await this.services.reportsService.getReportById(ctx, reportId.trim());
      return { status: "EXACT_MATCH", reportId: report.id };
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 403) return { status: "FORBIDDEN" };
      return { status: "NOT_FOUND" };
    }
  }
}
