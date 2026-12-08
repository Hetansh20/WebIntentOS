import { GoogleGenAI } from "@google/genai";
import { INTENT_ERROR_CODES, providerIntentOutputSchema } from "@intentflow/shared";
import { IntentEngineError } from "../intent.errors.js";
import type {
  IntentProvider,
  IntentProviderOptions,
  IntentProviderRequest,
  IntentProviderResult,
  ProviderAttemptDiagnostic,
  ProviderErrorCategory,
  RejectedProviderParameter,
} from "./intent-provider.js";

const BASE_RETRY_DELAY_MS = 300;
const MAX_RETRY_DELAY_MS = 2_500;
const MAX_JITTER_MS = 250;
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function redactProviderSecret(value: string): string {
  return value
    .replace(/AIza[0-9A-Za-z\-_]{12,}/g, "[REDACTED_API_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/(api[_-]?key|token|secret|password)\s*[:=]\s*[^\s,;}"']+/gi, "$1=[REDACTED]");
}

function getProviderErrorHeader(err: unknown, name: string): string | null {
  const headers = (err as { headers?: unknown })?.headers;
  if (
    typeof headers !== "object" ||
    headers === null ||
    !("get" in headers) ||
    typeof headers.get !== "function"
  ) {
    return null;
  }
  const value = headers.get(name);
  return typeof value === "string" ? value : null;
}

function getSafeRequestId(errOrHeaders: unknown): string | undefined {
  const reqId =
    getProviderErrorHeader(errOrHeaders, "x-goog-request-id") ??
    getProviderErrorHeader(errOrHeaders, "x-request-id");
  if (!reqId) return undefined;
  const cleaned = redactProviderSecret(reqId.trim());
  return cleaned.length > 0 && cleaned.length <= 128 ? cleaned : undefined;
}

function getRetryAfterMs(err: unknown): number | undefined {
  const retryAfterMs = getProviderErrorHeader(err, "retry-after-ms");
  if (retryAfterMs !== null) {
    const parsedMs = Number(retryAfterMs);
    if (Number.isFinite(parsedMs) && parsedMs >= 0) return Math.ceil(parsedMs);
  }

  const retryAfter = getProviderErrorHeader(err, "retry-after");
  if (retryAfter === null) return undefined;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1_000);
  const retryAt = Date.parse(retryAfter);
  return Number.isFinite(retryAt) ? Math.max(0, retryAt - Date.now()) : undefined;
}

function waitForRetry(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      new IntentEngineError({
        statusCode: 504,
        code: INTENT_ERROR_CODES.AI_PROVIDER_TIMEOUT,
        message: "AI interpretation was cancelled before retry.",
        classification: "TRANSIENT",
        retryable: false,
        details: { errorCategory: "TIMEOUT" },
      }),
    );
  }
  if (delayMs <= 0) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const cleanup = () => signal?.removeEventListener("abort", onAbort);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(
        new IntentEngineError({
          statusCode: 504,
          code: INTENT_ERROR_CODES.AI_PROVIDER_TIMEOUT,
          message: "AI interpretation was cancelled before retry.",
          classification: "TRANSIENT",
          retryable: false,
          details: { errorCategory: "TIMEOUT" },
        }),
      );
    };

    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, delayMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

function assertNoDangerousKeys(obj: unknown, depth = 0): void {
  if (depth > 12) {
    throw new IntentEngineError({
      statusCode: 502,
      code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
      message: "Provider response exceeded maximum nesting depth.",
      classification: "PERMANENT",
      details: { errorCategory: "OUTPUT_INVALID" },
    });
  }
  if (!obj || typeof obj !== "object") return;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      assertNoDangerousKeys(item, depth + 1);
    }
    return;
  }
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    if (DANGEROUS_KEYS.has(key)) {
      throw new IntentEngineError({
        statusCode: 502,
        code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
        message: `Provider response contained forbidden key '${key}'.`,
        classification: "PERMANENT",
        details: { errorCategory: "OUTPUT_INVALID" },
      });
    }
    assertNoDangerousKeys((obj as Record<string, unknown>)[key], depth + 1);
  }
}

export class GeminiIntentProvider implements IntentProvider {
  public readonly providerId = "gemini";
  public readonly modelId: string;
  private readonly client: GoogleGenAI;
  private inFlight = 0;

  constructor(params: { apiKey: string; modelId: string }) {
    if (!params.apiKey.trim()) {
      throw new IntentEngineError({
        statusCode: 503,
        code: INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED,
        message: "Gemini API key is not configured.",
        classification: "CONFIGURATION",
        details: { errorCategory: "INVALID_API_KEY" },
      });
    }
    this.modelId = params.modelId;
    // Disable SDK-internal retries so application-level deadline and retry policy remain single-source-of-truth.
    this.client = new GoogleGenAI({
      apiKey: params.apiKey,
      httpOptions: { retryOptions: { attempts: 1 } },
    });
  }

  private classifyAndMapError(err: unknown): {
    error: IntentEngineError;
    category: ProviderErrorCategory;
    rejectedParameter?: RejectedProviderParameter;
    upstreamStatus?: number;
    providerRequestId?: string;
  } {
    if (err instanceof IntentEngineError) {
      const existingCategory =
        (err.details?.errorCategory as ProviderErrorCategory | undefined) ??
        (err.code === INTENT_ERROR_CODES.AI_PROVIDER_TIMEOUT
          ? "TIMEOUT"
          : err.code === INTENT_ERROR_CODES.AI_RESPONSE_BLOCKED
            ? "SAFETY_BLOCKED"
            : err.code === INTENT_ERROR_CODES.AI_RESPONSE_INVALID
              ? "OUTPUT_INVALID"
              : "UNKNOWN_PROVIDER_FAILURE");
      return {
        error: err,
        category: existingCategory,
        upstreamStatus: err.details?.upstreamStatus as number | undefined,
        providerRequestId: err.details?.providerRequestId as string | undefined,
      };
    }

    const upstreamStatusRaw =
      (err as { status?: number; statusCode?: number })?.status ??
      (err as { statusCode?: number })?.statusCode;
    const upstreamStatus =
      typeof upstreamStatusRaw === "number" && Number.isFinite(upstreamStatusRaw)
        ? upstreamStatusRaw
        : undefined;
    const rawMessage = err instanceof Error ? err.message : "Unknown Gemini provider failure.";
    const message = redactProviderSecret(rawMessage);
    const errCode =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    const providerRequestId = getSafeRequestId(err);

    if (
      (err instanceof Error && err.name === "AbortError") ||
      errCode === "ETIMEDOUT" ||
      errCode === "UND_ERR_CONNECT_TIMEOUT" ||
      errCode === "UND_ERR_HEADERS_TIMEOUT" ||
      /abort|timeout|timed out/i.test(message)
    ) {
      const category: ProviderErrorCategory = "TIMEOUT";
      return {
        category,
        upstreamStatus,
        providerRequestId,
        error: new IntentEngineError({
          statusCode: 504,
          code: INTENT_ERROR_CODES.AI_PROVIDER_TIMEOUT,
          message: "AI intent interpretation timed out.",
          classification: "TRANSIENT",
          retryable: true,
          details: { errorCategory: category, ...(upstreamStatus ? { upstreamStatus } : {}) },
        }),
      };
    }

    if (
      upstreamStatus === 401 ||
      /api key not valid|invalid api key|api_key_invalid/i.test(message)
    ) {
      const category: ProviderErrorCategory = /api key/i.test(message)
        ? "INVALID_API_KEY"
        : "AUTHENTICATION_FAILED";
      return {
        category,
        upstreamStatus,
        providerRequestId,
        error: new IntentEngineError({
          statusCode: 503,
          code: INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED,
          message: "AI provider credentials are invalid.",
          classification: "CONFIGURATION",
          retryable: false,
          details: { errorCategory: category, ...(upstreamStatus ? { upstreamStatus } : {}) },
        }),
      };
    }

    if (upstreamStatus === 403 || /permission|forbidden|unauthorized/i.test(message)) {
      const category: ProviderErrorCategory = "PERMISSION_DENIED";
      return {
        category,
        upstreamStatus,
        providerRequestId,
        error: new IntentEngineError({
          statusCode: 503,
          code: INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED,
          message: "AI provider access was denied for the configured key or model.",
          classification: "CONFIGURATION",
          retryable: false,
          details: { errorCategory: category, ...(upstreamStatus ? { upstreamStatus } : {}) },
        }),
      };
    }

    if (upstreamStatus === 400) {
      const isSchema = /schema|response_schema|responseJsonSchema|additionalProperties/i.test(
        message,
      );
      const isThinking = /thinking|thinkingConfig|thinking_budget|thinkingBudget/i.test(message);
      const isSystemInstruction =
        /system_instruction|systemInstruction|developer instruction/i.test(message);
      const isRegion = /location|region|country/i.test(message);
      const rejectedParameter: RejectedProviderParameter = isSchema
        ? "responseJsonSchema"
        : isThinking
          ? "thinkingConfig"
          : isSystemInstruction
            ? "systemInstruction"
            : isRegion
              ? "region"
              : "unknown";
      const category: ProviderErrorCategory = isSchema ? "INVALID_SCHEMA" : "INVALID_REQUEST";
      return {
        category,
        rejectedParameter,
        upstreamStatus,
        providerRequestId,
        error: new IntentEngineError({
          statusCode: 502,
          code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
          message: isSchema
            ? "AI structured output schema was rejected by the provider."
            : "AI provider rejected the interpretation request.",
          classification: "PERMANENT",
          retryable: false,
          details: { errorCategory: category, rejectedParameter, upstreamStatus },
        }),
      };
    }

    if (
      upstreamStatus === 404 ||
      (/model/i.test(message) && /not found|unsupported|not supported|deprecated/i.test(message))
    ) {
      const category: ProviderErrorCategory = "INVALID_MODEL";
      return {
        category,
        upstreamStatus,
        providerRequestId,
        error: new IntentEngineError({
          statusCode: 503,
          code: INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED,
          message: "Configured Gemini model is unsupported or unavailable.",
          classification: "CONFIGURATION",
          retryable: false,
          details: { errorCategory: category, ...(upstreamStatus ? { upstreamStatus } : {}) },
        }),
      };
    }

    if (upstreamStatus === 429) {
      if (/quota|billing|exhausted|exceeded your current quota/i.test(message)) {
        const category: ProviderErrorCategory = "QUOTA_EXHAUSTED";
        return {
          category,
          upstreamStatus,
          providerRequestId,
          error: new IntentEngineError({
            statusCode: 429,
            code: INTENT_ERROR_CODES.AI_QUOTA_EXCEEDED,
            message: "AI provider quota has been exceeded.",
            classification: "PERMANENT",
            retryable: false,
            details: { errorCategory: category, upstreamStatus },
          }),
        };
      }
      const category: ProviderErrorCategory = "RATE_LIMITED";
      return {
        category,
        upstreamStatus,
        providerRequestId,
        error: new IntentEngineError({
          statusCode: 429,
          code: INTENT_ERROR_CODES.AI_RATE_LIMITED,
          message: "AI provider rate limit reached. Please retry shortly.",
          classification: "TRANSIENT",
          retryable: true,
          details: { errorCategory: category, upstreamStatus },
        }),
      };
    }

    if (
      (upstreamStatus !== undefined && upstreamStatus >= 500) ||
      /unavailable|overloaded|high demand|capacity/i.test(message)
    ) {
      const category: ProviderErrorCategory = "PROVIDER_OVERLOAD";
      return {
        category,
        upstreamStatus,
        providerRequestId,
        error: new IntentEngineError({
          statusCode: 503,
          code: INTENT_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
          message: "AI provider is temporarily overloaded. Please retry shortly.",
          classification: "TRANSIENT",
          retryable: true,
          details: { errorCategory: category, ...(upstreamStatus ? { upstreamStatus } : {}) },
        }),
      };
    }

    if (
      errCode === "ECONNRESET" ||
      errCode === "ECONNREFUSED" ||
      errCode === "ENOTFOUND" ||
      errCode === "EAI_AGAIN" ||
      errCode === "UND_ERR_SOCKET" ||
      /fetch failed|network|socket hang up|econnreset|enotfound/i.test(message)
    ) {
      const category: ProviderErrorCategory = "NETWORK_FAILURE";
      return {
        category,
        upstreamStatus,
        providerRequestId,
        error: new IntentEngineError({
          statusCode: 503,
          code: INTENT_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
          message: "Network error reaching AI provider.",
          classification: "TRANSIENT",
          retryable: true,
          details: { errorCategory: category },
        }),
      };
    }

    const category: ProviderErrorCategory = "UNKNOWN_PROVIDER_FAILURE";
    return {
      category,
      upstreamStatus,
      providerRequestId,
      error: new IntentEngineError({
        statusCode: 503,
        code: INTENT_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
        message: "AI provider request failed.",
        classification: "TRANSIENT",
        retryable: false,
        details: { errorCategory: category, ...(upstreamStatus ? { upstreamStatus } : {}) },
      }),
    };
  }

  async interpret(
    request: IntentProviderRequest,
    options: IntentProviderOptions,
  ): Promise<IntentProviderResult> {
    if (this.inFlight >= 4) {
      throw new IntentEngineError({
        statusCode: 429,
        code: INTENT_ERROR_CODES.AI_RATE_LIMITED,
        message: "All AI interpretation slots are busy.",
        classification: "TRANSIENT",
        details: { errorCategory: "CONCURRENCY_LIMIT" },
      });
    }
    this.inFlight++;
    try {
      return await this.requestInterpretation(request, options);
    } finally {
      this.inFlight--;
    }
  }

  private emitDiagnostic(
    options: IntentProviderOptions,
    diag: Omit<ProviderAttemptDiagnostic, "provider" | "requestedModel" | "timeoutMs">,
  ): void {
    options.onDiagnostic?.({
      provider: this.providerId,
      requestedModel: this.modelId,
      timeoutMs: options.timeoutMs,
      ...(options.correlationId ? { correlationId: options.correlationId } : {}),
      ...(options.workflowId ? { workflowId: options.workflowId } : {}),
      ...diag,
    });
  }

  private async requestInterpretation(
    request: IntentProviderRequest,
    options: IntentProviderOptions,
  ): Promise<IntentProviderResult> {
    const startMs = Date.now();
    // Bounded to maximum 3 total attempts (1 initial + up to 2 retries).
    const maxAttempts = 1 + Math.min(Math.max(0, options.maxRetries), 2);

    let lastError: IntentEngineError | undefined;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const remainingMs = options.timeoutMs - (Date.now() - startMs);
      if (options.signal?.aborted || remainingMs <= 0) {
        const timeoutErr = new IntentEngineError({
          statusCode: 504,
          code: INTENT_ERROR_CODES.AI_PROVIDER_TIMEOUT,
          message: "AI interpretation deadline exceeded before retry.",
          classification: "TRANSIENT",
          details: {
            errorCategory: "TIMEOUT",
            attempt,
            maxAttempts,
            elapsedMs: Date.now() - startMs,
          },
        });
        this.emitDiagnostic(options, {
          errorCategory: "TIMEOUT",
          retryable: false,
          attempt,
          maxAttempts,
          elapsedMs: Date.now() - startMs,
        });
        throw timeoutErr;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), remainingMs);
      const onExternalAbort = () => controller.abort();
      options.signal?.addEventListener("abort", onExternalAbort, { once: true });

      try {
        options.onProviderCall?.();
        const response = await this.client.models.generateContent({
          model: this.modelId,
          contents: request.userObjective,
          config: {
            systemInstruction: request.systemInstruction,
            responseMimeType: "application/json",
            responseJsonSchema: request.responseJsonSchema,
            temperature: 0,
            maxOutputTokens: options.maxOutputTokens,
            abortSignal: controller.signal,
          },
        });

        if (controller.signal.aborted || Date.now() - startMs >= options.timeoutMs) {
          throw new IntentEngineError({
            statusCode: 504,
            code: INTENT_ERROR_CODES.AI_PROVIDER_TIMEOUT,
            message: "AI interpretation deadline exceeded.",
            classification: "TRANSIENT",
            retryable: true,
            details: { errorCategory: "TIMEOUT" },
          });
        }

        const actualModel = response.modelVersion || this.modelId;
        const providerRequestId = response.responseId || undefined;
        const candidate = response.candidates?.[0];
        const finishReason = candidate?.finishReason ? String(candidate.finishReason) : undefined;
        if (
          response.promptFeedback?.blockReason ||
          finishReason === "SAFETY" ||
          finishReason === "RECITATION" ||
          finishReason === "PROHIBITED_CONTENT"
        ) {
          throw new IntentEngineError({
            statusCode: 422,
            code: INTENT_ERROR_CODES.AI_RESPONSE_BLOCKED,
            message: "AI provider blocked the response.",
            classification: "PERMANENT",
            details: { errorCategory: "SAFETY_BLOCKED", actualModel, providerRequestId },
          });
        }
        if (finishReason !== "STOP") {
          throw new IntentEngineError({
            statusCode: 502,
            code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
            message: "AI provider output was incomplete or terminated unexpectedly.",
            classification: "PERMANENT",
            details: { errorCategory: "OUTPUT_INVALID", actualModel, providerRequestId },
          });
        }

        const rawText = response.text?.trim() ?? "";
        if (!rawText) {
          throw new IntentEngineError({
            statusCode: 502,
            code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
            message: "AI provider returned an empty response.",
            classification: "PERMANENT",
            details: { errorCategory: "OUTPUT_INVALID", actualModel, providerRequestId },
          });
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          throw new IntentEngineError({
            statusCode: 502,
            code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
            message: "AI provider returned invalid JSON.",
            classification: "PERMANENT",
            details: { errorCategory: "OUTPUT_INVALID", actualModel, providerRequestId },
          });
        }

        assertNoDangerousKeys(parsedJson);
        const validated = providerIntentOutputSchema.safeParse(parsedJson);
        if (!validated.success) {
          throw new IntentEngineError({
            statusCode: 502,
            code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
            message: "AI provider output failed strict schema validation.",
            classification: "PERMANENT",
            details: { errorCategory: "OUTPUT_INVALID", actualModel, providerRequestId },
          });
        }

        const elapsedMs = Date.now() - startMs;
        this.emitDiagnostic(options, {
          actualModel,
          upstreamStatus: 200,
          attempt,
          maxAttempts,
          elapsedMs,
          providerRequestId,
        });

        return {
          providerId: this.providerId,
          modelId: this.modelId,
          actualModelId: actualModel,
          attemptCount: attempt,
          ...(providerRequestId ? { providerRequestId } : {}),
          rawText,
          parsed: validated.data,
          finishReason,
          latencyMs: elapsedMs,
          ...(response.usageMetadata
            ? {
                tokenUsage: {
                  ...(response.usageMetadata.promptTokenCount !== undefined
                    ? { promptTokens: response.usageMetadata.promptTokenCount }
                    : {}),
                  ...(response.usageMetadata.candidatesTokenCount !== undefined
                    ? { outputTokens: response.usageMetadata.candidatesTokenCount }
                    : {}),
                  ...(response.usageMetadata.totalTokenCount !== undefined
                    ? { totalTokens: response.usageMetadata.totalTokenCount }
                    : {}),
                },
              }
            : {}),
        };
      } catch (err) {
        const classified = this.classifyAndMapError(err);
        const elapsedMs = Date.now() - startMs;
        lastError = new IntentEngineError({
          statusCode: classified.error.statusCode,
          code: classified.error.code,
          message: classified.error.message,
          classification: classified.error.classification,
          retryable: classified.error.retryable,
          details: {
            ...(classified.error.details ?? {}),
            errorCategory: classified.category,
            ...(classified.upstreamStatus !== undefined
              ? { upstreamStatus: classified.upstreamStatus }
              : {}),
            attempt,
            maxAttempts,
            elapsedMs,
            requestedModel: this.modelId,
            ...(classified.providerRequestId
              ? { providerRequestId: classified.providerRequestId }
              : {}),
          },
        });

        this.emitDiagnostic(options, {
          upstreamStatus: classified.upstreamStatus,
          errorCategory: classified.category,
          ...(classified.rejectedParameter
            ? { rejectedParameter: classified.rejectedParameter }
            : {}),
          retryable: classified.error.retryable,
          attempt,
          maxAttempts,
          elapsedMs,
          providerRequestId: classified.providerRequestId,
        });

        // Do not retry if external caller aborted, error is non-retryable, or attempts exhausted.
        if (options.signal?.aborted || !lastError.retryable || attempt >= maxAttempts) {
          throw lastError;
        }
        const remMs = options.timeoutMs - (Date.now() - startMs);
        const retryAfterMs = getRetryAfterMs(err);
        const expDelayMs = Math.min(BASE_RETRY_DELAY_MS * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
        const jitterMs = Math.floor(Math.random() * MAX_JITTER_MS);
        const delayMs = retryAfterMs ?? expDelayMs + jitterMs;
        if (remMs <= delayMs) throw lastError;
        await waitForRetry(delayMs, options.signal);
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onExternalAbort);
      }
    }

    throw (
      lastError ??
      new IntentEngineError({
        statusCode: 503,
        code: INTENT_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
        message: "AI provider failed.",
        classification: "TRANSIENT",
        details: { errorCategory: "UNKNOWN_PROVIDER_FAILURE" },
      })
    );
  }
}
