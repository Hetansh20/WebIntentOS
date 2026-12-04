import { pathToFileURL } from "node:url";
import type { PublicActionMetadata } from "@intentflow/shared";
import { classifyExecutionFailure } from "./failure-classifier.js";
import { evaluateRecoveryPolicy } from "./recovery-policy.js";
import { computeBoundedBackoffMs } from "./retry-policy.js";

function makeMeta(overrides: Partial<PublicActionMetadata>): PublicActionMetadata {
  return {
    id: "payments.search",
    version: 1,
    title: "Search Payments",
    description: "Read-only payment search",
    category: "PAYMENTS",
    requiredPermissions: ["payments:read"],
    hasDynamicPermissions: false,
    requiresOwnershipCheck: false,
    preconditions: [],
    effects: [],
    dependencies: [],
    sideEffect: "READ_ONLY",
    riskLevel: "LOW",
    approvalPolicy: "NOT_REQUIRED",
    cost: {
      baseCost: 1,
      databaseCost: 0,
      computationCost: 0,
      mutationCost: 0,
      interactionCost: 0,
      totalCost: 1,
    },
    timeoutMs: 5000,
    retryPolicy: {
      retryable: true,
      maxAttempts: 3,
      retryableErrorCodes: ["TRANSIENT_DB_ERROR"],
      backoffStrategy: "EXPONENTIAL",
      backoffMs: 250,
      requiresStateVerificationBeforeRetry: false,
      requiresIdempotencyKey: false,
    },
    idempotency: {
      policy: "NOT_REQUIRED",
      scopeDescription: "Stateless read",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "RECORD_READBACK",
      mutatesState: false,
      readbackChecks: ["Verify payment records"],
    },
    businessServiceName: "PaymentsService",
    inputPorts: [],
    outputPorts: [],
    ...overrides,
  };
}

export async function runRecoveryVerification(): Promise<Record<string, unknown>> {
  const now = 1_700_000_000_000;

  // 1. Failure taxonomy
  const transientCat = classifyExecutionFailure({
    errorCode: "TRANSIENT_DB_ERROR",
    outcomeClassification: "FAILED_CONFIRMED_NO_EFFECT",
  });
  if (transientCat !== "TRANSIENT_DATABASE_ERROR") {
    throw new Error(`Expected TRANSIENT_DATABASE_ERROR, got ${transientCat}`);
  }

  // 2. READ_ONLY transient retry permitted within budget
  const readRetry = evaluateRecoveryPolicy({
    actionMeta: makeMeta({}),
    failureCategory: "TRANSIENT_DATABASE_ERROR",
    outcomeClassification: "FAILED_CONFIRMED_NO_EFFECT",
    currentAttemptsUsed: 1,
    nowMs: now,
    deadlineMs: now + 30_000,
    cancelRequested: false,
    actorAuthorized: true,
  });
  if (readRetry.decision !== "RETRY_SAFE" || readRetry.maxAttempts !== 3) {
    throw new Error(`Expected RETRY_SAFE with maxAttempts=3, got ${readRetry.decision}`);
  }

  // 3. Budget exhaustion (total attempts = 3 -> 4th blocked)
  const exhausted = evaluateRecoveryPolicy({
    actionMeta: makeMeta({}),
    failureCategory: "TRANSIENT_DATABASE_ERROR",
    outcomeClassification: "FAILED_CONFIRMED_NO_EFFECT",
    currentAttemptsUsed: 3,
    nowMs: now,
    deadlineMs: now + 30_000,
    cancelRequested: false,
    actorAuthorized: true,
  });
  if (exhausted.decision !== "STOP_RETRY_EXHAUSTED") {
    throw new Error(`Expected STOP_RETRY_EXHAUSTED, got ${exhausted.decision}`);
  }

  // 4. Unknown outcome on mutation NEVER retries blindly
  const unknownMutation = evaluateRecoveryPolicy({
    actionMeta: makeMeta({
      id: "products.update_price",
      sideEffect: "BUSINESS_MUTATION",
      approvalPolicy: "REQUIRED",
      retryPolicy: {
        retryable: false,
        maxAttempts: 1,
        retryableErrorCodes: [],
        backoffStrategy: "NONE",
        backoffMs: 0,
        requiresStateVerificationBeforeRetry: true,
        requiresIdempotencyKey: true,
      },
    }),
    actionMode: "EXECUTE",
    failureCategory: "UNKNOWN_TRANSACTION_OUTCOME",
    outcomeClassification: "OUTCOME_UNKNOWN",
    currentAttemptsUsed: 1,
    nowMs: now,
    cancelRequested: false,
    actorAuthorized: true,
  });
  if (unknownMutation.decision !== "RECONCILE_FIRST") {
    throw new Error(
      `Expected RECONCILE_FIRST for OUTCOME_UNKNOWN, got ${unknownMutation.decision}`,
    );
  }

  // 5. Committed output invalid -> RECONCILE_FIRST (never repeat)
  const committedInvalid = evaluateRecoveryPolicy({
    actionMeta: makeMeta({
      id: "reports.generate",
      sideEffect: "ARTIFACT_CREATION",
      idempotency: {
        policy: "REQUIRED",
        scopeDescription: "Persistent report key",
        keyHeaderSupported: true,
      },
    }),
    failureCategory: "OUTPUT_PERSISTENCE_FAILURE",
    outcomeClassification: "COMMITTED_OUTPUT_INVALID",
    currentAttemptsUsed: 1,
    nowMs: now,
    cancelRequested: false,
    actorAuthorized: true,
  });
  if (committedInvalid.decision !== "RECONCILE_FIRST") {
    throw new Error(`Expected RECONCILE_FIRST, got ${committedInvalid.decision}`);
  }

  // 6. Backoff bounded <= 2000ms
  const backoff = computeBoundedBackoffMs({ attemptNumber: 5, initialBackoffMs: 250 });
  if (backoff > 2000) {
    throw new Error(`Expected bounded backoff <= 2000ms, got ${backoff}`);
  }

  return {
    verified: true,
    mode: "OFFLINE_RECOVERY_POLICY_AND_TAXONOMY",
    readRetryDecision: readRetry.decision,
    exhaustedDecision: exhausted.decision,
    unknownOutcomeDecision: unknownMutation.decision,
    committedInvalidDecision: committedInvalid.decision,
    boundedBackoffMs: backoff,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runRecoveryVerification()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
