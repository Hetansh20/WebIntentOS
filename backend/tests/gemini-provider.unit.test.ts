import { describe, expect, it, vi } from "vitest";
import { INTENT_ERROR_CODES } from "@intentflow/shared";
import {
  GeminiIntentProvider,
  redactProviderSecret,
} from "../src/engines/intent/providers/gemini.provider.js";
import type { ProviderAttemptDiagnostic } from "../src/engines/intent/providers/intent-provider.js";
import { IntentEngineError } from "../src/engines/intent/intent.errors.js";

const VALID_PROVIDER_PAYLOAD = {
  schemaVersion: "1.0",
  objectiveType: "SALES_COMPARISON",
  entity: "SALES",
  subObjectives: [],
  parameters: {
    comparisonPeriodA: { kind: "YEAR_MONTH", year: 2026, month: 10 },
    comparisonPeriodB: { kind: "YEAR_MONTH", year: 2026, month: 11 },
    topLimit: 5,
  },
  requestedOutputs: ["SALES_PERIOD_COMPARISON", "TOP_PRODUCTS"],
  missingParameters: [],
  ambiguities: [],
};

function stubGenerateContent(
  provider: GeminiIntentProvider,
  impl: (...args: unknown[]) => Promise<unknown>,
) {
  const spy = vi.fn(impl);
  (provider as unknown as { client: { models: { generateContent: typeof spy } } }).client = {
    models: { generateContent: spy },
  };
  return spy;
}

describe("Phase 16-C GeminiIntentProvider Diagnostics, Retries & Compatibility (IF-122..IF-127)", () => {
  it("retries transient 503 overload up to 3 total attempts and succeeds on attempt 3", async () => {
    const provider = new GeminiIntentProvider({
      apiKey: "AIzaFakeTestKey1234567890",
      modelId: "gemini-2.5-flash",
    });
    const diagnostics: ProviderAttemptDiagnostic[] = [];
    const spy = stubGenerateContent(provider, async () => ({}));

    spy
      .mockRejectedValueOnce(Object.assign(new Error("Model overloaded"), { status: 503 }))
      .mockRejectedValueOnce(Object.assign(new Error("Still busy"), { status: 503 }))
      .mockResolvedValueOnce({
        modelVersion: "gemini-2.5-flash-001",
        responseId: "resp-ok-3",
        candidates: [{ finishReason: "STOP" }],
        text: JSON.stringify(VALID_PROVIDER_PAYLOAD),
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 },
      });

    const result = await provider.interpret(
      {
        systemInstruction: "System",
        userObjective: "Compare sales",
        responseJsonSchema: {},
      },
      {
        timeoutMs: 15_000,
        maxOutputTokens: 1024,
        maxRetries: 2,
        correlationId: "corr-retry-3",
        workflowId: "wf-retry-3",
        onDiagnostic: (d) => diagnostics.push(d),
      },
    );

    expect(spy).toHaveBeenCalledTimes(3);
    expect(result.attemptCount).toBe(3);
    expect(result.actualModelId).toBe("gemini-2.5-flash-001");
    expect(result.providerRequestId).toBe("resp-ok-3");
    expect(diagnostics).toHaveLength(3);
    expect(diagnostics[0]?.errorCategory).toBe("PROVIDER_OVERLOAD");
    expect(diagnostics[0]?.retryable).toBe(true);
    expect(diagnostics[2]?.upstreamStatus).toBe(200);
    // Verify thinkingConfig is not automatically injected (provider-default thinking)
    const callArg = spy.mock.calls[0]?.[0] as {
      config?: { thinkingConfig?: { thinkingBudget?: number } };
    };
    expect(callArg?.config?.thinkingConfig).toBeUndefined();
  });

  it("exhausts bounded 3 attempts on persistent 503 and exposes structured diagnostics", async () => {
    const provider = new GeminiIntentProvider({
      apiKey: "AIzaFakeTestKey1234567890",
      modelId: "gemini-2.5-flash",
    });
    const spy = stubGenerateContent(provider, async () => {
      throw Object.assign(new Error("Service unavailable"), { status: 503 });
    });

    await expect(
      provider.interpret(
        { systemInstruction: "Sys", userObjective: "Sales", responseJsonSchema: {} },
        { timeoutMs: 15_000, maxOutputTokens: 1024, maxRetries: 2 },
      ),
    ).rejects.toMatchObject({
      code: INTENT_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
      statusCode: 503,
      details: expect.objectContaining({
        errorCategory: "PROVIDER_OVERLOAD",
        upstreamStatus: 503,
        attempt: 3,
        maxAttempts: 3,
        requestedModel: "gemini-2.5-flash",
      }),
    });
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it.each([
    {
      label: "401 invalid API key",
      err: Object.assign(new Error("API key not valid: AIzaSecretKey999999999"), { status: 401 }),
      expectedCode: INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED,
      expectedCategory: "INVALID_API_KEY",
    },
    {
      label: "403 permission denied",
      err: Object.assign(new Error("Permission denied"), { status: 403 }),
      expectedCode: INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED,
      expectedCategory: "PERMISSION_DENIED",
    },
    {
      label: "404 invalid model",
      err: Object.assign(new Error("Model not found"), { status: 404 }),
      expectedCode: INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED,
      expectedCategory: "INVALID_MODEL",
    },
    {
      label: "400 invalid schema",
      err: Object.assign(new Error("Invalid response_schema additionalProperties"), {
        status: 400,
      }),
      expectedCode: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
      expectedCategory: "INVALID_SCHEMA",
    },
    {
      label: "400 rejected thinkingConfig",
      err: Object.assign(new Error("thinkingBudget is not supported by this model"), {
        status: 400,
      }),
      expectedCode: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
      expectedCategory: "INVALID_REQUEST",
    },
    {
      label: "429 quota exhausted",
      err: Object.assign(new Error("You exceeded your current quota"), { status: 429 }),
      expectedCode: INTENT_ERROR_CODES.AI_QUOTA_EXCEEDED,
      expectedCategory: "QUOTA_EXHAUSTED",
    },
  ])("does not retry permanent error ($label)", async ({ err, expectedCode, expectedCategory }) => {
    const provider = new GeminiIntentProvider({
      apiKey: "AIzaFakeTestKey1234567890",
      modelId: "gemini-2.5-flash",
    });
    const diagnostics: ProviderAttemptDiagnostic[] = [];
    const spy = stubGenerateContent(provider, async () => {
      throw err;
    });

    let caught: unknown;
    try {
      await provider.interpret(
        { systemInstruction: "Sys", userObjective: "Sales", responseJsonSchema: {} },
        {
          timeoutMs: 10_000,
          maxOutputTokens: 1024,
          maxRetries: 2,
          onDiagnostic: (d) => diagnostics.push(d),
        },
      );
    } catch (e) {
      caught = e;
    }

    expect(spy).toHaveBeenCalledTimes(1);
    expect(caught).toBeInstanceOf(IntentEngineError);
    expect((caught as IntentEngineError).code).toBe(expectedCode);
    expect((caught as IntentEngineError).details?.errorCategory).toBe(expectedCategory);
    expect(JSON.stringify(diagnostics)).not.toContain("AIzaSecretKey");
  });

  it("retries transient timeout when deadline permits and stops when overall budget is exhausted", async () => {
    const provider = new GeminiIntentProvider({
      apiKey: "AIzaFakeTestKey1234567890",
      modelId: "gemini-2.5-flash",
    });
    const spy = stubGenerateContent(provider, async () => ({}));

    const abortErr = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    spy.mockRejectedValueOnce(abortErr).mockResolvedValueOnce({
      modelVersion: "gemini-2.5-flash",
      candidates: [{ finishReason: "STOP" }],
      text: JSON.stringify(VALID_PROVIDER_PAYLOAD),
    });

    const okResult = await provider.interpret(
      { systemInstruction: "Sys", userObjective: "Sales", responseJsonSchema: {} },
      { timeoutMs: 10_000, maxOutputTokens: 1024, maxRetries: 2 },
    );
    expect(spy).toHaveBeenCalledTimes(2);
    expect(okResult.attemptCount).toBe(2);

    // Tight budget (200ms) with retry-after 1000ms must not exceed budget
    const spy2 = stubGenerateContent(provider, async () => {
      throw Object.assign(new Error("Rate limited"), {
        status: 429,
        headers: new Headers({ "retry-after": "2" }),
      });
    });
    await expect(
      provider.interpret(
        { systemInstruction: "Sys", userObjective: "Sales", responseJsonSchema: {} },
        { timeoutMs: 200, maxOutputTokens: 1024, maxRetries: 2 },
      ),
    ).rejects.toMatchObject({ code: INTENT_ERROR_CODES.AI_RATE_LIMITED });
    expect(spy2).toHaveBeenCalledTimes(1);
  });

  it("stops immediately on external AbortSignal cancellation without retrying", async () => {
    const provider = new GeminiIntentProvider({
      apiKey: "AIzaFakeTestKey1234567890",
      modelId: "gemini-2.5-flash",
    });
    const ac = new AbortController();
    const spy = stubGenerateContent(provider, async () => {
      ac.abort();
      throw Object.assign(new Error("Aborted"), { name: "AbortError" });
    });

    await expect(
      provider.interpret(
        { systemInstruction: "Sys", userObjective: "Sales", responseJsonSchema: {} },
        { timeoutMs: 10_000, maxOutputTokens: 1024, maxRetries: 2, signal: ac.signal },
      ),
    ).rejects.toMatchObject({ code: INTENT_ERROR_CODES.AI_PROVIDER_TIMEOUT });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid JSON or safety-blocked output without retrying", async () => {
    const provider = new GeminiIntentProvider({
      apiKey: "AIzaFakeTestKey1234567890",
      modelId: "gemini-2.5-flash",
    });
    const spy = stubGenerateContent(provider, async () => ({
      candidates: [{ finishReason: "STOP" }],
      text: "{ invalid json",
    }));

    await expect(
      provider.interpret(
        { systemInstruction: "Sys", userObjective: "Sales", responseJsonSchema: {} },
        { timeoutMs: 10_000, maxOutputTokens: 1024, maxRetries: 2 },
      ),
    ).rejects.toMatchObject({
      code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
      details: expect.objectContaining({ errorCategory: "OUTPUT_INVALID" }),
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("redacts API keys, Bearer tokens, and database URLs from diagnostic text", () => {
    const raw =
      "Failed with key AIzaSyAbcdef1234567890 and Bearer my.jwt.token on postgresql://user:pass@host/db";
    const redacted = redactProviderSecret(raw);
    expect(redacted).not.toContain("AIzaSyAbcdef");
    expect(redacted).not.toContain("my.jwt.token");
    expect(redacted).not.toContain("user:pass@host");
    expect(redacted).toContain("[REDACTED_API_KEY]");
    expect(redacted).toContain("[REDACTED_DATABASE_URL]");
  });
});
