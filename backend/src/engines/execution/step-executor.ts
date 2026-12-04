import {
  EXECUTION_ERROR_CODES,
  type ExecutionOutcome,
  type PlanStep,
} from "@intentflow/shared";
import { ActionRegistryError } from "../action-registry/action-registry.errors.js";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { AppError } from "../../errors/app-error.js";
import type { ExecutionDeadlineController } from "./execution-deadline.js";
import { ExecutionError } from "./execution.errors.js";

export interface StepAttemptRecord {
  attemptNumber: number;
  status: "SUCCEEDED" | "FAILED";
  outcome: ExecutionOutcome;
  resolvedInput: Record<string, unknown>;
  output: Record<string, unknown> | null;
  errorCode: string | null;
  errorCategory: string | null;
  errorMessage: string | null;
  idempotencyKey: string;
  durationMs: number;
}

export interface StepExecutionResult {
  succeeded: boolean;
  finalOutcome: ExecutionOutcome;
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function executePlanStepWithRetries(params: {
  workflowId: string;
  executionId: string;
  planHash: string;
  step: PlanStep;
  resolvedInput: Record<string, unknown>;
  actor: AuthenticatedUser;
  correlationId: string;
  approvalEvidenceId?: string;
  registry: ActionRegistry;
  deadline: ExecutionDeadlineController;
  isCancellationRequested: () => Promise<boolean>;
  onAttemptCompleted: (record: StepAttemptRecord) => Promise<void>;
}): Promise<StepExecutionResult> {
  const { step, registry, deadline } = params;
  const meta = registry.getPublicMetadata(step.actionId);
  const stepIdempotencyKey = `exec:${params.workflowId}:${step.stepId}:${params.planHash.slice(0, 12)}`;
  const maxAttempts = meta.retryPolicy.retryable ? Math.max(1, meta.retryPolicy.maxAttempts) : 1;

  let totalDurationMs = 0;
  let lastOutcome: ExecutionOutcome = "NOT_EXECUTED";
  let lastErrorCode: string | null = null;
  let lastErrorCategory: string | null = null;
  let lastErrorMessage: string | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const cancelled = await params.isCancellationRequested();
    deadline.assertNotExpiredOrCancelled(cancelled);

    const attemptStart = Date.now();
    const res = await registry.executeWithOutcome<Record<string, unknown>>(
      step.actionId,
      params.resolvedInput,
      {
        actor: params.actor,
        correlationId: params.correlationId,
        workflowId: params.workflowId,
        stepId: step.stepId,
        idempotencyKey: stepIdempotencyKey,
        approvalEvidenceId: params.approvalEvidenceId,
        signal: deadline.signal,
      },
    );
    const durationMs = Math.max(0, Date.now() - attemptStart);
    totalDurationMs += durationMs;
    lastOutcome = res.outcome;

    if (res.outcome === "SUCCEEDED" && res.output) {
      await params.onAttemptCompleted({
        attemptNumber: attempt,
        status: "SUCCEEDED",
        outcome: "SUCCEEDED",
        resolvedInput: params.resolvedInput,
        output: res.output,
        errorCode: null,
        errorCategory: null,
        errorMessage: null,
        idempotencyKey: stepIdempotencyKey,
        durationMs,
      });
      return {
        succeeded: true,
        finalOutcome: "SUCCEEDED",
        output: res.output,
        attemptCount: attempt,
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

    await params.onAttemptCompleted({
      attemptNumber: attempt,
      status: "FAILED",
      outcome: res.outcome,
      resolvedInput: params.resolvedInput,
      output: null,
      errorCode: errInfo.code,
      errorCategory: errInfo.category,
      errorMessage: errInfo.message,
      idempotencyKey: stepIdempotencyKey,
      durationMs,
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
    output: null,
    attemptCount: maxAttempts,
    totalDurationMs,
    errorCode: lastErrorCode,
    errorCategory: lastErrorCategory,
    errorMessage: lastErrorMessage,
  };
}
