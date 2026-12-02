import { z } from "zod";

export const BUSINESS_ERROR_CODES = {
  VALIDATION_ERROR: "VALIDATION_ERROR",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT_STALE_STATE: "CONFLICT_STALE_STATE",
  CONFIRMATION_EXPIRED: "CONFIRMATION_EXPIRED",
  CONFIRMATION_ALREADY_CONSUMED: "CONFIRMATION_ALREADY_CONSUMED",
  CONFIRMATION_INVALID: "CONFIRMATION_INVALID",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  PERMISSION_DENIED: "PERMISSION_DENIED",
  INSUFFICIENT_STOCK: "INSUFFICIENT_STOCK",
  SUPPLIER_INACTIVE: "SUPPLIER_INACTIVE",
  REPORT_UNAVAILABLE: "REPORT_UNAVAILABLE",
} as const;

export type BusinessErrorCode = (typeof BUSINESS_ERROR_CODES)[keyof typeof BUSINESS_ERROR_CODES];

export const uuidSchema = z.string().uuid("Must be a valid UUID");

export const sortOrderSchema = z.enum(["asc", "desc"]).default("desc");

export const inrDecimalStringSchema = z
  .string()
  .regex(/^\d+(\.\d{1,2})?$/, "Must be a valid non-negative INR decimal string");

export const paginationMetaSchema = z
  .object({
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(100),
    totalItems: z.number().int().min(0),
    totalPages: z.number().int().min(0),
  })
  .strict();

export type PaginationMeta = z.infer<typeof paginationMetaSchema>;

export const paginationQueryBaseSchema = z.object({
  page: z.coerce.number().int().min(1, "page must be >= 1").max(10_000).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, "limit must be >= 1")
    .max(100, "limit must not exceed 100")
    .default(20),
});

export function createPaginatedQuerySchema<
  TSortField extends readonly [string, ...string[]],
  TExtra extends z.ZodRawShape = Record<string, never>,
>(params: {
  sortFields: TSortField;
  defaultSortBy: TSortField[number];
  defaultSortOrder?: "asc" | "desc";
  extraShape?: TExtra;
}) {
  return z
    .object({
      page: paginationQueryBaseSchema.shape.page,
      limit: paginationQueryBaseSchema.shape.limit,
      sortBy: z.enum(params.sortFields).default(params.defaultSortBy),
      sortOrder: z.enum(["asc", "desc"]).default(params.defaultSortOrder ?? "desc"),
      ...(params.extraShape ?? ({} as TExtra)),
    })
    .strict();
}

export const isoDateOrDatetimeSchema = z
  .string()
  .trim()
  .min(10)
  .max(40)
  .refine((val) => {
    // Accepts YYYY-MM-DD (interpreted in Asia/Kolkata) or full ISO-8601 datetime
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      const [y, m, d] = val.split("-").map(Number);
      const dt = new Date(Date.UTC(y!, m! - 1, d!));
      return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
    }
    const parsed = Date.parse(val);
    return !Number.isNaN(parsed);
  }, "Must be a valid YYYY-MM-DD or ISO-8601 date/datetime string");

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8, "Idempotency key must be at least 8 characters")
  .max(128, "Idempotency key must not exceed 128 characters")
  .regex(/^[a-zA-Z0-9._:-]+$/, "Idempotency key contains invalid characters");

export const verificationEvidenceSchema = z
  .object({
    verified: z.boolean(),
    checkedAt: z.string(),
    checkedCount: z.number().int().min(0),
    details: z.string().optional(),
  })
  .strict();

export type VerificationEvidenceDto = z.infer<typeof verificationEvidenceSchema>;
