import type { PlanErrorCode } from "@intentflow/shared";
import { AppError } from "../../errors/app-error.js";

export class PlannerError extends AppError {
  public readonly classification: string;

  constructor(params: {
    statusCode: number;
    code: PlanErrorCode;
    message: string;
    classification: string;
    details?: Record<string, unknown>;
  }) {
    super(params.statusCode, params.code, params.message, params.details);
    this.name = "PlannerError";
    this.classification = params.classification;
  }
}
