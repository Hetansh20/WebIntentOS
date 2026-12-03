import { ACTION_ERROR_CODES, type ActionErrorCode } from "@intentflow/shared";
import { AppError } from "../../errors/app-error.js";

export type ActionErrorClassification =
  "PERMANENT" | "TRANSIENT" | "AUTHORIZATION" | "CONFLICT" | "UNKNOWN_OUTCOME";

export class ActionRegistryError extends AppError {
  public readonly actionCode: ActionErrorCode;
  public readonly classification: ActionErrorClassification;
  public readonly retryable: boolean;

  constructor(params: {
    statusCode: number;
    code: ActionErrorCode;
    message: string;
    classification: ActionErrorClassification;
    retryable?: boolean;
    details?: Record<string, unknown>;
  }) {
    super(params.statusCode, params.code, params.message, params.details);
    this.name = "ActionRegistryError";
    this.actionCode = params.code;
    this.classification = params.classification;
    this.retryable = params.retryable ?? false;
  }
}

export function isActionRegistryError(err: unknown): err is ActionRegistryError {
  return err instanceof ActionRegistryError;
}

export { ACTION_ERROR_CODES };
