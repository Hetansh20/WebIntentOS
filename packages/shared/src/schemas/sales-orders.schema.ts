import { z } from "zod";
import {
  createPaginatedQuerySchema,
  inrDecimalStringSchema,
  isoDateOrDatetimeSchema,
  uuidSchema,
} from "./common.schema.js";

export const ORDER_STATUS_VALUES = [
  "PENDING",
  "CONFIRMED",
  "FULFILLED",
  "CANCELLED",
  "REFUNDED",
] as const;

export const PAYMENT_STATUS_VALUES = ["PENDING", "SUCCEEDED", "FAILED", "REFUNDED"] as const;
export const PAYMENT_METHOD_VALUES = ["UPI", "CARD", "NETBANKING", "WALLET"] as const;
export const AMOUNT_OPERATOR_VALUES = ["GT", "GTE", "LT", "LTE", "EQ"] as const;

export const listOrdersQuerySchema = createPaginatedQuerySchema({
  sortFields: ["placedAt", "totalInr", "orderNumber", "status"] as const,
  defaultSortBy: "placedAt",
  defaultSortOrder: "desc",
  extraShape: {
    status: z.enum(ORDER_STATUS_VALUES).optional(),
    q: z.string().trim().max(100).optional(),
    customerId: uuidSchema.optional(),
    from: isoDateOrDatetimeSchema.optional(),
    to: isoDateOrDatetimeSchema.optional(),
    minTotal: z.coerce.number().min(0).max(100_000_000).optional(),
    maxTotal: z.coerce.number().min(0).max(100_000_000).optional(),
  },
});

export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

export const orderItemDtoSchema = z
  .object({
    id: uuidSchema,
    productId: uuidSchema,
    sku: z.string(),
    productName: z.string(),
    quantity: z.number().int().min(1),
    unitPriceInr: inrDecimalStringSchema,
    discountInr: inrDecimalStringSchema,
    lineTotalInr: inrDecimalStringSchema,
  })
  .strict();

export const orderCustomerSummarySchema = z
  .object({
    id: uuidSchema,
    code: z.string(),
    fullName: z.string(),
    city: z.string(),
    segment: z.string(),
  })
  .strict();

export const orderSummaryDtoSchema = z
  .object({
    id: uuidSchema,
    orderNumber: z.string(),
    status: z.enum(ORDER_STATUS_VALUES),
    subtotalInr: inrDecimalStringSchema,
    discountInr: inrDecimalStringSchema,
    taxInr: inrDecimalStringSchema,
    totalInr: inrDecimalStringSchema,
    currency: z.literal("INR"),
    placedAt: z.string(),
    customer: orderCustomerSummarySchema,
    itemCount: z.number().int().min(0),
  })
  .strict();

export const orderDetailDtoSchema = orderSummaryDtoSchema
  .extend({
    items: z.array(orderItemDtoSchema),
  })
  .strict();

export type OrderSummaryDto = z.infer<typeof orderSummaryDtoSchema>;
export type OrderDetailDto = z.infer<typeof orderDetailDtoSchema>;

export const listPaymentsQuerySchema = createPaginatedQuerySchema({
  sortFields: ["transactedAt", "amountInr", "paymentRef", "status"] as const,
  defaultSortBy: "transactedAt",
  defaultSortOrder: "desc",
  extraShape: {
    status: z.enum(PAYMENT_STATUS_VALUES).optional(),
    method: z.enum(PAYMENT_METHOD_VALUES).optional(),
    failureCode: z.string().trim().max(80).optional(),
    q: z.string().trim().max(100).optional(),
    orderId: uuidSchema.optional(),
    from: isoDateOrDatetimeSchema.optional(),
    to: isoDateOrDatetimeSchema.optional(),
    minAmount: z.coerce.number().min(0).max(100_000_000).optional(),
    maxAmount: z.coerce.number().min(0).max(100_000_000).optional(),
    amountOperator: z.enum(AMOUNT_OPERATOR_VALUES).optional(),
    amountValue: z.coerce.number().min(0).max(100_000_000).optional(),
  },
});

export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;

export const paymentDtoSchema = z
  .object({
    id: uuidSchema,
    paymentRef: z.string(),
    orderId: uuidSchema,
    orderNumber: z.string(),
    orderStatus: z.enum(ORDER_STATUS_VALUES),
    amountInr: inrDecimalStringSchema,
    currency: z.literal("INR"),
    method: z.enum(PAYMENT_METHOD_VALUES),
    status: z.enum(PAYMENT_STATUS_VALUES),
    failureCode: z.string().nullable(),
    failureReason: z.string().nullable(),
    transactedAt: z.string(),
  })
  .strict();

export type PaymentDto = z.infer<typeof paymentDtoSchema>;

export const paymentFailureAnalysisRequestSchema = z
  .object({
    from: isoDateOrDatetimeSchema.optional(),
    to: isoDateOrDatetimeSchema.optional(),
    lastDays: z.number().int().min(1).max(365).optional(),
    amountOperator: z.enum(AMOUNT_OPERATOR_VALUES).default("GT"),
    thresholdAmountInr: z.number().min(0).max(100_000_000).default(0),
    method: z.enum(PAYMENT_METHOD_VALUES).optional(),
    failureCode: z.string().trim().max(80).optional(),
    page: z.number().int().min(1).max(10_000).default(1),
    limit: z.number().int().min(1).max(100).default(20),
    referenceDateIso: isoDateOrDatetimeSchema.optional(),
  })
  .strict();

export type PaymentFailureAnalysisRequest = z.infer<typeof paymentFailureAnalysisRequestSchema>;

export const salesSummaryQuerySchema = z
  .object({
    from: isoDateOrDatetimeSchema.optional(),
    to: isoDateOrDatetimeSchema.optional(),
    categoryId: uuidSchema.optional(),
    categorySlug: z.string().trim().max(80).optional(),
  })
  .strict();

export type SalesSummaryQuery = z.infer<typeof salesSummaryQuerySchema>;

export const salesTrendsQuerySchema = z
  .object({
    from: isoDateOrDatetimeSchema.optional(),
    to: isoDateOrDatetimeSchema.optional(),
    granularity: z.enum(["DAY", "MONTH"]).default("DAY"),
    categorySlug: z.string().trim().max(80).optional(),
  })
  .strict();

export type SalesTrendsQuery = z.infer<typeof salesTrendsQuerySchema>;

export const salesTopProductsQuerySchema = z
  .object({
    from: isoDateOrDatetimeSchema.optional(),
    to: isoDateOrDatetimeSchema.optional(),
    limit: z.coerce.number().int().min(1).max(25).default(5),
    categorySlug: z.string().trim().max(80).optional(),
  })
  .strict();

export type SalesTopProductsQuery = z.infer<typeof salesTopProductsQuerySchema>;

export const salesCompareRequestSchema = z
  .object({
    periodA: z
      .object({
        label: z.string().trim().min(1).max(60).optional(),
        from: isoDateOrDatetimeSchema,
        to: isoDateOrDatetimeSchema,
      })
      .strict(),
    periodB: z
      .object({
        label: z.string().trim().min(1).max(60).optional(),
        from: isoDateOrDatetimeSchema,
        to: isoDateOrDatetimeSchema,
      })
      .strict(),
    topLimit: z.number().int().min(1).max(25).default(5),
    categorySlug: z.string().trim().max(80).optional(),
  })
  .strict();

export type SalesCompareRequest = z.infer<typeof salesCompareRequestSchema>;
