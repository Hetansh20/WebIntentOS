import { apiErrorResponseSchema, csrfResponseSchema } from "@intentflow/shared";
import type { z } from "zod";

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly correlationId?: string;
  public readonly retryAfterSeconds?: number;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    correlationId?: string,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.statusCode = statusCode;
    this.code = code;
    this.correlationId = correlationId;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

// Memory-only CSRF token cache; never persisted to localStorage or sessionStorage.
let cachedCsrfToken: string | null = null;

export function clearCachedCsrfToken(): void {
  cachedCsrfToken = null;
}

export interface RequestJsonOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  allowStatusCodes?: number[];
}

export interface MutateJsonOptions extends RequestJsonOptions {
  method?: "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  skipCsrf?: boolean;
}

function parseRetryAfter(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

async function parseJsonResponse(
  response: Response,
  headerCorrelationId?: string,
): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new ApiClientError(
      response.status,
      "INVALID_RESPONSE",
      `Backend returned non-JSON response (HTTP ${response.status}).`,
      headerCorrelationId,
    );
  }
}

function buildHttpError(
  response: Response,
  rawBody: unknown,
  headerCorrelationId?: string,
): ApiClientError {
  const retryAfterSeconds = parseRetryAfter(response);
  const parsedError = apiErrorResponseSchema.safeParse(rawBody);
  if (parsedError.success) {
    return new ApiClientError(
      response.status,
      parsedError.data.error.code,
      parsedError.data.error.message,
      parsedError.data.correlationId,
      retryAfterSeconds,
    );
  }
  return new ApiClientError(
    response.status,
    "HTTP_ERROR",
    `Request failed with status HTTP ${response.status}.`,
    headerCorrelationId,
    retryAfterSeconds,
  );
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
    const rawBody = await parseJsonResponse(response, headerCorrelationId);

    const allowed = options.allowStatusCodes ?? [];
    if (!response.ok && !allowed.includes(response.status)) {
      throw buildHttpError(response, rawBody, headerCorrelationId);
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

export async function ensureCsrfToken(options: RequestJsonOptions = {}): Promise<string> {
  if (cachedCsrfToken) {
    return cachedCsrfToken;
  }
  const result = await requestAndValidate(`${API_BASE_URL}/auth/csrf`, csrfResponseSchema, options);
  cachedCsrfToken = result.data.data.csrfToken;
  return cachedCsrfToken;
}

export async function mutateJsonAndValidate<TSchema extends z.ZodTypeAny>(
  url: string,
  schema: TSchema,
  options: MutateJsonOptions = {},
): Promise<{ status: number; data: z.infer<TSchema>; correlationId?: string }> {
  const timeoutMs = options.timeoutMs ?? 8_000;
  const method = options.method ?? "POST";
  const csrfToken = options.skipCsrf ? undefined : await ensureCsrfToken(options);

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (csrfToken) {
      headers["X-CSRF-Token"] = csrfToken;
    }

    const response = await fetch(url, {
      method,
      credentials: "include",
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    });

    const headerCorrelationId = response.headers.get("x-correlation-id") ?? undefined;
    const rawBody = await parseJsonResponse(response, headerCorrelationId);

    const allowed = options.allowStatusCodes ?? [];
    if (!response.ok && !allowed.includes(response.status)) {
      const apiErr = buildHttpError(response, rawBody, headerCorrelationId);
      if (apiErr.code === "CSRF_INVALID") {
        clearCachedCsrfToken();
      }
      throw apiErr;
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
