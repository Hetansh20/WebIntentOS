import {
  createApiSuccessSchema,
  paginationMetaSchema,
  purchaseOrderConfirmResultSchema,
  purchaseOrderDtoSchema,
  replenishmentSupplierGroupSchema,
  uuidSchema,
  type PaginationMeta,
  type PurchaseOrderConfirmResultDto,
  type PurchaseOrderDto,
  type PurchaseOrderPreviewRequest,
} from "@intentflow/shared";
import { z } from "zod";
import {
  API_BASE_URL,
  buildQueryString,
  mutateJsonAndValidate,
  requestAndValidate,
} from "../../services/api-client";

export interface PurchaseOrderListQueryParams {
  page?: number;
  limit?: number;
  sortBy?: "createdAt" | "poNumber" | "status";
  sortOrder?: "asc" | "desc";
  status?: "DRAFT" | "APPROVED_LOCAL" | "CANCELLED";
  supplierId?: string;
}

const purchaseOrderListResponseSchema = createApiSuccessSchema(
  z
    .object({
      items: z.array(purchaseOrderDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);

const purchaseOrderDetailResponseSchema = createApiSuccessSchema(
  z
    .object({
      purchaseOrder: purchaseOrderDtoSchema,
    })
    .strict(),
);

export const purchaseOrderPreviewDataSchema = z
  .object({
    confirmationId: uuidSchema.nullable(),
    expiresAt: z.string().nullable(),
    proposedDraftCount: z.number().int().min(0),
    totalReorderUnits: z.number().int().min(0),
    estimatedCostAvailable: z.literal(false),
    estimatedTotalInr: z.null(),
    costUnavailableReason: z.string(),
    supplierGroups: z.array(replenishmentSupplierGroupSchema),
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

export type PurchaseOrderPreviewData = z.infer<typeof purchaseOrderPreviewDataSchema>;

const purchaseOrderPreviewResponseSchema = createApiSuccessSchema(purchaseOrderPreviewDataSchema);
const purchaseOrderConfirmResponseSchema = createApiSuccessSchema(purchaseOrderConfirmResultSchema);

export async function fetchPurchaseOrders(
  params: PurchaseOrderListQueryParams,
): Promise<{ items: PurchaseOrderDto[]; pagination: PaginationMeta }> {
  const qs = buildQueryString({
    page: params.page ?? 1,
    limit: params.limit ?? 20,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    status: params.status,
    supplierId: params.supplierId,
  });
  const res = await requestAndValidate(
    `${API_BASE_URL}/purchase-orders${qs}`,
    purchaseOrderListResponseSchema,
  );
  return res.data.data;
}

export async function fetchPurchaseOrderById(id: string): Promise<PurchaseOrderDto> {
  const res = await requestAndValidate(
    `${API_BASE_URL}/purchase-orders/${encodeURIComponent(id)}`,
    purchaseOrderDetailResponseSchema,
  );
  return res.data.data.purchaseOrder;
}

export async function previewPurchaseOrderDrafts(
  input: PurchaseOrderPreviewRequest,
): Promise<PurchaseOrderPreviewData> {
  const res = await mutateJsonAndValidate(
    `${API_BASE_URL}/purchase-orders/preview`,
    purchaseOrderPreviewResponseSchema,
    {
      method: "POST",
      body: input,
    },
  );
  return res.data.data;
}

export async function confirmPurchaseOrderDrafts(params: {
  confirmationId: string;
  notes?: string;
  idempotencyKey: string;
}): Promise<PurchaseOrderConfirmResultDto> {
  const res = await mutateJsonAndValidate(
    `${API_BASE_URL}/purchase-orders/confirm`,
    purchaseOrderConfirmResponseSchema,
    {
      method: "POST",
      body: {
        confirmationId: params.confirmationId,
        ...(params.notes ? { notes: params.notes } : {}),
      },
      headers: {
        "Idempotency-Key": params.idempotencyKey,
      },
    },
  );
  return res.data.data;
}
