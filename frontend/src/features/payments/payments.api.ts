import {
  AMOUNT_OPERATOR_VALUES,
  createApiSuccessSchema,
  paginationMetaSchema,
  PAYMENT_METHOD_VALUES,
  PAYMENT_STATUS_VALUES,
  paymentDtoSchema,
  type PaginationMeta,
  type PaymentDto,
  type PaymentFailureAnalysisRequest,
} from "@intentflow/shared";
import { z } from "zod";
import {
  API_BASE_URL,
  buildQueryString,
  mutateJsonAndValidate,
  requestAndValidate,
} from "../../services/api-client";

export interface PaymentListQueryParams {
  page?: number;
  limit?: number;
  sortBy?: "transactedAt" | "amountInr" | "paymentRef" | "status";
  sortOrder?: "asc" | "desc";
  status?: (typeof PAYMENT_STATUS_VALUES)[number];
  method?: (typeof PAYMENT_METHOD_VALUES)[number];
  failureCode?: string;
  q?: string;
  orderId?: string;
  from?: string;
  to?: string;
  amountOperator?: (typeof AMOUNT_OPERATOR_VALUES)[number];
  amountValue?: number;
}

const paymentListResponseSchema = createApiSuccessSchema(
  z
    .object({
      items: z.array(paymentDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);

const paymentDetailResponseSchema = createApiSuccessSchema(
  z
    .object({
      payment: paymentDtoSchema,
    })
    .strict(),
);

export const paymentFailureAnalysisDataSchema = z
  .object({
    summary: z
      .object({
        totalFailedPayments: z.number().int(),
        totalFailedAmountInr: z.string(),
        currency: z.literal("INR"),
        distinctFailureCodes: z.number().int(),
      })
      .strict(),
    appliedFilters: z
      .object({
        from: z.string().nullable(),
        to: z.string().nullable(),
        lastDays: z.number().int().nullable(),
        amountOperator: z.string(),
        thresholdAmountInr: z.string(),
        method: z.string().nullable(),
        failureCode: z.string().nullable(),
      })
      .strict(),
    failureBreakdown: z.array(
      z
        .object({
          failureCode: z.string(),
          count: z.number().int(),
          totalAmountInr: z.string(),
          percentageOfTotalAmount: z.number(),
        })
        .strict(),
    ),
    items: z.array(paymentDtoSchema),
    pagination: paginationMetaSchema,
  })
  .strict();

export type PaymentFailureAnalysisData = z.infer<typeof paymentFailureAnalysisDataSchema>;

const paymentFailureAnalysisResponseSchema = createApiSuccessSchema(
  paymentFailureAnalysisDataSchema,
);

export async function fetchPayments(
  params: PaymentListQueryParams,
  options?: { signal?: AbortSignal },
): Promise<{ items: PaymentDto[]; pagination: PaginationMeta }> {
  const qs = buildQueryString({
    page: params.page ?? 1,
    limit: params.limit ?? 20,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    status: params.status,
    method: params.method,
    failureCode: params.failureCode,
    q: params.q,
    orderId: params.orderId,
    from: params.from,
    to: params.to,
    amountOperator: params.amountOperator,
    amountValue: params.amountValue,
  });
  const res = await requestAndValidate(`${API_BASE_URL}/payments${qs}`, paymentListResponseSchema, {
    signal: options?.signal,
  });
  return res.data.data;
}

export async function fetchPaymentById(
  id: string,
  options?: { signal?: AbortSignal },
): Promise<PaymentDto> {
  const res = await requestAndValidate(
    `${API_BASE_URL}/payments/${encodeURIComponent(id)}`,
    paymentDetailResponseSchema,
    { signal: options?.signal },
  );
  return res.data.data.payment;
}

export async function analyzeFailedPayments(
  input: PaymentFailureAnalysisRequest,
): Promise<PaymentFailureAnalysisData> {
  const res = await mutateJsonAndValidate(
    `${API_BASE_URL}/payments/analyze-failures`,
    paymentFailureAnalysisResponseSchema,
    {
      method: "POST",
      body: input,
    },
  );
  return res.data.data;
}
