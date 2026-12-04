import {
  ACTION_ERROR_CODES,
  type ActionErrorCode,
  type ExecutionOutcome,
} from "@intentflow/shared";
import { AppError } from "../../errors/app-error.js";

export type ActionErrorClassification =
  "PERMANENT" | "TRANSIENT" | "AUTHORIZATION" | "CONFLICT" | "UNKNOWN_OUTCOME";

export class ActionRegistryError extends AppError {
  public readonly actionCode: ActionErrorCode;
  public readonly classification: ActionErrorClassification;
  public readonly retryable: boolean;
  public readonly executionOutcome: ExecutionOutcome;

  constructor(params: {
    statusCode: number;
    code: ActionErrorCode;
    message: string;
    classification: ActionErrorClassification;
    retryable?: boolean;
    executionOutcome?: ExecutionOutcome;
    details?: Record<string, unknown>;
  }) {
    super(params.statusCode, params.code, params.message, params.details);
    this.name = "ActionRegistryError";
    this.actionCode = params.code;
    this.classification = params.classification;
    this.retryable = params.retryable ?? false;
    this.executionOutcome =
      params.executionOutcome ??
      (params.classification === "UNKNOWN_OUTCOME"
        ? "OUTCOME_UNKNOWN"
        : params.code === ACTION_ERROR_CODES.ACTION_OUTPUT_INVALID
          ? "COMMITTED_OUTPUT_INVALID"
          : "FAILED_CONFIRMED_NO_EFFECT");
  }
}

export function isActionRegistryError(err: unknown): err is ActionRegistryError {
  return err instanceof ActionRegistryError;
}

export { ACTION_ERROR_CODES };
