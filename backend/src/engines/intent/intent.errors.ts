import type { IntentErrorCode } from "@intentflow/shared";

export type IntentErrorClassification =
  "TRANSIENT" | "PERMANENT" | "AUTHORIZATION" | "VALIDATION" | "CONFIGURATION";

export class IntentEngineError extends Error {
  public readonly statusCode: number;
  public readonly code: IntentErrorCode;
  public readonly classification: IntentErrorClassification;
  public readonly retryable: boolean;
  public readonly details?: Record<string, unknown>;

  constructor(params: {
    statusCode: number;
    code: IntentErrorCode;
    message: string;
    classification: IntentErrorClassification;
    retryable?: boolean;
    details?: Record<string, unknown>;
  }) {
    super(params.message);
    this.name = "IntentEngineError";
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.classification = params.classification;
    this.retryable = params.retryable ?? false;
    this.details = params.details;
  }
}
