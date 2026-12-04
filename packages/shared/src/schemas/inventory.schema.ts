import { z } from "zod";
import {
  createPaginatedQuerySchema,
  paginationMetaSchema,
  uuidSchema,
  verificationEvidenceSchema,
} from "./common.schema.js";

export const supplierSummaryDtoSchema = z
  .object({
    id: uuidSchema,
    code: z.string(),
    name: z.string(),
    contactName: z.string(),
    contactEmail: z.string(),
    contactPhone: z.string(),
    leadTimeDays: z.number().int().min(0),
    isActive: z.boolean(),
    activeProductCount: z.number().int().min(0).optional(),
  })
  .strict();

export type SupplierSummaryDto = z.infer<typeof supplierSummaryDtoSchema>;

export const listSuppliersQuerySchema = createPaginatedQuerySchema({
  sortFields: ["name", "code", "leadTimeDays", "createdAt"] as const,
  defaultSortBy: "name",
  defaultSortOrder: "asc",
  extraShape: {
    q: z.string().trim().max(100).optional(),
    isActive: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
  },
});

export type ListSuppliersQuery = z.infer<typeof listSuppliersQuerySchema>;

export const inventoryItemDtoSchema = z
  .object({
    id: uuidSchema,
    productId: uuidSchema,
    sku: z.string(),
    productName: z.string(),
    categorySlug: z.string(),
    categoryName: z.string(),
    isProductActive: z.boolean(),
    quantityOnHand: z.number().int().min(0),
    reservedQuantity: z.number().int().min(0),
    availableStock: z.number().int().min(0),
    reorderThreshold: z.number().int().min(0),
    targetStockLevel: z.number().int().min(0),
    isLowStock: z.boolean(),
    version: z.number().int().min(1),
    supplier: z
      .object({
        id: uuidSchema,
        code: z.string(),
        name: z.string(),
        leadTimeDays: z.number().int().min(0),
        isActive: z.boolean(),
      })
      .strict()
      .nullable(),
    updatedAt: z.string(),
  })
  .strict();

export type InventoryItemDto = z.infer<typeof inventoryItemDtoSchema>;

export const STOCK_STATUS_VALUES = ["ALL", "LOW_STOCK", "OUT_OF_STOCK", "IN_STOCK"] as const;

export const listInventoryQuerySchema = createPaginatedQuerySchema({
  sortFields: ["quantityOnHand", "updatedAt", "sku", "productName"] as const,
  defaultSortBy: "quantityOnHand",
  defaultSortOrder: "asc",
  extraShape: {
    q: z.string().trim().max(100).optional(),
    categoryId: uuidSchema.optional(),
    categorySlug: z.string().trim().max(80).optional(),
    supplierId: uuidSchema.optional(),
    supplierIds: z
      .union([z.array(uuidSchema), z.string().transform((s) => s.split(",").filter(Boolean))])
      .pipe(z.array(uuidSchema).min(1).max(20))
      .optional(),
    stockStatus: z.enum(STOCK_STATUS_VALUES).optional(),
    zeroOnly: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
    belowStock: z.coerce.number().int().min(0).max(100_000).optional(),
    minQuantity: z.coerce.number().int().min(0).max(100_000).optional(),
    maxQuantity: z.coerce.number().int().min(0).max(100_000).optional(),
    activeOnly: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
  },
});

export type ListInventoryQuery = z.infer<typeof listInventoryQuerySchema>;

export const lowStockQuerySchema = z
  .object({
    threshold: z.coerce.number().int().min(0).max(100_000).default(10),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    categorySlug: z.string().trim().max(80).optional(),
    supplierId: uuidSchema.optional(),
    activeOnly: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .default(true),
  })
  .strict();

export type LowStockQuery = z.infer<typeof lowStockQuerySchema>;

export const replenishmentPreviewRequestSchema = z
  .object({
    threshold: z.number().int().min(0).max(100_000).default(10),
    targetStock: z.number().int().min(1).max(100_000).default(50),
    productIds: z.array(uuidSchema).min(1).max(100).optional(),
    categorySlug: z.string().trim().max(80).optional(),
    supplierIds: z.array(uuidSchema).min(1).max(50).optional(),
    activeOnly: z.boolean().default(true),
  })
  .strict()
  .refine((d) => d.targetStock >= d.threshold, {
    message: "targetStock must be greater than or equal to threshold",
    path: ["targetStock"],
  });

export type ReplenishmentPreviewRequest = z.infer<typeof replenishmentPreviewRequestSchema>;

export const replenishmentLineSchema = z
  .object({
    productId: uuidSchema,
    sku: z.string(),
    productName: z.string(),
    quantityOnHand: z.number().int().min(0),
    reservedQuantity: z.number().int().min(0),
    availableStock: z.number().int().min(0),
    targetStock: z.number().int().min(1),
    reorderQuantity: z.number().int().min(1),
    inventoryVersion: z.number().int().min(1),
    supplierId: uuidSchema.nullable(),
    supplierCode: z.string().nullable(),
    supplierName: z.string().nullable(),
    estimatedUnitCostInr: z.string().nullable(),
    estimatedLineTotalInr: z.string().nullable(),
  })
  .strict();

export const replenishmentSupplierGroupSchema = z
  .object({
    supplierId: uuidSchema,
    supplierCode: z.string(),
    supplierName: z.string(),
    leadTimeDays: z.number().int().min(0),
    itemCount: z.number().int().min(1),
    totalReorderUnits: z.number().int().min(1),
    estimatedCostAvailable: z.literal(false),
    estimatedTotalInr: z.null(),
    items: z.array(replenishmentLineSchema),
  })
  .strict();

export const replenishmentPreviewResultSchema = z
  .object({
    threshold: z.number().int().min(0),
    targetStock: z.number().int().min(1),
    matchingProductCount: z.number().int().min(0),
    totalReorderUnits: z.number().int().min(0),
    supplierGroupCount: z.number().int().min(0),
    estimatedCostAvailable: z.literal(false),
    estimatedTotalInr: z.null(),
    costUnavailableReason: z.string(),
    supplierGroups: z.array(replenishmentSupplierGroupSchema),
    flatItems: z.array(replenishmentLineSchema),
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

export type ReplenishmentPreviewResultDto = z.infer<typeof replenishmentPreviewResultSchema>;

export const inventoryAdjustmentRequestSchema = z
  .object({
    productId: uuidSchema,
    mode: z.enum(["ADJUSTMENT_DELTA", "SET_AVAILABLE"]),
    quantity: z.number().int().min(-100_000).max(100_000),
    expectedVersion: z.number().int().min(1),
    reorderThreshold: z.number().int().min(0).max(100_000).optional(),
    targetStockLevel: z.number().int().min(1).max(100_000).optional(),
    reason: z.string().trim().min(3).max(200),
  })
  .strict();

export type InventoryAdjustmentRequest = z.infer<typeof inventoryAdjustmentRequestSchema>;

export const inventoryAdjustmentResultSchema = z
  .object({
    productId: uuidSchema,
    previousQuantityOnHand: z.number().int().min(0),
    newQuantityOnHand: z.number().int().min(0),
    reservedQuantity: z.number().int().min(0),
    availableStock: z.number().int().min(0),
    previousVersion: z.number().int().min(1),
    newVersion: z.number().int().min(1),
    verification: verificationEvidenceSchema,
  })
  .strict();

export type InventoryAdjustmentResultDto = z.infer<typeof inventoryAdjustmentResultSchema>;

export const paginatedInventoryResponseDataSchema = z
  .object({
    items: z.array(inventoryItemDtoSchema),
    pagination: paginationMetaSchema,
  })
  .strict();
