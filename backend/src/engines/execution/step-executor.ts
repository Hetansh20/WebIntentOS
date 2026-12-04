import {
  EXECUTION_ERROR_CODES,
  type AttemptLifecycleState,
  type ExecutionOutcome,
  type PlanStep,
} from "@intentflow/shared";
import { AppError } from "../../errors/app-error.js";
import { ActionRegistryError } from "../action-registry/action-registry.errors.js";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import type { ExecutionDeadlineController } from "./execution-deadline.js";
import type {
  AllowedFailureInjectionScenario,
  ControlledFailureInjector,
} from "../recovery/failure-injector.js";
import { ExecutionError } from "./execution.errors.js";

export interface StepAttemptCompletionRecord {
  attemptState: AttemptLifecycleState;
  status: "SUCCEEDED" | "FAILED";
  outcome: ExecutionOutcome;
  completeness: string | null;
  output: Record<string, unknown> | null;
  operationRef: Record<string, unknown> | null;
  errorCode: string | null;
  errorCategory: string | null;
  errorMessage: string | null;
  durationMs: number;
  reconciliationRequired: boolean;
}

export interface StepExecutionResult {
  succeeded: boolean;
  finalOutcome: ExecutionOutcome;
  lastAttemptId: string;
  output: Record<string, unknown> | null;
  attemptCount: number;
  totalDurationMs: number;
  errorCode: string | null;
  errorCategory: string | null;
  errorMessage: string | null;
}

function extractErrorInfo(err: unknown): {
  code: string;
  category: string;
  message: string;
} {
  if (err instanceof ActionRegistryError) {
    return {
      code: err.actionCode,
      category: err.classification,
      message: err.message,
    };
  }
  if (err instanceof AppError) {
    return {
      code: err.code,
      category: err.statusCode >= 500 ? "INTERNAL" : "BUSINESS",
      message: err.message,
    };
  }
  if (err instanceof Error) {
    return {
      code: EXECUTION_ERROR_CODES.EXECUTION_STEP_FAILED,
      category: "INTERNAL",
      message: err.message,
    };
  }
  return {
    code: EXECUTION_ERROR_CODES.EXECUTION_STEP_FAILED,
    category: "INTERNAL",
    message: "Unknown step execution error.",
  };
}

function extractOperationRef(
  output: Record<string, unknown> | undefined,
): Record<string, unknown> | null {
  if (!output) return null;
  const ref: Record<string, unknown> = {};
  if (typeof output.reportId === "string") {
    ref.reportId = output.reportId;
  }
  if (typeof output.confirmationId === "string") {
    ref.confirmationId = output.confirmationId;
  }
  if (
    output.preview &&
    typeof output.preview === "object" &&
    !Array.isArray(output.preview) &&
    typeof (output.preview as Record<string, unknown>).confirmationId === "string"
  ) {
    ref.confirmationId = (output.preview as Record<string, unknown>).confirmationId;
  }
  return Object.keys(ref).length > 0 ? ref : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function executePlanStepWithRetries(params: {
  workflowId: string;
  executionId: string;
  claimToken: string;
  workflowStepId: string;
  planHash: string;
  planVersion: number;
  step: PlanStep;
  resolvedInput: Record<string, unknown>;
  actor: AuthenticatedUser;
  correlationId: string;
  approvalEvidenceId?: string;
  registry: ActionRegistry;
  deadline: ExecutionDeadlineController;
  isCancellationRequested: () => Promise<boolean>;
  onAttemptReserved: (input: {
    attemptNumber: number;
    idempotencyKey: string;
    resolvedInput: Record<string, unknown>;
  }) => Promise<{ attemptId: string }>;
  onAttemptInvocationStarted: (attemptId: string) => Promise<void>;
  onAttemptCompleted: (attemptId: string, record: StepAttemptCompletionRecord) => Promise<void>;
  onMarkReconciliationRequired: (attemptId: string, message: string) => Promise<void>;
  deriveCompleteness?: (actionId: string, output: Record<string, unknown>) => string;
  failureInjector?: ControlledFailureInjector;
  simulateFailure?: AllowedFailureInjectionScenario;
}): Promise<StepExecutionResult> {
  const { step, registry, deadline } = params;
  const meta = registry.getPublicMetadata(step.actionId);
  const stepIdempotencyKey = `exec:${params.workflowId}:${step.stepId}:${params.planHash.slice(0, 12)}`;
  const maxAttempts = meta.retryPolicy.retryable ? Math.max(1, meta.retryPolicy.maxAttempts) : 1;

  let totalDurationMs = 0;
  let lastOutcome: ExecutionOutcome = "NOT_EXECUTED";
  let lastAttemptId = "";
  let actualAttempts = 0;
  let lastErrorCode: string | null = null;
  let lastErrorCategory: string | null = null;
  let lastErrorMessage: string | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const cancelled = await params.isCancellationRequested();
    deadline.assertNotExpiredOrCancelled(cancelled);

    // 1. Durable pre-invocation attempt reservation
    const { attemptId } = await params.onAttemptReserved({
      attemptNumber: attempt,
      idempotencyKey: stepIdempotencyKey,
      resolvedInput: params.resolvedInput,
    });
    lastAttemptId = attemptId;
    actualAttempts = attempt;

    // 2. Transition attempt to INVOCATION_STARTED (outcome defaults to OUTCOME_UNKNOWN while in-flight)
    await params.onAttemptInvocationStarted(attemptId);

    const attemptStart = Date.now();
    const injected = params.failureInjector?.shouldInjectBeforeExecution({
      scenario: params.simulateFailure,
      actionId: step.actionId,
      attemptNumber: attempt,
      actorRole: params.actor.role,
      operationKey: `${params.executionId}:${step.stepId}`,
    });
    const res = injected?.inject
      ? { outcome: "FAILED_CONFIRMED_NO_EFFECT" as const, error: injected.error }
      : await registry.executeWithOutcome<Record<string, unknown>>(
          step.actionId,
          params.resolvedInput,
          {
            actor: params.actor,
            correlationId: params.correlationId,
            workflowId: params.workflowId,
            executionId: params.executionId,
            claimToken: params.claimToken,
            planHash: params.planHash,
            planVersion: params.planVersion,
            stepId: step.stepId,
            workflowStepId: params.workflowStepId,
            attemptId,
            idempotencyKey: stepIdempotencyKey,
            approvalEvidenceId: params.approvalEvidenceId,
            signal: deadline.signal,
          },
        );
    const durationMs = Math.max(0, Date.now() - attemptStart);
    totalDurationMs += durationMs;
    lastOutcome = res.outcome;

    if (res.outcome === "SUCCEEDED" && res.output) {
      const operationRef = extractOperationRef(res.output);
      const completeness = params.deriveCompleteness
        ? params.deriveCompleteness(step.actionId, res.output)
        : "INCOMPLETE_OR_UNKNOWN";
      try {
        await params.onAttemptCompleted(attemptId, {
          attemptState: "RESULT_VALIDATED",
          status: "SUCCEEDED",
          outcome: "SUCCEEDED",
          completeness,
          output: res.output,
          operationRef,
          errorCode: null,
          errorCategory: null,
          errorMessage: null,
          durationMs,
          reconciliationRequired: false,
        });
      } catch (persistErr) {
        // Handler succeeded, but persistence of result failed! Never label NOT_EXECUTED or retry!
        const msg =
          persistErr instanceof Error ? persistErr.message : "Failed to persist step output.";
        await params.onMarkReconciliationRequired(attemptId, msg).catch(() => undefined);
        throw new ExecutionError({
          statusCode: 500,
          code: EXECUTION_ERROR_CODES.EXECUTION_OUTCOME_UNKNOWN,
          message: `Action '${step.actionId}' succeeded, but result persistence failed; reconciliation required.`,
          classification: "UNKNOWN_OUTCOME",
          outcome: "OUTCOME_UNKNOWN",
          details: { attemptId, operationRef },
        });
      }

      return {
        succeeded: true,
        finalOutcome: "SUCCEEDED",
        lastAttemptId: attemptId,
        output: res.output,
        attemptCount: actualAttempts,
        totalDurationMs,
        errorCode: null,
        errorCategory: null,
        errorMessage: null,
      };
    }

    const errInfo = extractErrorInfo(res.error);
    lastErrorCode = errInfo.code;
    lastErrorCategory = errInfo.category;
    lastErrorMessage = errInfo.message;

    const attemptState: AttemptLifecycleState =
      res.outcome === "COMMITTED_OUTPUT_INVALID"
        ? "HANDLER_RETURNED"
        : res.outcome === "OUTCOME_UNKNOWN"
          ? "OUTCOME_UNRESOLVED"
          : "RESULT_VALIDATED";

    await params.onAttemptCompleted(attemptId, {
      attemptState,
      status: "FAILED",
      outcome: res.outcome,
      completeness: null,
      output: null,
      operationRef: null,
      errorCode: errInfo.code,
      errorCategory: errInfo.category,
      errorMessage: errInfo.message,
      durationMs,
      reconciliationRequired:
        res.outcome === "OUTCOME_UNKNOWN" || res.outcome === "COMMITTED_OUTPUT_INVALID",
    });

    // Retry ONLY when outcome is strictly FAILED_CONFIRMED_NO_EFFECT and policy permits
    const canRetry =
      meta.retryPolicy.retryable &&
      attempt < maxAttempts &&
      res.outcome === "FAILED_CONFIRMED_NO_EFFECT" &&
      (meta.retryPolicy.retryableErrorCodes.length === 0 ||
        meta.retryPolicy.retryableErrorCodes.includes(errInfo.code));

    if (!canRetry) {
      break;
    }

    const backoffMs =
      meta.retryPolicy.backoffStrategy === "EXPONENTIAL"
        ? meta.retryPolicy.backoffMs * Math.pow(2, attempt - 1)
        : meta.retryPolicy.backoffMs;

    if (backoffMs > 0 && deadline.remainingMs() > backoffMs) {
      await sleep(backoffMs);
    } else if (deadline.remainingMs() <= backoffMs) {
      throw new ExecutionError({
        statusCode: 504,
        code: EXECUTION_ERROR_CODES.EXECUTION_TIMEOUT,
        message: "Insufficient deadline budget remaining for step retry.",
        classification: "TRANSIENT",
        outcome: "FAILED_CONFIRMED_NO_EFFECT",
      });
    }
  }

  return {
    succeeded: false,
    finalOutcome: lastOutcome,
    lastAttemptId,
    output: null,
    attemptCount: actualAttempts,
    totalDurationMs,
    errorCode: lastErrorCode,
    errorCategory: lastErrorCategory,
    errorMessage: lastErrorMessage,
  };
}
