import { createApiSuccessSchema, orderSummaryDtoSchema } from "@intentflow/shared";
import { z } from "zod";
import { API_BASE_URL, requestAndValidate } from "../../services/api-client";

export const dashboardSummaryDataSchema = z
  .object({
    role: z.string(),
    currency: z.literal("INR"),
    timezone: z.literal("Asia/Kolkata"),
    availableModules: z.array(z.string()),
    restrictedModules: z.array(z.string()),
    metrics: z
      .object({
        activeProductCount: z.number().int().nullable(),
        totalInventoryUnits: z.number().int().nullable(),
        lowStockProductCount: z.number().int().nullable(),
        totalOrderCount: z.number().int().nullable(),
        pendingOrderCount: z.number().int().nullable(),
        qualifyingSalesRevenueInr: z.string().nullable(),
        qualifyingSalesOrderCount: z.number().int().nullable(),
        failedPaymentCount: z.number().int().nullable(),
        failedPaymentAmountInr: z.string().nullable(),
        activeSupplierCount: z.number().int().nullable(),
        draftPurchaseOrderCount: z.number().int().nullable(),
        generatedReportCount: z.number().int().nullable(),
      })
      .strict(),
    recentOrders: z.array(orderSummaryDtoSchema).nullable(),
  })
  .strict();

export type DashboardSummaryDto = z.infer<typeof dashboardSummaryDataSchema>;

const dashboardSummaryResponseSchema = createApiSuccessSchema(dashboardSummaryDataSchema);

export async function fetchDashboardSummary(): Promise<DashboardSummaryDto> {
  const res = await requestAndValidate(
    `${API_BASE_URL}/dashboard/summary`,
    dashboardSummaryResponseSchema,
  );
  return res.data.data;
}
