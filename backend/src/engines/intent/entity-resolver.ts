import type { ClarificationOption, PermissionCode } from "@intentflow/shared";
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
  requiredPermissions?: PermissionCode[];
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

    if (!normalized || res.pagination.totalItems > res.items.length)
      return { status: "MULTIPLE_MATCHES" };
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

    const terms = [
      ...(params.skus ?? []).map((value) => ({ value, sku: true })),
      ...(params.names ?? []).map((value) => ({ value, sku: false })),
      ...(params.searchQuery ? [{ value: params.searchQuery, sku: false }] : []),
    ];
    if (!terms.length) return { status: "NOT_FOUND", productIds: [], candidates: [] };
    const matches = new Map<string, ClarificationOption>();
    for (const { value, sku } of terms) {
      const term = value.trim();
      if (!term || term.length > 100)
        return { status: "INVALID_REFERENCE", productIds: [], candidates: [] };
      const res = await this.services.productsService.listProducts(ctx, {
        q: term,
        isActive: params.isActive ?? true,
        page: 1,
        limit: 100,
        sortBy: "name",
        sortOrder: "asc",
      });
      const exact = res.items.filter(
        (item) =>
          item.sku.toLowerCase() === term.toLowerCase() ||
          (!sku && item.name.toLowerCase() === term.toLowerCase()),
      );
      const selected = exact.length || sku ? exact : res.items;
      const options = selected.slice(0, 10).map((item) => ({
        id: item.id,
        label: `${item.name} (${item.sku})`,
        detail: `₹${item.priceInr}`,
      }));
      if (res.pagination.totalItems > res.items.length && !(sku && exact.length === 1))
        return { status: "MULTIPLE_MATCHES", productIds: [], candidates: options };
      if (!options.length) return { status: "NOT_FOUND", productIds: [], candidates: [] };
      if (options.length > 1)
        return { status: "MULTIPLE_MATCHES", productIds: [], candidates: options };
      matches.set(options[0]!.id, options[0]!);
    }
    return {
      status: "UNIQUE_MATCH",
      productIds: [...matches.keys()],
      candidates: [...matches.values()],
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
    if (!term || term.length > 100)
      return { status: "INVALID_REFERENCE", supplierIds: [], candidates: [] };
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
    const exactCode = res.items.find((s) => s.code.toLowerCase() === term.toLowerCase());
    if (exactCode || res.pagination.totalItems === 1) {
      const s = exactCode ?? res.items[0]!;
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
      const report = await this.services.reportsService.resolveExportReference(
        ctx,
        reportId.trim(),
      );
      return {
        status: "EXACT_MATCH",
        reportId: report.id,
        requiredPermissions: report.requiredPermissions,
      };
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 403) return { status: "FORBIDDEN" };
      if (status === 404) return { status: "NOT_FOUND" };
      if (status === 409 || status === 410) return { status: "INVALID_REFERENCE" };
      throw err;
    }
  }
}
