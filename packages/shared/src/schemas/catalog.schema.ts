import { z } from "zod";
import {
  createPaginatedQuerySchema,
  inrDecimalStringSchema,
  paginationMetaSchema,
  uuidSchema,
  verificationEvidenceSchema,
} from "./common.schema.js";

export const categoryDtoSchema = z
  .object({
    id: uuidSchema,
    slug: z.string(),
    name: z.string(),
    description: z.string(),
    isPremium: z.boolean(),
    isActive: z.boolean(),
    productCount: z.number().int().min(0).optional(),
  })
  .strict();

export type CategoryDto = z.infer<typeof categoryDtoSchema>;

export const listCategoriesQuerySchema = createPaginatedQuerySchema({
  sortFields: ["name", "slug", "createdAt"] as const,
  defaultSortBy: "name",
  defaultSortOrder: "asc",
  extraShape: {
    q: z.string().trim().max(100).optional(),
    isActive: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
    isPremium: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
  },
});

export type ListCategoriesQuery = z.infer<typeof listCategoriesQuerySchema>;

export const supplierReferenceSchema = z
  .object({
    id: uuidSchema,
    code: z.string(),
    name: z.string(),
    leadTimeDays: z.number().int().min(0),
    isActive: z.boolean(),
  })
  .strict();

export const productDtoSchema = z
  .object({
    id: uuidSchema,
    sku: z.string(),
    name: z.string(),
    description: z.string(),
    category: z
      .object({
        id: uuidSchema,
        slug: z.string(),
        name: z.string(),
      })
      .strict(),
    priceInr: inrDecimalStringSchema,
    currency: z.literal("INR"),
    isPremium: z.boolean(),
    isActive: z.boolean(),
    version: z.number().int().min(1),
    availableStock: z.number().int().min(0).nullable(),
    quantityOnHand: z.number().int().min(0).nullable(),
    reservedQuantity: z.number().int().min(0).nullable(),
    supplier: supplierReferenceSchema.nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type ProductDto = z.infer<typeof productDtoSchema>;

export const listProductsQuerySchema = createPaginatedQuerySchema({
  sortFields: ["name", "sku", "priceInr", "createdAt", "updatedAt"] as const,
  defaultSortBy: "name",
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
    isPremium: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
    isActive: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
    minPrice: z.coerce.number().min(0).max(10_000_000).optional(),
    maxPrice: z.coerce.number().min(0).max(10_000_000).optional(),
  },
});

export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

export const compareProductsQuerySchema = z
  .object({
    ids: z
      .union([z.array(uuidSchema), z.string().transform((s) => s.split(",").filter(Boolean))])
      .pipe(
        z
          .array(uuidSchema)
          .min(2, "Provide at least 2 product IDs")
          .max(10, "Compare max 10 products"),
      ),
  })
  .strict();

export type CompareProductsQuery = z.infer<typeof compareProductsQuerySchema>;

export const PRICE_OPERATION_TYPES = [
  "PERCENTAGE_INCREASE",
  "PERCENTAGE_DECREASE",
  "EXPLICIT_PRICE",
] as const;

export const pricePreviewSelectionSchema = z
  .object({
    productIds: z.array(uuidSchema).min(1).max(50).optional(),
    categorySlug: z.string().trim().min(1).max(80).optional(),
    categoryId: uuidSchema.optional(),
    isPremium: z.boolean().optional(),
    activeOnly: z.boolean().default(true),
  })
  .strict()
  .refine(
    (sel) => Boolean(sel.productIds?.length || sel.categorySlug || sel.categoryId),
    "Selection must specify productIds, categoryId, or categorySlug",
  );

export const pricePreviewRequestSchema = z
  .object({
    selection: pricePreviewSelectionSchema,
    operation: z.enum(PRICE_OPERATION_TYPES),
    percentage: z
      .number()
      .positive("Percentage must be greater than 0")
      .max(95, "Single-step percentage adjustment cannot exceed 95%")
      .optional(),
    targetPriceInr: inrDecimalStringSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      (data.operation === "PERCENTAGE_INCREASE" || data.operation === "PERCENTAGE_DECREASE") &&
      data.percentage === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["percentage"],
        message: "percentage is required for percentage adjustments",
      });
    }
    if (data.operation === "EXPLICIT_PRICE") {
      if (!data.targetPriceInr) {
        ctx.addIssue({
          code: "custom",
          path: ["targetPriceInr"],
          message: "targetPriceInr is required for EXPLICIT_PRICE operation",
        });
      } else if (Number(data.targetPriceInr) <= 0 || Number(data.targetPriceInr) > 10_000_000) {
        ctx.addIssue({
          code: "custom",
          path: ["targetPriceInr"],
          message: "targetPriceInr must be between 0.01 and 10000000.00",
        });
      }
    }
  });

export type PricePreviewRequest = z.infer<typeof pricePreviewRequestSchema>;

export const pricePreviewChangeSchema = z
  .object({
    productId: uuidSchema,
    sku: z.string(),
    name: z.string(),
    categorySlug: z.string(),
    oldPriceInr: inrDecimalStringSchema,
    newPriceInr: inrDecimalStringSchema,
    deltaInr: z.string(),
    expectedVersion: z.number().int().min(1),
  })
  .strict();

export type PricePreviewChangeDto = z.infer<typeof pricePreviewChangeSchema>;

export const pricePreviewResultSchema = z
  .object({
    confirmationId: uuidSchema.nullable(),
    expiresAt: z.string().nullable(),
    roundingRule: z.literal("HALF_UP_PAISE"),
    affectedCount: z.number().int().min(0),
    excludedCount: z.number().int().min(0),
    changes: z.array(pricePreviewChangeSchema),
    excludedProducts: z.array(
      z
        .object({
          productId: uuidSchema,
          sku: z.string(),
          name: z.string(),
          reason: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

export type PricePreviewResultDto = z.infer<typeof pricePreviewResultSchema>;

export const priceConfirmRequestSchema = z
  .object({
    confirmationId: uuidSchema,
  })
  .strict();

export type PriceConfirmRequest = z.infer<typeof priceConfirmRequestSchema>;

export const priceConfirmResultSchema = z
  .object({
    confirmationId: uuidSchema,
    idempotentReplay: z.boolean(),
    updatedCount: z.number().int().min(1),
    updatedProducts: z.array(
      z
        .object({
          productId: uuidSchema,
          sku: z.string(),
          oldPriceInr: inrDecimalStringSchema,
          newPriceInr: inrDecimalStringSchema,
          previousVersion: z.number().int().min(1),
          newVersion: z.number().int().min(1),
        })
        .strict(),
    ),
    verification: verificationEvidenceSchema,
  })
  .strict();

export type PriceConfirmResultDto = z.infer<typeof priceConfirmResultSchema>;

export const paginatedProductsResponseDataSchema = z
  .object({
    items: z.array(productDtoSchema),
    pagination: paginationMetaSchema,
  })
  .strict();
