import {
  createApiSuccessSchema,
  paginationMetaSchema,
  workflowDetailDtoSchema,
  workflowSummaryDtoSchema,
  type WorkflowDetailDto,
  type WorkflowSummaryDto,
  type PaginationMeta,
} from "@intentflow/shared";
import { z } from "zod";
import { API_BASE_URL, buildQueryString, requestAndValidate } from "../../services/api-client";

const historySchema = createApiSuccessSchema(
  z
    .object({
      items: z.array(workflowSummaryDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);
const detailSchema = createApiSuccessSchema(workflowDetailDtoSchema);

export async function fetchWorkflowHistory(params: {
  page?: number;
  limit?: number;
  status?: string;
  intentType?: string;
  search?: string;
  from?: string;
  to?: string;
  ownerUserId?: string;
}): Promise<{ items: WorkflowSummaryDto[]; pagination: PaginationMeta }> {
  const query = buildQueryString({
    page: params.page,
    limit: params.limit,
    status: params.status,
    intentType: params.intentType,
    search: params.search,
    from: params.from,
    to: params.to,
    ownerUserId: params.ownerUserId,
  });
  const response = await requestAndValidate(`${API_BASE_URL}/workflows${query}`, historySchema);
  return response.data.data;
}

export async function fetchWorkflowDetail(workflowId: string): Promise<WorkflowDetailDto> {
  const response = await requestAndValidate(
    `${API_BASE_URL}/workflows/${encodeURIComponent(workflowId)}`,
    detailSchema,
  );
  return response.data.data;
}
