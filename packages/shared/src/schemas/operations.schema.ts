import { z } from "zod";
import {
  createPaginatedQuerySchema,
  isoDateOrDatetimeSchema,
  uuidSchema,
  verificationEvidenceSchema,
} from "./common.schema.js";
import { AMOUNT_OPERATOR_VALUES, PAYMENT_METHOD_VALUES } from "./sales-orders.schema.js";

export const PURCHASE_ORDER_STATUS_VALUES = ["DRAFT", "APPROVED_LOCAL", "CANCELLED"] as const;
export const REPORT_TYPE_VALUES = [
  "FAILED_PAYMENTS",
  "INVENTORY_REPLENISHMENT",
  "SALES_SUMMARY",
] as const;
export const REPORT_FORMAT_VALUES = ["CSV"] as const;
export const REPORT_STATUS_VALUES = ["PENDING", "GENERATED", "FAILED"] as const;

export const listPurchaseOrdersQuerySchema = createPaginatedQuerySchema({
  sortFields: ["createdAt", "poNumber", "status"] as const,
  defaultSortBy: "createdAt",
  defaultSortOrder: "desc",
  extraShape: {
    status: z.enum(PURCHASE_ORDER_STATUS_VALUES).optional(),
    supplierId: uuidSchema.optional(),
  },
});

export type ListPurchaseOrdersQuery = z.infer<typeof listPurchaseOrdersQuerySchema>;

export const purchaseOrderPreviewRequestSchema = z
  .object({
    threshold: z.number().int().min(0).max(100_000).default(10),
    targetStock: z.number().int().min(1).max(100_000).default(50),
    productIds: z.array(uuidSchema).min(1).max(100).optional(),
    categorySlug: z.string().trim().max(80).optional(),
    supplierIds: z.array(uuidSchema).min(1).max(50).optional(),
    activeOnly: z.boolean().default(true),
    notes: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((d) => d.targetStock >= d.threshold, {
    message: "targetStock must be greater than or equal to threshold",
    path: ["targetStock"],
  });

export type PurchaseOrderPreviewRequest = z.infer<typeof purchaseOrderPreviewRequestSchema>;

export const purchaseOrderConfirmRequestSchema = z
  .object({
    confirmationId: uuidSchema,
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export type PurchaseOrderConfirmRequest = z.infer<typeof purchaseOrderConfirmRequestSchema>;

export const purchaseOrderItemDtoSchema = z
  .object({
    id: uuidSchema,
    productId: uuidSchema,
    sku: z.string(),
    productName: z.string(),
    currentStockSnapshot: z.number().int().min(0),
    targetStockSnapshot: z.number().int().min(1),
    orderQuantity: z.number().int().min(1),
    estimatedCostAvailable: z.boolean(),
    unitCostInr: z.string().nullable(),
    lineTotalInr: z.string().nullable(),
  })
  .strict();

export const purchaseOrderDtoSchema = z
  .object({
    id: uuidSchema,
    poNumber: z.string(),
    status: z.enum(PURCHASE_ORDER_STATUS_VALUES),
    createdByUserId: uuidSchema,
    supplier: z
      .object({
        id: uuidSchema,
        code: z.string(),
        name: z.string(),
        leadTimeDays: z.number().int().min(0),
      })
      .strict(),
    totalItems: z.number().int().min(1),
    totalUnits: z.number().int().min(1),
    estimatedCostAvailable: z.boolean(),
    totalEstimatedInr: z.string().nullable(),
    notes: z.string().nullable(),
    items: z.array(purchaseOrderItemDtoSchema),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type PurchaseOrderDto = z.infer<typeof purchaseOrderDtoSchema>;

export const purchaseOrderConfirmResultSchema = z
  .object({
    confirmationId: uuidSchema,
    idempotentReplay: z.boolean(),
    createdCount: z.number().int().min(1),
    purchaseOrders: z.array(purchaseOrderDtoSchema),
    verification: verificationEvidenceSchema,
  })
  .strict();

export type PurchaseOrderConfirmResultDto = z.infer<typeof purchaseOrderConfirmResultSchema>;

export const failedPaymentsReportFiltersSchema = z
  .object({
    from: isoDateOrDatetimeSchema.optional(),
    to: isoDateOrDatetimeSchema.optional(),
    lastDays: z.number().int().min(1).max(365).optional(),
    amountOperator: z.enum(AMOUNT_OPERATOR_VALUES).default("GT"),
    thresholdAmountInr: z.number().min(0).max(100_000_000).default(0),
    method: z.enum(PAYMENT_METHOD_VALUES).optional(),
    failureCode: z.string().trim().max(80).optional(),
    referenceDateIso: isoDateOrDatetimeSchema.optional(),
  })
  .strict();

export const inventoryReplenishmentReportFiltersSchema = z
  .object({
    threshold: z.number().int().min(0).max(100_000).default(10),
    targetStock: z.number().int().min(1).max(100_000).default(50),
    categorySlug: z.string().trim().max(80).optional(),
    activeOnly: z.boolean().default(true),
  })
  .strict();

export const salesSummaryReportFiltersSchema = z
  .object({
    from: isoDateOrDatetimeSchema.optional(),
    to: isoDateOrDatetimeSchema.optional(),
    categorySlug: z.string().trim().max(80).optional(),
  })
  .strict();

export const reportGenerateRequestSchema = z.discriminatedUnion("reportType", [
  z
    .object({
      reportType: z.literal("FAILED_PAYMENTS"),
      format: z.enum(REPORT_FORMAT_VALUES).default("CSV"),
      title: z.string().trim().min(3).max(120).optional(),
      filters: failedPaymentsReportFiltersSchema.default({
        amountOperator: "GT",
        thresholdAmountInr: 0,
      }),
    })
    .strict(),
  z
    .object({
      reportType: z.literal("INVENTORY_REPLENISHMENT"),
      format: z.enum(REPORT_FORMAT_VALUES).default("CSV"),
      title: z.string().trim().min(3).max(120).optional(),
      filters: inventoryReplenishmentReportFiltersSchema.default({
        threshold: 10,
        targetStock: 50,
        activeOnly: true,
      }),
    })
    .strict(),
  z
    .object({
      reportType: z.literal("SALES_SUMMARY"),
      format: z.enum(REPORT_FORMAT_VALUES).default("CSV"),
      title: z.string().trim().min(3).max(120).optional(),
      filters: salesSummaryReportFiltersSchema.default({}),
    })
    .strict(),
]);

export type ReportGenerateRequest = z.infer<typeof reportGenerateRequestSchema>;

export const listReportsQuerySchema = createPaginatedQuerySchema({
  sortFields: ["createdAt", "title", "reportType", "rowCount"] as const,
  defaultSortBy: "createdAt",
  defaultSortOrder: "desc",
  extraShape: {
    reportType: z.enum(REPORT_TYPE_VALUES).optional(),
    status: z.enum(REPORT_STATUS_VALUES).optional(),
  },
});

export type ListReportsQuery = z.infer<typeof listReportsQuerySchema>;

export const reportMetadataDtoSchema = z
  .object({
    id: uuidSchema,
    ownerUserId: uuidSchema,
    title: z.string(),
    reportType: z.enum(REPORT_TYPE_VALUES),
    format: z.enum(REPORT_FORMAT_VALUES),
    status: z.enum(REPORT_STATUS_VALUES),
    fileName: z.string(),
    mimeType: z.string(),
    rowCount: z.number().int().min(0),
    checksumSha256: z.string().nullable(),
    filters: z.record(z.string(), z.unknown()),
    expiresAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type ReportMetadataDto = z.infer<typeof reportMetadataDtoSchema>;
