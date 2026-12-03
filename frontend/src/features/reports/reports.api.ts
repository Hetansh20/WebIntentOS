import {
  createApiSuccessSchema,
  paginationMetaSchema,
  reportMetadataDtoSchema,
  type PaginationMeta,
  type ReportGenerateRequest,
  type ReportMetadataDto,
} from "@intentflow/shared";
import { z } from "zod";
import {
  API_BASE_URL,
  buildQueryString,
  downloadProtectedCsvFile,
  mutateJsonAndValidate,
  requestAndValidate,
} from "../../services/api-client";

export interface ReportListQueryParams {
  page?: number;
  limit?: number;
  sortBy?: "createdAt" | "title" | "reportType" | "rowCount";
  sortOrder?: "asc" | "desc";
  reportType?: "FAILED_PAYMENTS" | "INVENTORY_REPLENISHMENT" | "SALES_SUMMARY";
  status?: "PENDING" | "GENERATED" | "FAILED";
}

const reportListResponseSchema = createApiSuccessSchema(
  z
    .object({
      items: z.array(reportMetadataDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);

const reportDetailResponseSchema = createApiSuccessSchema(
  z
    .object({
      report: reportMetadataDtoSchema,
    })
    .strict(),
);

export async function fetchReports(
  params: ReportListQueryParams,
  options?: { signal?: AbortSignal },
): Promise<{ items: ReportMetadataDto[]; pagination: PaginationMeta }> {
  const qs = buildQueryString({
    page: params.page ?? 1,
    limit: params.limit ?? 20,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    reportType: params.reportType,
    status: params.status,
  });
  const res = await requestAndValidate(`${API_BASE_URL}/reports${qs}`, reportListResponseSchema, {
    signal: options?.signal,
  });
  return res.data.data;
}

export async function fetchReportById(
  id: string,
  options?: { signal?: AbortSignal },
): Promise<ReportMetadataDto> {
  const res = await requestAndValidate(
    `${API_BASE_URL}/reports/${encodeURIComponent(id)}`,
    reportDetailResponseSchema,
    { signal: options?.signal },
  );
  return res.data.data.report;
}

export async function generateReport(input: ReportGenerateRequest): Promise<ReportMetadataDto> {
  const res = await mutateJsonAndValidate(
    `${API_BASE_URL}/reports/generate`,
    reportDetailResponseSchema,
    {
      method: "POST",
      body: input,
    },
  );
  return res.data.data.report;
}

export async function downloadReportCsv(
  reportId: string,
  fallbackFileName: string,
): Promise<{ fileName: string; sha256?: string; byteLength: number }> {
  return downloadProtectedCsvFile(
    `${API_BASE_URL}/reports/${encodeURIComponent(reportId)}/download`,
    fallbackFileName,
  );
}
