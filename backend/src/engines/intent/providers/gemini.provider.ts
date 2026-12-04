import { GoogleGenAI } from "@google/genai";
import { INTENT_ERROR_CODES, providerIntentOutputSchema } from "@intentflow/shared";
import { IntentEngineError } from "../intent.errors.js";
import type {
  IntentProvider,
  IntentProviderOptions,
  IntentProviderRequest,
  IntentProviderResult,
} from "./intent-provider.js";

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function assertNoDangerousKeys(obj: unknown, depth = 0): void {
  if (depth > 12) {
    throw new IntentEngineError({
      statusCode: 502,
      code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
      message: "Provider response exceeded maximum nesting depth.",
      classification: "PERMANENT",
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
      });
    }
    this.modelId = params.modelId;
    this.client = new GoogleGenAI({
      apiKey: params.apiKey,
      httpOptions: { retryOptions: { attempts: 1 } },
    });
  }

  private mapProviderError(err: unknown): IntentEngineError {
    if (err instanceof IntentEngineError) return err;

    const status =
      (err as { status?: number; statusCode?: number })?.status ??
      (err as { statusCode?: number })?.statusCode;
    const message = err instanceof Error ? err.message : "Unknown Gemini provider failure.";

    if (
      (err instanceof Error && err.name === "AbortError") ||
      /abort|timeout|timed out/i.test(message)
    ) {
      return new IntentEngineError({
        statusCode: 504,
        code: INTENT_ERROR_CODES.AI_PROVIDER_TIMEOUT,
        message: "AI intent interpretation timed out.",
        classification: "TRANSIENT",
        retryable: true,
      });
    }
    if (status === 401 || status === 403 || /api key|permission|unauthorized/i.test(message)) {
      return new IntentEngineError({
        statusCode: 503,
        code: INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED,
        message: "AI provider credentials or permissions are invalid.",
        classification: "CONFIGURATION",
        retryable: false,
      });
    }
    if (status === 429) {
      if (/quota|billing|exhausted/i.test(message)) {
        return new IntentEngineError({
          statusCode: 429,
          code: INTENT_ERROR_CODES.AI_QUOTA_EXCEEDED,
          message: "AI provider quota has been exceeded.",
          classification: "PERMANENT",
          retryable: false,
        });
      }
      return new IntentEngineError({
        statusCode: 429,
        code: INTENT_ERROR_CODES.AI_RATE_LIMITED,
        message: "AI provider rate limit reached. Please retry shortly.",
        classification: "TRANSIENT",
        retryable: true,
      });
    }
    if (status !== undefined && status >= 500) {
      return new IntentEngineError({
        statusCode: 503,
        code: INTENT_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
        message: "AI provider is temporarily unavailable.",
        classification: "TRANSIENT",
        retryable: true,
      });
    }

    return new IntentEngineError({
      statusCode: 503,
      code: INTENT_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
      message: "AI provider request failed.",
      classification: "TRANSIENT",
      retryable: false,
    });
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
      });
    }
    this.inFlight++;
    try {
      return await this.requestInterpretation(request, options);
    } finally {
      this.inFlight--;
    }
  }

  private async requestInterpretation(
    request: IntentProviderRequest,
    options: IntentProviderOptions,
  ): Promise<IntentProviderResult> {
    const startMs = Date.now();
    const maxAttempts = 1 + Math.min(Math.max(0, options.maxRetries), 1);

    let lastError: IntentEngineError | undefined;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const remainingMs = options.timeoutMs - (Date.now() - startMs);
      if (options.signal?.aborted || remainingMs <= 0) {
        throw new IntentEngineError({
          statusCode: 504,
          code: INTENT_ERROR_CODES.AI_PROVIDER_TIMEOUT,
          message: "AI interpretation deadline exceeded before retry.",
          classification: "TRANSIENT",
        });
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
          });
        }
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
          });
        }
        if (finishReason !== "STOP") {
          throw new IntentEngineError({
            statusCode: 502,
            code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
            message: "AI provider output was incomplete or terminated unexpectedly.",
            classification: "PERMANENT",
          });
        }

        const rawText = response.text?.trim() ?? "";
        if (!rawText) {
          throw new IntentEngineError({
            statusCode: 502,
            code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
            message: "AI provider returned an empty response.",
            classification: "PERMANENT",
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
          });
        }

        return {
          providerId: this.providerId,
          modelId: this.modelId,
          rawText,
          parsed: validated.data,
          finishReason,
          latencyMs: Date.now() - startMs,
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
        lastError = this.mapProviderError(err);
        if (!lastError.retryable || attempt >= maxAttempts) {
          throw lastError;
        }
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
      })
    );
  }
}
