import { EXECUTION_ERROR_CODES } from "@intentflow/shared";
import type { WorkflowStatus } from "../../generated/prisma/client.js";
import { ExecutionError } from "./execution.errors.js";

const ALLOWED_EXECUTION_TRANSITIONS: Partial<Record<WorkflowStatus, readonly WorkflowStatus[]>> = {
  VALIDATING: ["EXECUTING"],
  AWAITING_APPROVAL: ["EXECUTING", "CANCELLED"],
  EXECUTING: ["AWAITING_APPROVAL", "VERIFYING", "FAILED", "BLOCKED", "CANCELLED"],
};

export function canTransitionWorkflowInExecution(
  from: WorkflowStatus,
  to: WorkflowStatus,
): boolean {
  const allowed = ALLOWED_EXECUTION_TRANSITIONS[from];
  return allowed ? allowed.includes(to) : false;
}

export function assertValidExecutionTransition(from: WorkflowStatus, to: WorkflowStatus): void {
  if (!canTransitionWorkflowInExecution(from, to)) {
    throw new ExecutionError({
      statusCode: 409,
      code: EXECUTION_ERROR_CODES.EXECUTION_INVALID_STATE,
      message: `Illegal workflow execution state transition '${from}' -> '${to}'.`,
      classification: "CONFLICT",
      outcome: "NOT_EXECUTED",
    });
  }
}
