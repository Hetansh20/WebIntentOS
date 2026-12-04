import type {
  ActionSideEffect,
  ExecutionOutcome,
  FailureCategory,
  PublicActionMetadata,
  RecoveryDecisionDto,
} from "@intentflow/shared";
import { isTransientFailureCategory } from "./failure-classifier.js";
import {
  computeBoundedBackoffMs,
  hasRemainingRetryBudget,
  resolveEffectiveMaxAttempts,
} from "./retry-policy.js";

export interface RecoveryPolicyInput {
  actionMeta: PublicActionMetadata;
  actionMode?: "PREPARE" | "EXECUTE";
  failureCategory: FailureCategory;
  outcomeClassification: ExecutionOutcome | string;
  currentAttemptsUsed: number;
  nowMs: number;
  deadlineMs?: number | null;
  cancelRequested: boolean;
  actorAuthorized: boolean;
  approvalValidAndUnconsumed?: boolean;
  snapshotValid?: boolean;
}

export interface RecoveryPolicyEvaluation {
  decision: RecoveryDecisionDto;
  reason: string;
  maxAttempts: number;
  backoffMs: number | null;
  requiresHumanAction: boolean;
}

export function evaluateRecoveryPolicy(input: RecoveryPolicyInput): RecoveryPolicyEvaluation {
  const maxAttempts = resolveEffectiveMaxAttempts(input.actionMeta.retryPolicy.maxAttempts);

  if (input.cancelRequested || input.failureCategory === "CANCELLATION") {
    return {
      decision: "CANCELLED",
      reason: "Workflow cancellation was requested; no further retries permitted.",
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: false,
    };
  }

  if (!input.actorAuthorized || input.failureCategory === "AUTHORIZATION_REVOKED") {
    return {
      decision: "STOP_UNAUTHORIZED",
      reason: "Current actor authorization check failed; recovery cannot bypass RBAC.",
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: true,
    };
  }

  if (
    input.failureCategory === "APPROVAL_MISSING" ||
    input.failureCategory === "APPROVAL_EXPIRED" ||
    input.failureCategory === "APPROVAL_REJECTED"
  ) {
    return {
      decision: "REQUIRE_NEW_APPROVAL",
      reason: `Approval state (${input.failureCategory}) prevents automatic retry; fresh human approval is required.`,
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: true,
    };
  }

  if (input.failureCategory === "STALE_RESOURCE_SNAPSHOT") {
    return {
      decision: "REQUIRE_NEW_APPROVAL",
      reason:
        "Target resource snapshot changed since preview; fresh preparation and approval required.",
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: true,
    };
  }

  if (
    input.failureCategory === "INVALID_PLAN" ||
    input.failureCategory === "MISSING_RUNTIME_BINDING"
  ) {
    return {
      decision: "REPLAN_REQUIRED",
      reason: `Plan/binding defect (${input.failureCategory}) requires replanning.`,
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: true,
    };
  }

  if (input.failureCategory === "INVALID_ACTION_INPUT") {
    return {
      decision: "STOP_PERMANENT_FAILURE",
      reason: "Permanent action input validation failure cannot be resolved by retry.",
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: true,
    };
  }

  if (
    input.outcomeClassification === "OUTCOME_UNKNOWN" ||
    input.outcomeClassification === "COMMITTED_OUTPUT_INVALID" ||
    input.failureCategory === "UNKNOWN_TRANSACTION_OUTCOME" ||
    input.failureCategory === "OUTPUT_PERSISTENCE_FAILURE"
  ) {
    return {
      decision: "RECONCILE_FIRST",
      reason: `Outcome '${input.outcomeClassification}' requires deterministic operation reconciliation before any continuation.`,
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: false,
    };
  }

  if (input.failureCategory === "BUSINESS_POSTCONDITION_MISMATCH") {
    return {
      decision: "STOP_PERMANENT_FAILURE",
      reason:
        "Independent state verification detected a postcondition mismatch; manual review required.",
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: true,
    };
  }

  const transient = isTransientFailureCategory(input.failureCategory);
  if (!transient) {
    return {
      decision: "STOP_PERMANENT_FAILURE",
      reason: `Failure category '${input.failureCategory}' is non-retryable.`,
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: true,
    };
  }

  const sideEffect: ActionSideEffect = input.actionMeta.sideEffect;
  const backoffMs = computeBoundedBackoffMs({
    attemptNumber: input.currentAttemptsUsed,
    initialBackoffMs: input.actionMeta.retryPolicy.backoffMs,
  });
  const budget = hasRemainingRetryBudget({
    currentAttemptsUsed: input.currentAttemptsUsed,
    maxAttempts,
    nowMs: input.nowMs,
    backoffMs,
    deadlineMs: input.deadlineMs,
  });

  if (!budget.allowed) {
    return {
      decision: "STOP_RETRY_EXHAUSTED",
      reason: budget.reason ?? "Retry budget exhausted.",
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: true,
    };
  }

  if (sideEffect === "READ_ONLY") {
    return {
      decision: "RETRY_SAFE",
      reason: `READ_ONLY action failed with transient '${input.failureCategory}'; safe bounded retry permitted.`,
      maxAttempts,
      backoffMs,
      requiresHumanAction: false,
    };
  }

  if (
    sideEffect === "ARTIFACT_CREATION" &&
    input.outcomeClassification === "FAILED_CONFIRMED_NO_EFFECT" &&
    input.actionMeta.idempotency.policy === "REQUIRED"
  ) {
    return {
      decision: "RETRY_SAFE",
      reason:
        "Persistent-key artifact creation failed with confirmed no-effect before write; safe bounded retry with identical operation identity permitted.",
      maxAttempts,
      backoffMs,
      requiresHumanAction: false,
    };
  }

  if (
    sideEffect === "BUSINESS_MUTATION" &&
    input.outcomeClassification === "FAILED_CONFIRMED_NO_EFFECT"
  ) {
    if (input.actionMode === "PREPARE") {
      return {
        decision: "RETRY_SAFE",
        reason: "PREPARE stage failed with confirmed no-effect; safe bounded retry permitted.",
        maxAttempts,
        backoffMs,
        requiresHumanAction: false,
      };
    }
    if (input.approvalValidAndUnconsumed && input.snapshotValid && maxAttempts > 1) {
      return {
        decision: "RETRY_SAFE",
        reason:
          "EXECUTE failed with confirmed rollback, valid unconsumed approval, and valid snapshot.",
        maxAttempts,
        backoffMs,
        requiresHumanAction: false,
      };
    }
    return {
      decision: "REQUIRE_NEW_APPROVAL",
      reason:
        "Consequential EXECUTE mutation cannot be retried without valid unconsumed approval and snapshot.",
      maxAttempts,
      backoffMs: null,
      requiresHumanAction: true,
    };
  }

  return {
    decision: "RECONCILE_FIRST",
    reason: "Non-read-only failure without confirmed no-effect must reconcile before retry.",
    maxAttempts,
    backoffMs: null,
    requiresHumanAction: false,
  };
}
