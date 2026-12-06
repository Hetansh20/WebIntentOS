import {
  auditEventDtoSchema,
  createApiSuccessSchema,
  paginationMetaSchema,
  type AuditEventDto,
  type PaginationMeta,
} from "@intentflow/shared";
import { z } from "zod";
import { API_BASE_URL, buildQueryString, requestAndValidate } from "../../services/api-client";

const auditListSchema = createApiSuccessSchema(
  z
    .object({
      items: z.array(auditEventDtoSchema),
      pagination: paginationMetaSchema,
    })
    .strict(),
);

export async function fetchAuditEvents(params: {
  page?: number;
  limit?: number;
  workflowId?: string;
  eventType?: string;
  outcome?: string;
  correlationId?: string;
}): Promise<{ items: AuditEventDto[]; pagination: PaginationMeta }> {
  const query = buildQueryString({
    page: params.page,
    limit: params.limit,
    workflowId: params.workflowId,
    eventType: params.eventType,
    outcome: params.outcome,
    correlationId: params.correlationId,
  });
  const response = await requestAndValidate(`${API_BASE_URL}/audit-logs${query}`, auditListSchema);
  return response.data.data;
}
