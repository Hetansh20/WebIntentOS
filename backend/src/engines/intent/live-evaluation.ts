import type { IntentProvider, IntentProviderResult } from "./providers/intent-provider.js";
import type { EvaluationCase } from "./evaluation.js";
import { IntentEngineError } from "./intent.errors.js";

export function observeLiveProvider(provider: IntentProvider) {
  const metrics = { calls: 0, last: null as IntentProviderResult | null };
  const observed: IntentProvider = {
    providerId: provider.providerId,
    modelId: provider.modelId,
    async interpret(request, options) {
      metrics.last = null;
      const response = await provider.interpret(request, {
        ...options,
        maxRetries: 0,
        onProviderCall: () => {
          metrics.calls++;
        },
      });
      metrics.last = response;
      return response;
    },
  };
  return { provider: observed, metrics };
}

export async function runLiveCases(params: {
  mode: "provider-only" | "authenticated-api";
  model: string;
  cases: EvaluationCase[];
  metrics: ReturnType<typeof observeLiveProvider>["metrics"];
  execute: (testCase: EvaluationCase) => Promise<{ status: string; failures: string[] }>;
}) {
  const results = [];
  for (const row of params.cases) {
    const previousCalls = params.metrics.calls;
    params.metrics.last = null;
    const start = performance.now();
    let status = "ERROR";
    let failures: string[];
    try {
      const observation = await params.execute(row);
      status = observation.status;
      failures = observation.failures;
    } catch (error) {
      failures = [error instanceof IntentEngineError ? error.code : "Evaluation lifecycle failed"];
    }
    const response = readLastResponse(params.metrics);
    const calls = params.metrics.calls - previousCalls;
    if (calls !== 1) failures.push("Expected exactly one SDK request");
    results.push({
      id: row.id,
      expectedType: row.expectedObjectiveType,
      observedType: response?.parsed.objectiveType ?? null,
      expectedStatus: row.expectedStatus,
      observedStatus: status,
      passed: failures.length === 0,
      failures,
      calls,
      elapsedMs: Math.round(performance.now() - start),
      latencyMs: response?.latencyMs ?? null,
      tokenUsage: response?.tokenUsage ?? null,
    });
  }
  const passed = results.filter((row) => row.passed).length;
  return {
    mode: params.mode,
    verified: results.length > 0 && passed === results.length,
    model: params.model,
    providerCalls: params.metrics.calls,
    passed,
    failed: results.length - passed,
    results,
  };
}

function readLastResponse(metrics: { last: IntentProviderResult | null }) {
  return metrics.last;
}
