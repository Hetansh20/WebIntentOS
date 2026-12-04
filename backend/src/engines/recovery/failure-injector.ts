import type { FailureInjectionEnvConfig } from "../../config/env.js";
import { AppError } from "../../errors/app-error.js";

export type AllowedFailureInjectionScenario = "REPORT_TRANSIENT_PRE_WRITE" | "READ_TRANSIENT_ONCE";

export interface FailureInjectionPolicy {
  isEnabled(): boolean;
  shouldInjectBeforeExecution(params: {
    scenario?: AllowedFailureInjectionScenario;
    actionId: string;
    attemptNumber: number;
    actorRole: string;
  }): { inject: boolean; error?: AppError };
}

export class ControlledFailureInjector implements FailureInjectionPolicy {
  private readonly enabled: boolean;
  private readonly consumedKeys = new Set<string>();

  constructor(config: FailureInjectionEnvConfig) {
    this.enabled = config.enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  shouldInjectBeforeExecution(params: {
    scenario?: AllowedFailureInjectionScenario;
    actionId: string;
    attemptNumber: number;
    actorRole: string;
    operationKey?: string;
  }): { inject: boolean; error?: AppError } {
    if (!this.enabled || !params.scenario) {
      return { inject: false };
    }
    if (params.actorRole !== "ADMIN") {
      return { inject: false };
    }
    if (params.attemptNumber !== 1) {
      return { inject: false };
    }
    const dedupeKey = `${params.scenario}:${params.actionId}:${params.operationKey ?? "default"}`;
    if (this.consumedKeys.has(dedupeKey)) {
      return { inject: false };
    }

    if (
      params.scenario === "REPORT_TRANSIENT_PRE_WRITE" &&
      params.actionId === "reports.generate"
    ) {
      this.consumedKeys.add(dedupeKey);
      return {
        inject: true,
        error: new AppError(
          503,
          "TRANSIENT_DB_ERROR",
          "Controlled pre-write transient failure injected on reports.generate attempt #1.",
          {
            details: { rollbackConfirmed: true, injectedScenario: params.scenario },
          },
        ),
      };
    }

    if (
      params.scenario === "READ_TRANSIENT_ONCE" &&
      (params.actionId === "payments.search" || params.actionId === "payments.analyze_failures")
    ) {
      this.consumedKeys.add(dedupeKey);
      return {
        inject: true,
        error: new AppError(
          503,
          "NETWORK_INTERRUPTION",
          `Controlled transient failure injected on ${params.actionId} attempt #1.`,
          {
            details: { rollbackConfirmed: true, injectedScenario: params.scenario },
          },
        ),
      };
    }

    return { inject: false };
  }
}
