import { createApiSuccessSchema, type SalesCompareRequest } from "@intentflow/shared";
import { z } from "zod";
import {
  API_BASE_URL,
  buildQueryString,
  mutateJsonAndValidate,
  requestAndValidate,
} from "../../services/api-client";

export const salesSummaryDataSchema = z
  .object({
    currency: z.literal("INR"),
    timezone: z.literal("Asia/Kolkata"),
    revenueRule: z.literal("CONFIRMED_OR_FULFILLED_WITH_SUCCEEDED_PAYMENT"),
    from: z.string().nullable(),
    to: z.string().nullable(),
    qualifyingOrderCount: z.number().int(),
    unitsSold: z.number().int(),
    netRevenueInr: z.string(),
    averageOrderValueInr: z.string(),
  })
  .strict();

export type SalesSummaryData = z.infer<typeof salesSummaryDataSchema>;

export const salesTrendPointSchema = z
  .object({
    bucket: z.string(),
    qualifyingOrderCount: z.number().int(),
    unitsSold: z.number().int(),
    netRevenueInr: z.string(),
  })
  .strict();

export type SalesTrendPoint = z.infer<typeof salesTrendPointSchema>;

export const salesTrendsDataSchema = z
  .object({
    granularity: z.enum(["DAY", "MONTH"]),
    timezone: z.literal("Asia/Kolkata"),
    currency: z.literal("INR"),
    points: z.array(salesTrendPointSchema),
  })
  .strict();

export type SalesTrendsData = z.infer<typeof salesTrendsDataSchema>;

export const topProductSalesEntrySchema = z
  .object({
    rank: z.number().int(),
    productId: z.string(),
    sku: z.string(),
    name: z.string(),
    categorySlug: z.string(),
    categoryName: z.string(),
    unitsSold: z.number().int(),
    orderCount: z.number().int(),
    revenueInr: z.string(),
  })
  .strict();

export type TopProductSalesEntry = z.infer<typeof topProductSalesEntrySchema>;

export const salesTopProductsDataSchema = z
  .object({
    rankingMetric: z.string(),
    currency: z.literal("INR"),
    items: z.array(topProductSalesEntrySchema),
  })
  .strict();

export type SalesTopProductsData = z.infer<typeof salesTopProductsDataSchema>;

const periodBreakdownSchema = salesSummaryDataSchema.extend({
  label: z.string(),
});

export const salesCompareDataSchema = z
  .object({
    currency: z.literal("INR"),
    timezone: z.literal("Asia/Kolkata"),
    rankingMetric: z.string(),
    periodA: periodBreakdownSchema,
    periodB: periodBreakdownSchema,
    delta: z
      .object({
        absoluteRevenueDifferenceInr: z.string(),
        percentageChange: z.number().nullable(),
        percentageChangeAvailable: z.boolean(),
        orderCountDifference: z.number().int(),
        unitsSoldDifference: z.number().int(),
      })
      .strict(),
    topProductsInPeriodB: z.array(topProductSalesEntrySchema),
  })
  .strict();

export type SalesCompareData = z.infer<typeof salesCompareDataSchema>;

const salesSummaryResponseSchema = createApiSuccessSchema(salesSummaryDataSchema);
const salesTrendsResponseSchema = createApiSuccessSchema(salesTrendsDataSchema);
const salesTopProductsResponseSchema = createApiSuccessSchema(salesTopProductsDataSchema);
const salesCompareResponseSchema = createApiSuccessSchema(salesCompareDataSchema);

export interface SalesFilterParams {
  from?: string;
  to?: string;
  categorySlug?: string;
}

export async function fetchSalesSummary(params: SalesFilterParams): Promise<SalesSummaryData> {
  const qs = buildQueryString({
    from: params.from,
    to: params.to,
    categorySlug: params.categorySlug,
  });
  const res = await requestAndValidate(
    `${API_BASE_URL}/sales/summary${qs}`,
    salesSummaryResponseSchema,
  );
  return res.data.data;
}

export async function fetchSalesTrends(
  params: SalesFilterParams & { granularity?: "DAY" | "MONTH" },
): Promise<SalesTrendsData> {
  const qs = buildQueryString({
    from: params.from,
    to: params.to,
    granularity: params.granularity ?? "MONTH",
    categorySlug: params.categorySlug,
  });
  const res = await requestAndValidate(
    `${API_BASE_URL}/sales/trends${qs}`,
    salesTrendsResponseSchema,
  );
  return res.data.data;
}

export async function fetchTopProducts(
  params: SalesFilterParams & { limit?: number },
): Promise<SalesTopProductsData> {
  const qs = buildQueryString({
    from: params.from,
    to: params.to,
    limit: params.limit ?? 10,
    categorySlug: params.categorySlug,
  });
  const res = await requestAndValidate(
    `${API_BASE_URL}/sales/top-products${qs}`,
    salesTopProductsResponseSchema,
  );
  return res.data.data;
}

export async function compareSalesPeriods(input: SalesCompareRequest): Promise<SalesCompareData> {
  const res = await mutateJsonAndValidate(
    `${API_BASE_URL}/sales/compare`,
    salesCompareResponseSchema,
    {
      method: "POST",
      body: input,
    },
  );
  return res.data.data;
}
