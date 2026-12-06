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
  parseCsvRecords,
  sanitizeDownloadFileName,
  serializeToCsv,
  type CsvColumnDef,
} from "../../business/csv.js";
import { buildPaginationMeta, computePaginationOffset } from "../../business/pagination.js";
import { decimalToPaise, paiseToInrString } from "../../business/money.js";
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

const ALL_ARTIFACT_SENSITIVE_PERMISSIONS: readonly PermissionCode[] = [
  "payments:read",
  "inventory:read",
  "suppliers:read",
  "sales:read",
];

function parseCsvDataRecords(csvContent: string): string[][] {
  const records = parseCsvRecords(csvContent);
  return records.length > 1 ? records.slice(1) : [];
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = canonicalizeJsonValue(v);
      }
    }
    return out;
  }
  return value;
}

export function computeReportRequestHash(input: ReportGenerateRequest): string {
  return computeSha256Hex(
    JSON.stringify(
      canonicalizeJsonValue({
        reportType: input.reportType,
        format: input.format,
        title: input.title ?? null,
        filters: input.filters,
      }),
    ),
  );
}

function isPrismaUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  );
}

export interface ReportGenerateOptions {
  workflowId?: string;
  idempotencyKey?: string;
}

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

  private resolveArtifactRequiredPermissions(row: Report): PermissionCode[] {
    if (row.requiredPermissions && row.requiredPermissions.length > 0) {
      return row.requiredPermissions as PermissionCode[];
    }
    // Conservative derivation for legacy artifacts without persisted sensitivity metadata
    if (row.reportType === "FAILED_PAYMENTS") {
      return ["payments:read"];
    }
    if (row.reportType === "INVENTORY_REPLENISHMENT") {
      return ["inventory:read", "suppliers:read"];
    }
    if (row.reportType === "SALES_SUMMARY") {
      return ["sales:read"];
    }
    throw new AppError(403, BUSINESS_ERROR_CODES.PERMISSION_DENIED, "Unsupported report type.");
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
    options?: ReportGenerateOptions,
  ): Promise<ReportMetadataDto> {
    const requiredPerms: PermissionCode[] = [
      "reports:generate",
      ...SOURCE_DATA_PERMISSIONS[input.reportType],
    ];
    assertServicePermissions(this.permissionEngine, ctx, requiredPerms);

    const idempotencyKey = options?.idempotencyKey?.trim() || undefined;
    const requestHash = idempotencyKey ? computeReportRequestHash(input) : null;

    const resolveExistingIdempotentReport = async (
      existing: Report,
    ): Promise<ReportMetadataDto | null> => {
      if (existing.requestHash !== requestHash) {
        throw new AppError(
          409,
          BUSINESS_ERROR_CODES.IDEMPOTENCY_CONFLICT,
          "Idempotency key already used with different report generation parameters.",
        );
      }
      const artifactPerms = this.resolveArtifactRequiredPermissions(existing);
      assertServicePermissions(this.permissionEngine, ctx, artifactPerms);

      if (existing.status === "GENERATED") {
        return this.mapMetadata(existing);
      }
      if (existing.status === "PENDING") {
        throw new AppError(
          409,
          BUSINESS_ERROR_CODES.IDEMPOTENCY_CONFLICT,
          "Report generation with this idempotency key is already in progress.",
        );
      }
      return null;
    };

    let existingFailedId: string | null = null;
    if (idempotencyKey) {
      const existing = await this.prisma.report.findUnique({
        where: {
          ownerUserId_idempotencyKey: {
            ownerUserId: ctx.actor.userId,
            idempotencyKey,
          },
        },
      });
      if (existing) {
        const replayed = await resolveExistingIdempotentReport(existing);
        if (replayed) {
          return replayed;
        }
        existingFailedId = existing.id;
      }
    }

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

    const canReadSuppliers =
      input.reportType === "INVENTORY_REPLENISHMENT"
        ? hasServicePermission(this.permissionEngine, ctx, "suppliers:read")
        : false;
    const artifactRequiredPermissions: PermissionCode[] =
      input.reportType === "INVENTORY_REPLENISHMENT"
        ? canReadSuppliers
          ? ["inventory:read", "suppliers:read"]
          : ["inventory:read"]
        : [...SOURCE_DATA_PERMISSIONS[input.reportType]];

    let pendingRow: Report;
    if (existingFailedId) {
      const reclaimed = await this.prisma.report.updateMany({
        where: { id: existingFailedId, status: "FAILED" },
        data: {
          status: "PENDING",
          title,
          fileName,
          requiredPermissions: artifactRequiredPermissions,
          expiresAt,
          ...(options?.workflowId ? { workflowId: options.workflowId } : {}),
        },
      });
      if (reclaimed.count === 0) {
        const current = await this.prisma.report.findUnique({ where: { id: existingFailedId } });
        if (current) {
          const replayed = await resolveExistingIdempotentReport(current);
          if (replayed) return replayed;
        }
        throw new AppError(
          409,
          BUSINESS_ERROR_CODES.IDEMPOTENCY_CONFLICT,
          "Concurrent report generation claim conflict.",
        );
      }
      pendingRow = await this.prisma.report.findUniqueOrThrow({ where: { id: existingFailedId } });
    } else {
      try {
        // Create initial PENDING record first so any subsequent generation error records FAILED honestly
        pendingRow = await this.prisma.report.create({
          data: {
            ownerUserId: ctx.actor.userId,
            workflowId: options?.workflowId ?? null,
            title,
            reportType: input.reportType,
            format: input.format,
            status: "PENDING",
            fileName,
            mimeType: "text/csv; charset=utf-8",
            rowCount: 0,
            requiredPermissions: artifactRequiredPermissions,
            filtersJson: input.filters as unknown as Prisma.InputJsonValue,
            idempotencyKey: idempotencyKey ?? null,
            requestHash,
            expiresAt,
          },
        });
      } catch (err) {
        if (idempotencyKey && isPrismaUniqueViolation(err)) {
          const raced = await this.prisma.report.findUnique({
            where: {
              ownerUserId_idempotencyKey: {
                ownerUserId: ctx.actor.userId,
                idempotencyKey,
              },
            },
          });
          if (raced) {
            const replayed = await resolveExistingIdempotentReport(raced);
            if (replayed) return replayed;
          }
          throw new AppError(
            409,
            BUSINESS_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            "Concurrent report generation with this idempotency key.",
          );
        }
        throw err;
      }
    }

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
        if (
          analysis.summary.totalFailedPayments > MAX_REPORT_ROWS ||
          analysis.items.length > MAX_REPORT_ROWS
        ) {
          throw new AppError(
            422,
            BUSINESS_ERROR_CODES.VALIDATION_ERROR,
            `Export exceeds maximum supported limit of ${MAX_REPORT_ROWS} rows. Narrow filters before generating.`,
          );
        }
        csvContent = this.buildCsvForFailedPayments(analysis.items);
        rowCount = analysis.items.length;

        // Semantic verification: RFC-4180 record count & exact paise financial total match source dataset
        const dataRecords = parseCsvDataRecords(csvContent);
        if (dataRecords.length !== analysis.summary.totalFailedPayments) {
          throw new AppError(
            500,
            "VERIFICATION_FAILED",
            "Failed payments CSV row count does not match analyzed dataset total.",
          );
        }
        let csvTotalPaise = 0;
        for (const cols of dataRecords) {
          csvTotalPaise += decimalToPaise(cols[3] ?? "0.00");
        }
        if (paiseToInrString(csvTotalPaise) !== analysis.summary.totalFailedAmountInr) {
          throw new AppError(
            500,
            "VERIFICATION_FAILED",
            "Failed payments CSV financial total does not match analyzed dataset total.",
          );
        }
      } else if (input.reportType === "INVENTORY_REPLENISHMENT") {
        const replenishment = await this.inventoryService.previewReplenishment(ctx, input.filters);
        if (replenishment.flatItems.length > MAX_REPORT_ROWS) {
          throw new AppError(
            422,
            BUSINESS_ERROR_CODES.VALIDATION_ERROR,
            `Inventory export exceeds maximum supported limit of ${MAX_REPORT_ROWS} rows (${replenishment.flatItems.length} matched). Narrow filters instead of truncating.`,
          );
        }
        csvContent = this.buildCsvForReplenishment(replenishment.flatItems, canReadSuppliers);
        rowCount = replenishment.flatItems.length;

        // Semantic verification: RFC-4180 record count, reorder unit sum, and column-level supplier redaction
        const allRecords = parseCsvRecords(csvContent);
        const header = allRecords[0] ?? [];
        const dataRecords = allRecords.slice(1);
        if (
          !canReadSuppliers &&
          (header.includes("Supplier Code") || header.includes("Supplier Name"))
        ) {
          throw new AppError(
            500,
            "VERIFICATION_FAILED",
            "Redacted inventory CSV unexpectedly contained supplier columns.",
          );
        }
        if (dataRecords.length !== replenishment.flatItems.length) {
          throw new AppError(
            500,
            "VERIFICATION_FAILED",
            "Inventory CSV row count does not match replenishment dataset.",
          );
        }
        let csvReorderUnits = 0;
        for (const cols of dataRecords) {
          csvReorderUnits += Number(cols[6] ?? "0");
        }
        if (csvReorderUnits !== replenishment.totalReorderUnits) {
          throw new AppError(
            500,
            "VERIFICATION_FAILED",
            "Inventory CSV reorder unit total does not match replenishment calculation.",
          );
        }
      } else {
        // SALES_SUMMARY is explicitly a bounded Top-25 products summary report
        const topProducts = await this.salesService.getTopProducts(ctx, {
          from: input.filters.from,
          to: input.filters.to,
          categorySlug: input.filters.categorySlug,
          limit: 25,
        });
        csvContent = this.buildCsvForSalesSummary(topProducts.items);
        rowCount = topProducts.items.length;
        if (parseCsvDataRecords(csvContent).length !== rowCount) {
          throw new AppError(500, "VERIFICATION_FAILED", "Sales summary CSV row count mismatch.");
        }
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

    const allowedReportTypes = (
      Object.keys(SOURCE_DATA_PERMISSIONS) as Array<ReportGenerateRequest["reportType"]>
    ).filter((rt) =>
      SOURCE_DATA_PERMISSIONS[rt].every((perm) =>
        hasServicePermission(this.permissionEngine, ctx, perm),
      ),
    );

    if (
      allowedReportTypes.length === 0 ||
      (query.reportType && !allowedReportTypes.includes(query.reportType))
    ) {
      return {
        items: [],
        pagination: buildPaginationMeta(query.page, query.limit, 0),
      };
    }

    const missingPermissions = ALL_ARTIFACT_SENSITIVE_PERMISSIONS.filter(
      (perm) => !hasServicePermission(this.permissionEngine, ctx, perm),
    );
    const canReadSuppliers = hasServicePermission(this.permissionEngine, ctx, "suppliers:read");

    const andConditions: Prisma.ReportWhereInput[] = [];
    if (missingPermissions.length > 0) {
      andConditions.push({
        NOT: {
          requiredPermissions: {
            hasSome: missingPermissions,
          },
        },
      });
    }
    if (!canReadSuppliers) {
      andConditions.push({
        NOT: {
          AND: [
            { reportType: "INVENTORY_REPLENISHMENT" },
            { requiredPermissions: { isEmpty: true } },
          ],
        },
      });
    }

    const where: Prisma.ReportWhereInput = {
      ...(canReadAll ? {} : { ownerUserId: ctx.actor.userId }),
      reportType: query.reportType ? query.reportType : { in: allowedReportTypes },
      ...(query.status ? { status: query.status } : {}),
      ...(andConditions.length > 0 ? { AND: andConditions } : {}),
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

    const requiredPerms = this.resolveArtifactRequiredPermissions(row);
    assertServicePermissions(this.permissionEngine, ctx, requiredPerms);

    return this.mapMetadata(row);
  }

  private async requireExportableReport(ctx: BusinessAuthorizationContext, rawId: string) {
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

    // Enforce CURRENT underlying source-data & artifact sensitivity permissions
    const requiredPerms = this.resolveArtifactRequiredPermissions(row);
    assertServicePermissions(this.permissionEngine, ctx, requiredPerms);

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

    return {
      row: { ...row, contentBytes: row.contentBytes, checksumSha256: row.checksumSha256 },
      requiredPerms,
    };
  }

  async resolveExportReference(ctx: BusinessAuthorizationContext, rawId: string) {
    const { row, requiredPerms } = await this.requireExportableReport(ctx, rawId);
    return {
      id: row.id,
      requiredPermissions: [
        ...requiredPerms,
        ...(ctx.actor.userId === row.ownerUserId ? [] : ["workflows:read_all" as const]),
      ],
    };
  }

  async downloadReportCsv(
    ctx: BusinessAuthorizationContext,
    rawId: string,
  ): Promise<ReportDownloadPayload> {
    const { row } = await this.requireExportableReport(ctx, rawId);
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
