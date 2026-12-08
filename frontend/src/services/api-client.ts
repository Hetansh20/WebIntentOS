import { apiErrorResponseSchema, csrfResponseSchema } from "@intentflow/shared";
import type { z } from "zod";

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly correlationId?: string;
  public readonly retryAfterSeconds?: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    correlationId?: string,
    retryAfterSeconds?: number,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.statusCode = statusCode;
    this.code = code;
    this.correlationId = correlationId;
    this.retryAfterSeconds = retryAfterSeconds;
    this.details = details;
  }
}

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

// Memory-only CSRF token cache; never persisted to localStorage or sessionStorage.
let cachedCsrfToken: string | null = null;
let activeSessionEpoch = 1;
let activeSessionAbortController = new AbortController();

export function clearCachedCsrfToken(): void {
  cachedCsrfToken = null;
}

export function resetSessionRequestEpoch(): number {
  activeSessionEpoch += 1;
  activeSessionAbortController.abort();
  activeSessionAbortController = new AbortController();
  return activeSessionEpoch;
}

export function getSessionRequestEpoch(): number {
  return activeSessionEpoch;
}

function createCombinedAbortControl(timeoutMs: number, externalSignal?: AbortSignal) {
  if (externalSignal?.aborted) {
    throw new ApiClientError(0, "REQUEST_ABORTED", "Request was cancelled.");
  }

  const epochAtStart = activeSessionEpoch;
  const sessionSignal = activeSessionAbortController.signal;
  if (sessionSignal.aborted) {
    throw new ApiClientError(0, "REQUEST_ABORTED", "Request was cancelled due to session change.");
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  const onSessionAbort = () => controller.abort();

  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
  sessionSignal.addEventListener("abort", onSessionAbort, { once: true });

  return {
    signal: controller.signal,
    epochAtStart,
    assertSameEpoch: () => {
      if (epochAtStart !== activeSessionEpoch || externalSignal?.aborted) {
        throw new ApiClientError(
          0,
          "REQUEST_ABORTED",
          "Request was cancelled due to session transition.",
        );
      }
    },
    cleanup: () => {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
      sessionSignal.removeEventListener("abort", onSessionAbort);
    },
  };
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
  headers?: Record<string, string>;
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
      parsedError.data.error.details,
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

export function buildQueryString(
  params: Record<string, string | number | boolean | undefined | null>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const str = search.toString();
  return str ? `?${str}` : "";
}

export async function requestAndValidate<TSchema extends z.ZodTypeAny>(
  url: string,
  schema: TSchema,
  options: RequestJsonOptions = {},
): Promise<{ status: number; data: z.infer<TSchema>; correlationId?: string }> {
  const timeoutMs = options.timeoutMs ?? 8_000;
  const abortControl = createCombinedAbortControl(timeoutMs, options.signal);

  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "include",
      headers: {
        Accept: "application/json",
      },
      signal: abortControl.signal,
    });

    abortControl.assertSameEpoch();

    const headerCorrelationId = response.headers.get("x-correlation-id") ?? undefined;
    const rawBody = await parseJsonResponse(response, headerCorrelationId);
    abortControl.assertSameEpoch();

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
    abortControl.cleanup();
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
  const timeoutMs = options.timeoutMs ?? 10_000;
  const method = options.method ?? "POST";
  const csrfToken = options.skipCsrf ? undefined : await ensureCsrfToken(options);

  const abortControl = createCombinedAbortControl(timeoutMs, options.signal);

  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...options.headers,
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
      signal: abortControl.signal,
    });

    abortControl.assertSameEpoch();

    const headerCorrelationId = response.headers.get("x-correlation-id") ?? undefined;
    const rawBody = await parseJsonResponse(response, headerCorrelationId);
    abortControl.assertSameEpoch();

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
    abortControl.cleanup();
  }
}

function extractSafeFileName(disposition: string | null, fallbackName: string): string {
  if (!disposition) return fallbackName;
  const match = /filename="?([^";\r\n]+)"?/i.exec(disposition);
  const candidate = match?.[1]?.trim();
  if (!candidate) return fallbackName;
  const cleaned = candidate.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.{2,}/g, ".");
  return cleaned || fallbackName;
}

/**
 * Performs an authenticated cookie-aware CSV download via fetch + Blob URL so
 * JSON errors (401/403/404/410) are surfaced cleanly before triggering a file save.
 */
export async function downloadProtectedCsvFile(
  url: string,
  fallbackFileName: string,
  options: RequestJsonOptions = {},
): Promise<{ fileName: string; sha256?: string; byteLength: number }> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const abortControl = createCombinedAbortControl(timeoutMs, options.signal);

  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "include",
      headers: {
        Accept: "text/csv, application/json",
      },
      signal: abortControl.signal,
    });

    abortControl.assertSameEpoch();

    const headerCorrelationId = response.headers.get("x-correlation-id") ?? undefined;
    const contentType = response.headers.get("content-type") ?? "";

    if (!response.ok) {
      let rawBody: unknown = null;
      if (contentType.includes("application/json")) {
        rawBody = await parseJsonResponse(response, headerCorrelationId);
      }
      throw buildHttpError(response, rawBody, headerCorrelationId);
    }

    if (!contentType.toLowerCase().includes("text/csv")) {
      throw new ApiClientError(
        response.status,
        "INVALID_RESPONSE",
        "Expected CSV content from report download endpoint.",
        headerCorrelationId,
      );
    }

    const blob = await response.blob();
    abortControl.assertSameEpoch();
    const fileName = extractSafeFileName(
      response.headers.get("content-disposition"),
      fallbackFileName,
    );
    const sha256 = response.headers.get("x-report-sha256") ?? undefined;

    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = fileName;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 100);
    }

    return {
      fileName,
      sha256,
      byteLength: blob.size,
    };
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiClientError(0, "REQUEST_TIMEOUT", "Report download timed out or was cancelled.");
    }
    throw new ApiClientError(0, "NETWORK_ERROR", "Unable to download report from backend.");
  } finally {
    abortControl.cleanup();
  }
}
