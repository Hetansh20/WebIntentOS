import {
  healthResponseSchema,
  readinessResponseSchema,
  type HealthResponse,
  type ReadinessResponse,
} from "@intentflow/shared";
import { requestAndValidate } from "../../services/api-client";

export async function fetchBackendHealth(): Promise<HealthResponse> {
  const res = await requestAndValidate("/health", healthResponseSchema);
  return res.data;
}

export async function fetchDatabaseReadiness(): Promise<ReadinessResponse> {
  // HTTP 503 carries a valid structured readiness unavailable envelope
  const res = await requestAndValidate("/ready", readinessResponseSchema, {
    allowStatusCodes: [503],
  });
  return res.data;
}
