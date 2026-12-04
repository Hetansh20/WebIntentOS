import { AppError } from "../../errors/app-error.js";

export class VerificationError extends AppError {
  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(statusCode, code, message, { details });
    this.name = "VerificationError";
  }
}
