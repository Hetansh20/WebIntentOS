import { EXECUTION_ERROR_CODES } from "@intentflow/shared";
import { ExecutionError } from "./execution.errors.js";

export interface ExecutionDeadlineController {
  readonly deadlineAt: Date;
  readonly signal: AbortSignal;
  remainingMs(): number;
  isExpired(): boolean;
  assertNotExpiredOrCancelled(isCancelled?: boolean): void;
  dispose(): void;
}

export function createExecutionDeadlineController(params: {
  deadlineMs: number;
  parentSignal?: AbortSignal;
}): ExecutionDeadlineController {
  const deadlineAt = new Date(Date.now() + params.deadlineMs);
  const controller = new AbortController();

  const onParentAbort = () => {
    controller.abort(params.parentSignal?.reason ?? new Error("PARENT_ABORTED"));
  };
  if (params.parentSignal) {
    if (params.parentSignal.aborted) {
      onParentAbort();
    } else {
      params.parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    controller.abort(new Error("EXECUTION_DEADLINE_EXCEEDED"));
  }, params.deadlineMs);

  return {
    deadlineAt,
    signal: controller.signal,
    remainingMs: () => Math.max(0, deadlineAt.getTime() - Date.now()),
    isExpired: () => Date.now() >= deadlineAt.getTime() || controller.signal.aborted,
    assertNotExpiredOrCancelled(isCancelled = false) {
      if (isCancelled) {
        throw new ExecutionError({
          statusCode: 409,
          code: EXECUTION_ERROR_CODES.EXECUTION_CANCELLED,
          message: "Workflow execution was cancelled.",
          classification: "CONFLICT",
          outcome: "NOT_EXECUTED",
        });
      }
      if (Date.now() >= deadlineAt.getTime() || controller.signal.aborted) {
        throw new ExecutionError({
          statusCode: 504,
          code: EXECUTION_ERROR_CODES.EXECUTION_TIMEOUT,
          message: "Workflow execution deadline exceeded.",
          classification: "TRANSIENT",
          outcome: "NOT_EXECUTED",
        });
      }
    },
    dispose() {
      clearTimeout(timer);
      if (params.parentSignal) {
        params.parentSignal.removeEventListener("abort", onParentAbort);
      }
    },
  };
}
