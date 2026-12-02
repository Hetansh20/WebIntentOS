import { apiErrorResponseSchema } from "@intentflow/shared";
import type { z } from "zod";

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly correlationId?: string;

  constructor(statusCode: number, code: string, message: string, correlationId?: string) {
    super(message);
    this.name = "ApiClientError";
    this.statusCode = statusCode;
    this.code = code;
    this.correlationId = correlationId;
  }
}

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

export interface RequestJsonOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  allowStatusCodes?: number[];
}

export async function requestAndValidate<TSchema extends z.ZodTypeAny>(
  url: string,
  schema: TSchema,
  options: RequestJsonOptions = {},
): Promise<{ status: number; data: z.infer<TSchema>; correlationId?: string }> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "include",
      headers: {
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    const headerCorrelationId = response.headers.get("x-correlation-id") ?? undefined;
    let rawBody: unknown;
    try {
      rawBody = await response.json();
    } catch {
      throw new ApiClientError(
        response.status,
        "INVALID_RESPONSE",
        `Backend returned non-JSON response (HTTP ${response.status}).`,
        headerCorrelationId,
      );
    }

    const allowed = options.allowStatusCodes ?? [];
    if (!response.ok && !allowed.includes(response.status)) {
      const parsedError = apiErrorResponseSchema.safeParse(rawBody);
      if (parsedError.success) {
        throw new ApiClientError(
          response.status,
          parsedError.data.error.code,
          parsedError.data.error.message,
          parsedError.data.correlationId,
        );
      }
      throw new ApiClientError(
        response.status,
        "HTTP_ERROR",
        `Request failed with status HTTP ${response.status}.`,
        headerCorrelationId,
      );
    }

    const validated = schema.safeParse(rawBody);
    if (!validated.success) {
      throw new ApiClientError(
        response.status,
        "SCHEMA_VALIDATION_ERROR",
        "Response payload did not match expected shared schema.",
        headerCorrelationId,
      );
    }

    return {
      status: response.status,
      data: validated.data,
      correlationId: headerCorrelationId,
    };
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiClientError(0, "REQUEST_TIMEOUT", "Backend request timed out or was cancelled.");
    }
    throw new ApiClientError(0, "NETWORK_ERROR", "Unable to reach the IntentFlow backend server.");
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}
