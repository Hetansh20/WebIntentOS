import {
  createApiSuccessSchema,
  ORDER_STATUS_VALUES,
  orderDetailDtoSchema,
  orderSummaryDtoSchema,
  paginationMetaSchema,
  type OrderDetailDto,
  type OrderSummaryDto,
  type PaginationMeta,
} from "@intentflow/shared";
import { z } from "zod";
import { API_BASE_URL, buildQueryString, requestAndValidate } from "../../services/api-client";

export interface OrderListQueryParams {
  page?: number;
  limit?: number;
  sortBy?: "placedAt" | "totalInr" | "orderNumber" | "status";
  sortOrder?: "asc" | "desc";
  status?: (typeof ORDER_STATUS_VALUES)[number];
  q?: string;
  from?: string;
  to?: string;
  minTotal?: number;
  maxTotal?: number;
}

const orderListResponseSchema = createApiSuccessSchema(
  z
    .object({
      items: z.array(orderSummaryDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);

const orderDetailResponseSchema = createApiSuccessSchema(
  z
    .object({
      order: orderDetailDtoSchema,
    })
    .strict(),
);

export async function fetchOrders(
  params: OrderListQueryParams,
): Promise<{ items: OrderSummaryDto[]; pagination: PaginationMeta }> {
  const qs = buildQueryString({
    page: params.page ?? 1,
    limit: params.limit ?? 20,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    status: params.status,
    q: params.q,
    from: params.from,
    to: params.to,
    minTotal: params.minTotal,
    maxTotal: params.maxTotal,
  });
  const res = await requestAndValidate(`${API_BASE_URL}/orders${qs}`, orderListResponseSchema);
  return res.data.data;
}

export async function fetchOrderById(id: string): Promise<OrderDetailDto> {
  const res = await requestAndValidate(
    `${API_BASE_URL}/orders/${encodeURIComponent(id)}`,
    orderDetailResponseSchema,
  );
  return res.data.data.order;
}
