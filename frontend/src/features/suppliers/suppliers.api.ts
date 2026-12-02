import {
  createApiSuccessSchema,
  paginationMetaSchema,
  supplierSummaryDtoSchema,
  type PaginationMeta,
  type SupplierSummaryDto,
} from "@intentflow/shared";
import { z } from "zod";
import { API_BASE_URL, buildQueryString, requestAndValidate } from "../../services/api-client";

export interface SupplierListQueryParams {
  page?: number;
  limit?: number;
  sortBy?: "name" | "code" | "leadTimeDays" | "createdAt";
  sortOrder?: "asc" | "desc";
  q?: string;
  isActive?: "true" | "false";
}

const supplierListResponseSchema = createApiSuccessSchema(
  z
    .object({
      items: z.array(supplierSummaryDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);

const supplierDetailResponseSchema = createApiSuccessSchema(
  z
    .object({
      supplier: supplierSummaryDtoSchema,
    })
    .strict(),
);

export async function fetchSuppliers(
  params: SupplierListQueryParams,
): Promise<{ items: SupplierSummaryDto[]; pagination: PaginationMeta }> {
  const qs = buildQueryString({
    page: params.page ?? 1,
    limit: params.limit ?? 20,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    q: params.q,
    isActive: params.isActive,
  });
  const res = await requestAndValidate(
    `${API_BASE_URL}/suppliers${qs}`,
    supplierListResponseSchema,
  );
  return res.data.data;
}

export async function fetchSupplierById(id: string): Promise<SupplierSummaryDto> {
  const res = await requestAndValidate(
    `${API_BASE_URL}/suppliers/${encodeURIComponent(id)}`,
    supplierDetailResponseSchema,
  );
  return res.data.data.supplier;
}
