import {
  categoryDtoSchema,
  createApiSuccessSchema,
  paginationMetaSchema,
  priceConfirmResultSchema,
  pricePreviewResultSchema,
  productDtoSchema,
  type CategoryDto,
  type PaginationMeta,
  type PriceConfirmResultDto,
  type PricePreviewRequest,
  type PricePreviewResultDto,
  type ProductDto,
} from "@intentflow/shared";
import { z } from "zod";
import {
  API_BASE_URL,
  buildQueryString,
  mutateJsonAndValidate,
  requestAndValidate,
} from "../../services/api-client";

export interface ProductListQueryParams {
  page?: number;
  limit?: number;
  sortBy?: "name" | "sku" | "priceInr" | "updatedAt" | "createdAt";
  sortOrder?: "asc" | "desc";
  q?: string;
  categoryId?: string;
  categorySlug?: string;
  supplierId?: string;
  isPremium?: "true" | "false";
  isActive?: "true" | "false";
  minPrice?: number;
  maxPrice?: number;
}

const categoryListResponseSchema = createApiSuccessSchema(
  z
    .object({
      items: z.array(categoryDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);

const productListResponseSchema = createApiSuccessSchema(
  z
    .object({
      items: z.array(productDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);

const productDetailResponseSchema = createApiSuccessSchema(
  z
    .object({
      product: productDtoSchema,
    })
    .strict(),
);

export const productCompareDataSchema = z
  .object({
    products: z.array(productDtoSchema),
    comparisonSummary: z
      .object({
        count: z.number().int(),
        lowestPriceInr: z.string(),
        highestPriceInr: z.string(),
        priceSpreadInr: z.string(),
        categoriesRepresented: z.array(z.string()),
      })
      .strict(),
  })
  .strict();

export type ProductCompareData = z.infer<typeof productCompareDataSchema>;

const productCompareResponseSchema = createApiSuccessSchema(productCompareDataSchema);
const pricePreviewResponseSchema = createApiSuccessSchema(pricePreviewResultSchema);
const priceConfirmResponseSchema = createApiSuccessSchema(priceConfirmResultSchema);

export async function fetchCategories(params?: {
  page?: number;
  limit?: number;
  q?: string;
}): Promise<{ items: CategoryDto[]; pagination: PaginationMeta }> {
  const qs = buildQueryString({
    page: params?.page ?? 1,
    limit: params?.limit ?? 50,
    q: params?.q,
  });
  const res = await requestAndValidate(
    `${API_BASE_URL}/categories${qs}`,
    categoryListResponseSchema,
  );
  return res.data.data;
}

export async function fetchProducts(
  params: ProductListQueryParams,
): Promise<{ items: ProductDto[]; pagination: PaginationMeta }> {
  const qs = buildQueryString({
    page: params.page ?? 1,
    limit: params.limit ?? 20,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    q: params.q,
    categoryId: params.categoryId,
    categorySlug: params.categorySlug,
    supplierId: params.supplierId,
    isPremium: params.isPremium,
    isActive: params.isActive,
    minPrice: params.minPrice,
    maxPrice: params.maxPrice,
  });
  const res = await requestAndValidate(`${API_BASE_URL}/products${qs}`, productListResponseSchema);
  return res.data.data;
}

export async function fetchProductById(id: string): Promise<ProductDto> {
  const res = await requestAndValidate(
    `${API_BASE_URL}/products/${encodeURIComponent(id)}`,
    productDetailResponseSchema,
  );
  return res.data.data.product;
}

export async function fetchProductComparison(ids: string[]): Promise<ProductCompareData> {
  const qs = buildQueryString({ ids: ids.join(",") });
  const res = await requestAndValidate(
    `${API_BASE_URL}/products/compare${qs}`,
    productCompareResponseSchema,
  );
  return res.data.data;
}

export async function previewPriceUpdate(
  input: PricePreviewRequest,
): Promise<PricePreviewResultDto> {
  const res = await mutateJsonAndValidate(
    `${API_BASE_URL}/products/prices/preview`,
    pricePreviewResponseSchema,
    {
      method: "POST",
      body: input,
    },
  );
  return res.data.data;
}

export async function confirmPriceUpdate(params: {
  confirmationId: string;
  idempotencyKey: string;
}): Promise<PriceConfirmResultDto> {
  const res = await mutateJsonAndValidate(
    `${API_BASE_URL}/products/prices/confirm`,
    priceConfirmResponseSchema,
    {
      method: "POST",
      body: { confirmationId: params.confirmationId },
      headers: {
        "Idempotency-Key": params.idempotencyKey,
      },
    },
  );
  return res.data.data;
}
