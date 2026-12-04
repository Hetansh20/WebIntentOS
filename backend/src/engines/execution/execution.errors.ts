import type { ExecutionOutcome } from "@intentflow/shared";
import { AppError } from "../../errors/app-error.js";

export type ExecutionErrorClassification =
  | "PERMANENT"
  | "TRANSIENT"
  | "AUTHORIZATION"
  | "CONFLICT"
  | "UNKNOWN_OUTCOME";

export class ExecutionError extends AppError {
  public readonly classification: ExecutionErrorClassification;
  public readonly outcome: ExecutionOutcome;

  constructor(params: {
    statusCode: number;
    code: string;
    message: string;
    classification: ExecutionErrorClassification;
    outcome?: ExecutionOutcome;
    details?: Record<string, unknown>;
  }) {
    super(params.statusCode, params.code, params.message, params.details);
    this.name = "ExecutionError";
    this.classification = params.classification;
    this.outcome = params.outcome ?? "NOT_EXECUTED";
  }
}
