import {
  createApiSuccessSchema,
  inventoryItemDtoSchema,
  paginationMetaSchema,
  replenishmentPreviewResultSchema,
  type InventoryItemDto,
  type PaginationMeta,
  type ReplenishmentPreviewRequest,
  type ReplenishmentPreviewResultDto,
} from "@intentflow/shared";
import { z } from "zod";
import {
  API_BASE_URL,
  buildQueryString,
  mutateJsonAndValidate,
  requestAndValidate,
} from "../../services/api-client";

export interface InventoryListQueryParams {
  page?: number;
  limit?: number;
  sortBy?: "quantityOnHand" | "updatedAt" | "sku" | "productName";
  sortOrder?: "asc" | "desc";
  q?: string;
  categorySlug?: string;
  supplierId?: string;
  stockStatus?: "ALL" | "LOW_STOCK" | "OUT_OF_STOCK" | "IN_STOCK";
  zeroOnly?: "true" | "false";
  belowStock?: number;
  activeOnly?: "true" | "false";
}

const inventoryListResponseSchema = createApiSuccessSchema(
  z
    .object({
      items: z.array(inventoryItemDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);

const lowStockResponseSchema = createApiSuccessSchema(
  z
    .object({
      threshold: z.number().int().min(0),
      items: z.array(inventoryItemDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);

const inventoryDetailResponseSchema = createApiSuccessSchema(
  z
    .object({
      inventory: inventoryItemDtoSchema,
    })
    .strict(),
);

const replenishmentPreviewResponseSchema = createApiSuccessSchema(replenishmentPreviewResultSchema);

export async function fetchInventory(
  params: InventoryListQueryParams,
): Promise<{ items: InventoryItemDto[]; pagination: PaginationMeta }> {
  const qs = buildQueryString({
    page: params.page ?? 1,
    limit: params.limit ?? 20,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    q: params.q,
    categorySlug: params.categorySlug,
    supplierId: params.supplierId,
    stockStatus: params.stockStatus,
    zeroOnly: params.zeroOnly,
    belowStock: params.belowStock,
    activeOnly: params.activeOnly,
  });
  const res = await requestAndValidate(
    `${API_BASE_URL}/inventory${qs}`,
    inventoryListResponseSchema,
  );
  return res.data.data;
}

export async function fetchLowStockInventory(params: {
  threshold?: number;
  page?: number;
  limit?: number;
  categorySlug?: string;
  supplierId?: string;
}): Promise<{ threshold: number; items: InventoryItemDto[]; pagination: PaginationMeta }> {
  const qs = buildQueryString({
    threshold: params.threshold ?? 10,
    page: params.page ?? 1,
    limit: params.limit ?? 10,
    categorySlug: params.categorySlug,
    supplierId: params.supplierId,
  });
  const res = await requestAndValidate(
    `${API_BASE_URL}/inventory/low-stock${qs}`,
    lowStockResponseSchema,
  );
  return res.data.data;
}

export async function fetchInventoryByProductId(productId: string): Promise<InventoryItemDto> {
  const res = await requestAndValidate(
    `${API_BASE_URL}/inventory/${encodeURIComponent(productId)}`,
    inventoryDetailResponseSchema,
  );
  return res.data.data.inventory;
}

export async function previewReplenishment(
  input: ReplenishmentPreviewRequest,
): Promise<ReplenishmentPreviewResultDto> {
  const res = await mutateJsonAndValidate(
    `${API_BASE_URL}/inventory/replenishment/preview`,
    replenishmentPreviewResponseSchema,
    {
      method: "POST",
      body: input,
    },
  );
  return res.data.data;
}
