import { z } from "zod";
import {
  compareProductsQuerySchema,
  listProductsQuerySchema,
  priceConfirmResultSchema,
  pricePreviewRequestSchema,
  pricePreviewResultSchema,
  productDtoSchema,
} from "../schemas/catalog.schema.js";
import {
  inrDecimalStringSchema,
  paginationMetaSchema,
  uuidSchema,
} from "../schemas/common.schema.js";
import {
  inventoryItemDtoSchema,
  listInventoryQuerySchema,
  replenishmentPreviewRequestSchema,
  replenishmentPreviewResultSchema,
  replenishmentSupplierGroupSchema,
  supplierSummaryDtoSchema,
} from "../schemas/inventory.schema.js";
import {
  purchaseOrderConfirmResultSchema,
  purchaseOrderPreviewRequestSchema,
  reportGenerateRequestSchema,
  reportMetadataDtoSchema,
} from "../schemas/operations.schema.js";
import {
  listOrdersQuerySchema,
  listPaymentsQuerySchema,
  orderSummaryDtoSchema,
  paymentDtoSchema,
  paymentFailureAnalysisRequestSchema,
  salesCompareRequestSchema,
  salesSummaryQuerySchema,
} from "../schemas/sales-orders.schema.js";

const boolOrStringBool = z
  .union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")])
  .optional();

// 01. products.search
export const productsSearchInputSchema = listProductsQuerySchema.extend({
  isPremium: boolOrStringBool,
  isActive: boolOrStringBool,
});
export const productsSearchOutputSchema = z
  .object({
    items: z.array(productDtoSchema),
    pagination: paginationMetaSchema,
    productIds: z.array(uuidSchema),
    matchingCount: z.number().int().min(0),
    returnedCount: z.number().int().min(0),
    isCompleteDataset: z.boolean(),
    canonicalFilterScopeId: z.string().min(16),
    appliedFilters: z.record(z.string(), z.unknown()),
  })
  .strict();

// 02. products.compare
export const productsCompareInputSchema = compareProductsQuerySchema;
export const productsCompareOutputSchema = z
  .object({
    products: z.array(productDtoSchema),
    comparisonSummary: z
      .object({
        count: z.number().int().min(2),
        lowestPriceInr: inrDecimalStringSchema,
        highestPriceInr: inrDecimalStringSchema,
        priceSpreadInr: inrDecimalStringSchema,
        categoriesRepresented: z.array(z.string()),
      })
      .strict(),
  })
  .strict();

// 03. products.update_price (PREPARE returns preview; EXECUTE requires trusted server confirmation)
export const productsUpdatePriceInputSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("PREPARE"),
      request: pricePreviewRequestSchema,
    })
    .strict(),
  z
    .object({
      mode: z.literal("EXECUTE"),
      confirmationId: uuidSchema,
    })
    .strict(),
]);

export const productsUpdatePriceOutputSchema = z.discriminatedUnion("stage", [
  z
    .object({
      stage: z.literal("PREVIEW"),
      preview: pricePreviewResultSchema,
    })
    .strict(),
  z
    .object({
      stage: z.literal("EXECUTED"),
      result: priceConfirmResultSchema,
    })
    .strict(),
]);

// 04. inventory.search
export const inventorySearchInputSchema = listInventoryQuerySchema.extend({
  zeroOnly: boolOrStringBool,
  activeOnly: boolOrStringBool,
});
export const inventorySearchOutputSchema = z
  .object({
    items: z.array(inventoryItemDtoSchema),
    pagination: paginationMetaSchema,
    productIds: z.array(uuidSchema),
    matchingCount: z.number().int().min(0),
    returnedCount: z.number().int().min(0),
    isCompleteDataset: z.boolean(),
    canonicalFilterScopeId: z.string().min(16),
    appliedFilters: z.record(z.string(), z.unknown()),
  })
  .strict();

// 05. inventory.calculate_reorder
export const inventoryCalculateReorderInputSchema = replenishmentPreviewRequestSchema;
export const inventoryCalculateReorderOutputSchema = replenishmentPreviewResultSchema.extend({
  appliedFilters: z
    .object({
      threshold: z.number().int(),
      targetStock: z.number().int(),
      activeOnly: z.boolean(),
      productIds: z.array(uuidSchema).optional(),
      supplierIds: z.array(uuidSchema).optional(),
    })
    .strict(),
  canonicalFilterScopeId: z.string().min(16),
});

// 06. suppliers.resolve
export const suppliersResolveInputSchema = z
  .object({
    productIds: z.array(uuidSchema).min(1).max(100).optional(),
    supplierIds: z.array(uuidSchema).min(1).max(50).optional(),
    categorySlug: z.string().trim().min(1).max(80).optional(),
    activeOnly: z.boolean().default(true),
  })
  .strict()
  .refine(
    (d) => Boolean(d.productIds?.length || d.supplierIds?.length || d.categorySlug),
    "Must provide productIds, supplierIds, or categorySlug",
  );

export const suppliersResolveOutputSchema = z
  .object({
    suppliers: z.array(supplierSummaryDtoSchema),
    supplierGroups: z.array(
      z
        .object({
          supplier: supplierSummaryDtoSchema,
          productIds: z.array(uuidSchema),
          skus: z.array(z.string()),
        })
        .strict(),
    ),
    excludedProducts: z.array(
      z
        .object({
          productId: uuidSchema,
          sku: z.string(),
          productName: z.string(),
          reason: z.string(),
        })
        .strict(),
    ),
    resolvedSupplierCount: z.number().int().min(0),
  })
  .strict();

// 07. purchase_orders.create_draft
export const purchaseOrdersCreateDraftInputSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("PREPARE"),
      request: purchaseOrderPreviewRequestSchema,
    })
    .strict(),
  z
    .object({
      mode: z.literal("EXECUTE"),
      confirmationId: uuidSchema,
      notes: z.string().trim().max(500).optional(),
    })
    .strict(),
]);

export const purchaseOrderPreviewOutputSchema = z
  .object({
    confirmationId: uuidSchema.nullable(),
    expiresAt: z.string().nullable(),
    proposedDraftCount: z.number().int().min(0),
    totalReorderUnits: z.number().int().min(0),
    estimatedCostAvailable: z.literal(false),
    estimatedTotalInr: z.null(),
    costUnavailableReason: z.string(),
    supplierGroups: z.array(replenishmentSupplierGroupSchema),
    excludedProducts: z.array(
      z
        .object({
          productId: uuidSchema,
          sku: z.string(),
          productName: z.string(),
          reason: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

export const purchaseOrdersCreateDraftOutputSchema = z.discriminatedUnion("stage", [
  z
    .object({
      stage: z.literal("PREVIEW"),
      preview: purchaseOrderPreviewOutputSchema,
    })
    .strict(),
  z
    .object({
      stage: z.literal("EXECUTED"),
      result: purchaseOrderConfirmResultSchema,
    })
    .strict(),
]);

// 08. orders.search
export const ordersSearchInputSchema = listOrdersQuerySchema;
export const ordersSearchOutputSchema = z
  .object({
    items: z.array(orderSummaryDtoSchema),
    pagination: paginationMetaSchema,
    orderIds: z.array(uuidSchema),
    matchingCount: z.number().int().min(0),
    returnedCount: z.number().int().min(0),
    isCompleteDataset: z.boolean(),
    canonicalFilterScopeId: z.string().min(16),
  })
  .strict();

// 09. payments.search
export const paymentsSearchInputSchema = listPaymentsQuerySchema;
export const paymentsSearchOutputSchema = z
  .object({
    items: z.array(paymentDtoSchema),
    pagination: paginationMetaSchema,
    paymentIds: z.array(uuidSchema),
    matchingCount: z.number().int().min(0),
    returnedCount: z.number().int().min(0),
    isCompleteDataset: z.boolean(),
    canonicalFilterScopeId: z.string().min(16),
  })
  .strict();

// 10. payments.analyze_failures
export const paymentsAnalyzeFailuresInputSchema = paymentFailureAnalysisRequestSchema;
export const paymentsAnalyzeFailuresOutputSchema = z
  .object({
    summary: z
      .object({
        totalFailedPayments: z.number().int().min(0),
        totalFailedAmountInr: inrDecimalStringSchema,
        currency: z.literal("INR"),
        distinctFailureCodes: z.number().int().min(0),
      })
      .strict(),
    appliedFilters: z
      .object({
        from: z.string().nullable(),
        to: z.string().nullable(),
        lastDays: z.number().int().nullable(),
        amountOperator: z.string(),
        thresholdAmountInr: z.string(),
        method: z.string().nullable(),
        failureCode: z.string().nullable(),
      })
      .strict(),
    failureBreakdown: z.array(
      z
        .object({
          failureCode: z.string(),
          count: z.number().int().min(0),
          totalAmountInr: inrDecimalStringSchema,
          percentageOfTotalAmount: z.number(),
        })
        .strict(),
    ),
    items: z.array(paymentDtoSchema),
    pagination: paginationMetaSchema,
    reportFilter: z
      .object({
        amountOperator: z.enum(["GT", "GTE", "LT", "LTE", "EQ"]),
        thresholdAmountInr: z.number().finite().min(0),
        from: z.string().optional(),
        to: z.string().optional(),
        lastDays: z.number().int().min(1).max(365).optional(),
        method: z.enum(["UPI", "CARD", "NETBANKING", "WALLET"]).optional(),
        failureCode: z.string().optional(),
        referenceDateIso: z.string().optional(),
      })
      .strict(),
    canonicalFilterScopeId: z.string().min(16),
  })
  .strict();

// 11. sales.get_summary
export const salesSummaryEntrySchema = z
  .object({
    currency: z.literal("INR"),
    timezone: z.literal("Asia/Kolkata"),
    revenueRule: z.literal("CONFIRMED_OR_FULFILLED_WITH_SUCCEEDED_PAYMENT"),
    from: z.string().nullable(),
    to: z.string().nullable(),
    qualifyingOrderCount: z.number().int().min(0),
    unitsSold: z.number().int().min(0),
    netRevenueInr: inrDecimalStringSchema,
    averageOrderValueInr: inrDecimalStringSchema,
  })
  .strict();

export const salesGetSummaryInputSchema = salesSummaryQuerySchema.extend({
  includeTopProductsLimit: z.coerce.number().int().min(1).max(25).optional(),
  trendGranularity: z.enum(["DAY", "MONTH"]).optional(),
});

export const salesGetSummaryOutputSchema = z
  .object({
    summary: salesSummaryEntrySchema,
    topProducts: z
      .array(
        z
          .object({
            rank: z.number().int().min(1),
            productId: uuidSchema,
            sku: z.string(),
            name: z.string(),
            categorySlug: z.string(),
            categoryName: z.string(),
            unitsSold: z.number().int().min(0),
            orderCount: z.number().int().min(0),
            revenueInr: inrDecimalStringSchema,
          })
          .strict(),
      )
      .optional(),
    trends: z
      .array(
        z
          .object({
            bucket: z.string(),
            qualifyingOrderCount: z.number().int().min(0),
            unitsSold: z.number().int().min(0),
            netRevenueInr: inrDecimalStringSchema,
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

// 12. sales.compare
export const salesCompareInputSchema = salesCompareRequestSchema;
export const salesCompareOutputSchema = z
  .object({
    currency: z.literal("INR"),
    timezone: z.literal("Asia/Kolkata"),
    rankingMetric: z.string(),
    periodA: salesSummaryEntrySchema.extend({ label: z.string() }),
    periodB: salesSummaryEntrySchema.extend({ label: z.string() }),
    delta: z
      .object({
        absoluteRevenueDifferenceInr: z.string(),
        percentageChange: z.number().nullable(),
        percentageChangeAvailable: z.boolean(),
        orderCountDifference: z.number().int(),
        unitsSoldDifference: z.number().int(),
      })
      .strict(),
    topProductsInPeriodB: z.array(
      z
        .object({
          rank: z.number().int().min(1),
          productId: uuidSchema,
          sku: z.string(),
          name: z.string(),
          categorySlug: z.string(),
          categoryName: z.string(),
          unitsSold: z.number().int().min(0),
          orderCount: z.number().int().min(0),
          revenueInr: inrDecimalStringSchema,
        })
        .strict(),
    ),
  })
  .strict();

// 13. reports.generate
export const reportsGenerateInputSchema = reportGenerateRequestSchema;
export const reportsGenerateOutputSchema = z
  .object({
    report: reportMetadataDtoSchema,
    reportId: uuidSchema,
    artifactDescriptor: z
      .object({
        reportId: uuidSchema,
        fileName: z.string(),
        mimeType: z.string(),
        rowCount: z.number().int().min(0),
        checksumSha256: z.string().nullable(),
        protectedDownloadPath: z.string(),
      })
      .strict(),
  })
  .strict();

// 14. reports.export
export const reportsExportInputSchema = z
  .object({
    reportId: uuidSchema,
  })
  .strict();

export const reportsExportOutputSchema = z
  .object({
    reportId: uuidSchema,
    reportType: reportMetadataDtoSchema.shape.reportType,
    fileName: z.string(),
    mimeType: z.string(),
    rowCount: z.number().int().min(0),
    checksumSha256: z.string().nullable(),
    expiresAt: z.string().nullable(),
    protectedDownloadPath: z.string(),
  })
  .strict();
