import type { ExecutionOutcome, FailureCategory } from "@intentflow/shared";

export interface ClassifyFailureInput {
  errorCode?: string | null;
  errorMessage?: string | null;
  statusCode?: number | null;
  outcomeClassification: ExecutionOutcome | string;
  cancelRequested?: boolean;
}

export function classifyExecutionFailure(input: ClassifyFailureInput): FailureCategory {
  if (input.cancelRequested) {
    return "CANCELLATION";
  }

  const code = (input.errorCode ?? "").toUpperCase();
  const msg = (input.errorMessage ?? "").toLowerCase();
  const status = input.statusCode ?? null;

  if (code.includes("CANCEL")) {
    return "CANCELLATION";
  }
  if (
    code === "ACTION_PERMISSION_DENIED" ||
    code === "AUTH_PERMISSION_DENIED" ||
    code === "AUTH_UNAUTHENTICATED" ||
    code === "AUTH_SESSION_REVOKED" ||
    status === 401 ||
    status === 403
  ) {
    if (code === "ACTION_APPROVAL_REQUIRED" || msg.includes("approval")) {
      return "APPROVAL_MISSING";
    }
    return "AUTHORIZATION_REVOKED";
  }
  if (code === "APPROVAL_EXPIRED" || code === "CONFIRMATION_EXPIRED") {
    return "APPROVAL_EXPIRED";
  }
  if (code === "APPROVAL_REJECTED") {
    return "APPROVAL_REJECTED";
  }
  if (code === "ACTION_APPROVAL_REQUIRED" || code === "APPROVAL_CONFIRMATION_MISSING") {
    return "APPROVAL_MISSING";
  }
  if (
    code === "CONFLICT_STALE_STATE" ||
    code === "APPROVAL_SNAPSHOT_STALE" ||
    msg.includes("diverged from the confirmed preview snapshot")
  ) {
    return "STALE_RESOURCE_SNAPSHOT";
  }
  if (code === "ACTION_INPUT_INVALID" || code === "VALIDATION_ERROR") {
    return "INVALID_ACTION_INPUT";
  }
  if (code === "EXECUTION_BINDING_FAILED" || code === "EXECUTION_PROVENANCE_INVALID") {
    return "MISSING_RUNTIME_BINDING";
  }
  if (code.includes("PLAN_")) {
    return "INVALID_PLAN";
  }
  if (code === "ACTION_TIMEOUT" || msg.includes("timed out") || msg.includes("timeout")) {
    return "ACTION_TIMEOUT";
  }
  if (code === "ACTION_DEPENDENCY_UNAVAILABLE" || status === 503) {
    return "DEPENDENCY_UNAVAILABLE";
  }
  if (
    code === "TRANSIENT_DB_ERROR" ||
    code === "P1001" ||
    code === "P1008" ||
    code === "P2034" ||
    msg.includes("deadlock") ||
    msg.includes("connection") ||
    msg.includes("econnreset")
  ) {
    return code.includes("NETWORK") || msg.includes("econnreset")
      ? "NETWORK_INTERRUPTION"
      : "TRANSIENT_DATABASE_ERROR";
  }
  if (code === "NETWORK_INTERRUPTION" || code === "TRANSIENT_FAILURE") {
    return "NETWORK_INTERRUPTION";
  }
  if (input.outcomeClassification === "COMMITTED_OUTPUT_INVALID") {
    return "OUTPUT_PERSISTENCE_FAILURE";
  }
  if (code === "ACTION_OUTPUT_INVALID") {
    return "INVALID_OUTPUT";
  }
  if (code === "VERIFICATION_MISMATCH") {
    return "BUSINESS_POSTCONDITION_MISMATCH";
  }
  if (code === "VERIFICATION_UNAVAILABLE") {
    return "VERIFICATION_UNAVAILABLE";
  }
  if (input.outcomeClassification === "OUTCOME_UNKNOWN") {
    return "UNKNOWN_TRANSACTION_OUTCOME";
  }
  if (input.outcomeClassification === "FAILED_CONFIRMED_NO_EFFECT") {
    if (msg.includes("rollback")) {
      return "CONFIRMED_TRANSACTION_ROLLBACK";
    }
    return "TRANSIENT_DATABASE_ERROR";
  }
  return "UNKNOWN_TRANSACTION_OUTCOME";
}

export function isTransientFailureCategory(category: FailureCategory): boolean {
  return (
    category === "TRANSIENT_DATABASE_ERROR" ||
    category === "NETWORK_INTERRUPTION" ||
    category === "DEPENDENCY_UNAVAILABLE" ||
    category === "ACTION_TIMEOUT" ||
    category === "CONFIRMED_TRANSACTION_ROLLBACK"
  );
}
