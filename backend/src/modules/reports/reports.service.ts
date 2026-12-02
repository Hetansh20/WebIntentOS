import {
  BUSINESS_ERROR_CODES,
  type ListReportsQuery,
  type PermissionCode,
  type ReportGenerateRequest,
  type ReportMetadataDto,
  type PaginationMeta,
} from "@intentflow/shared";
import {
  assertOwnerOrAdminAccess,
  assertServicePermissions,
  assertValidUuid,
  hasServicePermission,
  type BusinessAuthorizationContext,
} from "../../business/authorization-context.js";
import {
  computeSha256Hex,
  sanitizeDownloadFileName,
  serializeToCsv,
  type CsvColumnDef,
} from "../../business/csv.js";
import { buildPaginationMeta, computePaginationOffset } from "../../business/pagination.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";
import type { Prisma, PrismaClient, Report } from "../../generated/prisma/client.js";
import { InventoryService } from "../inventory/inventory.service.js";
import { PaymentsService } from "../payments/payments.service.js";
import { SalesService } from "../sales/sales.service.js";

const REPORT_EXPIRY_DAYS = 7;
const MAX_REPORT_ROWS = 5_000;

const SOURCE_DATA_PERMISSIONS: Record<
  ReportGenerateRequest["reportType"],
  readonly PermissionCode[]
> = {
  FAILED_PAYMENTS: ["payments:read"],
  INVENTORY_REPLENISHMENT: ["inventory:read"],
  SALES_SUMMARY: ["sales:read"],
};

export interface ReportDownloadPayload {
  reportId: string;
  fileName: string;
  mimeType: string;
  csvContent: string;
  checksumSha256: string;
  rowCount: number;
}

export class ReportsService {
  private readonly prisma: PrismaClient;
  private readonly permissionEngine: PermissionEngine;
  private readonly paymentsService: PaymentsService;
  private readonly inventoryService: InventoryService;
  private readonly salesService: SalesService;

  constructor(
    prisma: PrismaClient,
    permissionEngine: PermissionEngine,
    deps?: {
      paymentsService?: PaymentsService;
      inventoryService?: InventoryService;
      salesService?: SalesService;
    },
  ) {
    this.prisma = prisma;
    this.permissionEngine = permissionEngine;
    this.paymentsService = deps?.paymentsService ?? new PaymentsService(prisma, permissionEngine);
    this.inventoryService =
      deps?.inventoryService ?? new InventoryService(prisma, permissionEngine);
    this.salesService = deps?.salesService ?? new SalesService(prisma, permissionEngine);
  }

  private mapMetadata(row: Report): ReportMetadataDto {
    return {
      id: row.id,
      ownerUserId: row.ownerUserId,
      title: row.title,
      reportType: row.reportType as ReportMetadataDto["reportType"],
      format: row.format as ReportMetadataDto["format"],
      status: row.status as ReportMetadataDto["status"],
      fileName: row.fileName,
      mimeType: row.mimeType,
      rowCount: row.rowCount,
      checksumSha256: row.checksumSha256,
      filters: (row.filtersJson ?? {}) as Record<string, unknown>,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private buildCsvForFailedPayments(
    rows: Awaited<ReturnType<PaymentsService["analyzePaymentFailures"]>>["items"],
  ): string {
    const columns: CsvColumnDef<(typeof rows)[number]>[] = [
      { header: "Payment Reference", kind: "string", value: (r) => r.paymentRef },
      { header: "Order Number", kind: "string", value: (r) => r.orderNumber },
      { header: "Order Status", kind: "string", value: (r) => r.orderStatus },
      { header: "Amount INR", kind: "decimal", value: (r) => r.amountInr },
      { header: "Currency", kind: "string", value: (r) => r.currency },
      { header: "Method", kind: "string", value: (r) => r.method },
      { header: "Status", kind: "string", value: (r) => r.status },
      { header: "Failure Code", kind: "string", value: (r) => r.failureCode ?? "" },
      { header: "Failure Reason", kind: "string", value: (r) => r.failureReason ?? "" },
      { header: "Transacted At (UTC)", kind: "string", value: (r) => r.transactedAt },
    ];
    return serializeToCsv(columns, rows);
  }

  private buildCsvForReplenishment(
    rows: Awaited<ReturnType<InventoryService["previewReplenishment"]>>["flatItems"],
    includeSupplierColumns: boolean,
  ): string {
    const columns: CsvColumnDef<(typeof rows)[number]>[] = [
      { header: "SKU", kind: "string", value: (r) => r.sku },
      { header: "Product Name", kind: "string", value: (r) => r.productName },
      { header: "Quantity On Hand", kind: "number", value: (r) => r.quantityOnHand },
      { header: "Reserved Quantity", kind: "number", value: (r) => r.reservedQuantity },
      { header: "Available Stock", kind: "number", value: (r) => r.availableStock },
      { header: "Target Stock", kind: "number", value: (r) => r.targetStock },
      { header: "Reorder Quantity", kind: "number", value: (r) => r.reorderQuantity },
      ...(includeSupplierColumns
        ? ([
            { header: "Supplier Code", kind: "string", value: (r) => r.supplierCode ?? "" },
            { header: "Supplier Name", kind: "string", value: (r) => r.supplierName ?? "" },
          ] satisfies CsvColumnDef<(typeof rows)[number]>[])
        : []),
    ];
    return serializeToCsv(columns, rows);
  }

  private buildCsvForSalesSummary(
    rows: Awaited<ReturnType<SalesService["getTopProducts"]>>["items"],
  ): string {
    const columns: CsvColumnDef<(typeof rows)[number]>[] = [
      { header: "Rank", kind: "number", value: (r) => r.rank },
      { header: "SKU", kind: "string", value: (r) => r.sku },
      { header: "Product Name", kind: "string", value: (r) => r.name },
      { header: "Category", kind: "string", value: (r) => r.categoryName },
      { header: "Units Sold", kind: "number", value: (r) => r.unitsSold },
      { header: "Qualifying Orders", kind: "number", value: (r) => r.orderCount },
      { header: "Net Revenue INR", kind: "decimal", value: (r) => r.revenueInr },
    ];
    return serializeToCsv(columns, rows);
  }

  async generateReport(
    ctx: BusinessAuthorizationContext,
    input: ReportGenerateRequest,
  ): Promise<ReportMetadataDto> {
    const requiredPerms: PermissionCode[] = [
      "reports:generate",
      ...SOURCE_DATA_PERMISSIONS[input.reportType],
    ];
    assertServicePermissions(this.permissionEngine, ctx, requiredPerms);

    const timestampTag = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const defaultTitle =
      input.reportType === "FAILED_PAYMENTS"
        ? "Failed Payments Investigation Report"
        : input.reportType === "INVENTORY_REPLENISHMENT"
          ? "Inventory Replenishment Plan Report"
          : "Sales Summary Report";

    const title = input.title ?? defaultTitle;
    const rawFileName = `${input.reportType.toLowerCase()}-${timestampTag}.csv`;
    const fileName = sanitizeDownloadFileName(rawFileName);
    const expiresAt = new Date(Date.now() + REPORT_EXPIRY_DAYS * 86_400_000);

    // Create initial PENDING record first so any subsequent generation error records FAILED honestly
    const pendingRow = await this.prisma.report.create({
      data: {
        ownerUserId: ctx.actor.userId,
        title,
        reportType: input.reportType,
        format: input.format,
        status: "PENDING",
        fileName,
        mimeType: "text/csv; charset=utf-8",
        rowCount: 0,
        filtersJson: input.filters as unknown as Prisma.InputJsonValue,
        expiresAt,
      },
    });

    try {
      let csvContent = "";
      let rowCount = 0;

      if (input.reportType === "FAILED_PAYMENTS") {
        const analysis = await this.paymentsService.analyzePaymentFailures(
          ctx,
          {
            ...input.filters,
            page: 1,
            limit: 100,
          },
          { maxExportRows: MAX_REPORT_ROWS },
        );
        csvContent = this.buildCsvForFailedPayments(analysis.items);
        rowCount = analysis.items.length;
      } else if (input.reportType === "INVENTORY_REPLENISHMENT") {
        const canReadSuppliers = hasServicePermission(this.permissionEngine, ctx, "suppliers:read");
        const replenishment = await this.inventoryService.previewReplenishment(ctx, input.filters);
        const boundedItems = replenishment.flatItems.slice(0, MAX_REPORT_ROWS);
        csvContent = this.buildCsvForReplenishment(boundedItems, canReadSuppliers);
        rowCount = boundedItems.length;
      } else {
        const topProducts = await this.salesService.getTopProducts(ctx, {
          from: input.filters.from,
          to: input.filters.to,
          categorySlug: input.filters.categorySlug,
          limit: 25,
        });
        csvContent = this.buildCsvForSalesSummary(topProducts.items);
        rowCount = topProducts.items.length;
      }

      const checksumSha256 = computeSha256Hex(csvContent);

      const updated = await this.prisma.report.update({
        where: { id: pendingRow.id },
        data: {
          status: "GENERATED",
          contentBytes: csvContent,
          rowCount,
          checksumSha256,
        },
      });

      // Independent post-write verification readback
      const verified = await this.prisma.report.findUnique({ where: { id: updated.id } });
      if (
        !verified ||
        verified.status !== "GENERATED" ||
        verified.contentBytes === null ||
        verified.checksumSha256 !== checksumSha256 ||
        computeSha256Hex(verified.contentBytes) !== checksumSha256
      ) {
        throw new AppError(
          500,
          "VERIFICATION_FAILED",
          "Generated report artifact failed integrity verification.",
        );
      }

      return this.mapMetadata(verified);
    } catch (err) {
      await this.prisma.report
        .update({
          where: { id: pendingRow.id },
          data: { status: "FAILED" },
        })
        .catch(() => undefined);
      throw err;
    }
  }

  async listReports(
    ctx: BusinessAuthorizationContext,
    query: ListReportsQuery,
  ): Promise<{ items: ReportMetadataDto[]; pagination: PaginationMeta }> {
    assertServicePermissions(this.permissionEngine, ctx, ["reports:generate"]);
    const canReadAll = hasServicePermission(this.permissionEngine, ctx, "workflows:read_all");

    const where: Prisma.ReportWhereInput = {
      ...(canReadAll ? {} : { ownerUserId: ctx.actor.userId }),
      ...(query.reportType ? { reportType: query.reportType } : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    const { skip, take } = computePaginationOffset(query.page, query.limit);
    const orderBy: Prisma.ReportOrderByWithRelationInput[] = [
      { [query.sortBy]: query.sortOrder } as Prisma.ReportOrderByWithRelationInput,
      { id: "asc" },
    ];

    const [totalItems, rows] = await Promise.all([
      this.prisma.report.count({ where }),
      this.prisma.report.findMany({
        where,
        orderBy,
        skip,
        take,
      }),
    ]);

    return {
      items: rows.map((r) => this.mapMetadata(r)),
      pagination: buildPaginationMeta(query.page, query.limit, totalItems),
    };
  }

  async getReportById(
    ctx: BusinessAuthorizationContext,
    rawId: string,
  ): Promise<ReportMetadataDto> {
    assertServicePermissions(this.permissionEngine, ctx, ["reports:generate"]);
    const id = assertValidUuid(rawId, "reportId");

    const row = await this.prisma.report.findUnique({ where: { id } });
    if (!row) {
      throw new AppError(404, BUSINESS_ERROR_CODES.NOT_FOUND, "Report not found.");
    }

    assertOwnerOrAdminAccess(this.permissionEngine, ctx, {
      ownPermission: "reports:generate",
      allPermission: "workflows:read_all",
      resourceOwnerId: row.ownerUserId,
    });

    const sourcePerms =
      SOURCE_DATA_PERMISSIONS[row.reportType as ReportGenerateRequest["reportType"]];
    if (sourcePerms) {
      assertServicePermissions(this.permissionEngine, ctx, sourcePerms);
    }

    return this.mapMetadata(row);
  }

  async downloadReportCsv(
    ctx: BusinessAuthorizationContext,
    rawId: string,
  ): Promise<ReportDownloadPayload> {
    assertServicePermissions(this.permissionEngine, ctx, ["reports:export"]);
    const id = assertValidUuid(rawId, "reportId");

    const row = await this.prisma.report.findUnique({ where: { id } });
    if (!row) {
      throw new AppError(404, BUSINESS_ERROR_CODES.NOT_FOUND, "Report not found.");
    }

    // Ownership guard (no UUID bearer-token bypass)
    assertOwnerOrAdminAccess(this.permissionEngine, ctx, {
      ownPermission: "reports:export",
      allPermission: "workflows:read_all",
      resourceOwnerId: row.ownerUserId,
    });

    // Enforce CURRENT underlying source-data permission even for previously generated reports
    const sourcePerms =
      SOURCE_DATA_PERMISSIONS[row.reportType as ReportGenerateRequest["reportType"]];
    if (!sourcePerms) {
      throw new AppError(403, BUSINESS_ERROR_CODES.PERMISSION_DENIED, "Unsupported report type.");
    }
    assertServicePermissions(this.permissionEngine, ctx, sourcePerms);

    if (row.status !== "GENERATED" || row.contentBytes === null || !row.checksumSha256) {
      throw new AppError(
        409,
        BUSINESS_ERROR_CODES.REPORT_UNAVAILABLE,
        "Report artifact is not available for download.",
      );
    }

    if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
      throw new AppError(
        410,
        BUSINESS_ERROR_CODES.REPORT_UNAVAILABLE,
        "Report artifact has expired.",
      );
    }

    const actualSha256 = computeSha256Hex(row.contentBytes);
    if (actualSha256 !== row.checksumSha256) {
      throw new AppError(500, "VERIFICATION_FAILED", "Stored report artifact checksum mismatch.");
    }

    return {
      reportId: row.id,
      fileName: sanitizeDownloadFileName(row.fileName),
      mimeType: row.mimeType,
      csvContent: row.contentBytes,
      checksumSha256: actualSha256,
      rowCount: row.rowCount,
    };
  }
}
