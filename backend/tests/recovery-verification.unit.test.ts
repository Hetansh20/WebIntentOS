import { describe, expect, it } from "vitest";
import { ACTION_IDS, type PublicActionMetadata } from "@intentflow/shared";
import {
  createInternalTxToken,
  resolveInternalTx,
  revokeInternalTxToken,
} from "../src/business/tx-bridge.js";
import { parseFailureInjectionEnv } from "../src/config/env.js";
import { classifyExecutionFailure } from "../src/engines/recovery/failure-classifier.js";
import { ControlledFailureInjector } from "../src/engines/recovery/failure-injector.js";
import { evaluateRecoveryPolicy } from "../src/engines/recovery/recovery-policy.js";
import {
  computeBoundedBackoffMs,
  hasRemainingRetryBudget,
} from "../src/engines/recovery/retry-policy.js";
import { resolveVerificationStrategy } from "../src/engines/verification/verification-registry.js";
import type { Prisma } from "../src/generated/prisma/client.js";

function makeActionMeta(overrides: Partial<PublicActionMetadata> = {}): PublicActionMetadata {
  return {
    id: "payments.search",
    version: 1,
    title: "Search Payments",
    description: "Search payments",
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

describe("Phase 10-V & Phase 11 Recovery & Verification Unit Tests", () => {
  describe("P10-A02 tx-bridge token lifecycle", () => {
    it("resolves active txToken and returns undefined after revokeInternalTxToken", () => {
      const fakeTx = {} as Prisma.TransactionClient;
      const token = createInternalTxToken(fakeTx);
      expect(resolveInternalTx(token)).toBe(fakeTx);
      revokeInternalTxToken(token);
      expect(resolveInternalTx(token)).toBeUndefined();
    });
  });

  describe("Failure classification & bounded retry policy", () => {
    it("classifies transient, auth, approval, snapshot, unknown, and cancellation failures", () => {
      expect(
        classifyExecutionFailure({
          errorCode: "TRANSIENT_DB_ERROR",
          outcomeClassification: "FAILED_CONFIRMED_NO_EFFECT",
        }),
      ).toBe("TRANSIENT_DATABASE_ERROR");
      expect(
        classifyExecutionFailure({
          errorCode: "AUTH_PERMISSION_DENIED",
          statusCode: 403,
          outcomeClassification: "NOT_EXECUTED",
        }),
      ).toBe("AUTHORIZATION_REVOKED");
      expect(
        classifyExecutionFailure({
          errorCode: "CONFLICT_STALE_STATE",
          outcomeClassification: "FAILED_CONFIRMED_NO_EFFECT",
        }),
      ).toBe("STALE_RESOURCE_SNAPSHOT");
      expect(
        classifyExecutionFailure({
          errorCode: null,
          outcomeClassification: "COMMITTED_OUTPUT_INVALID",
        }),
      ).toBe("OUTPUT_PERSISTENCE_FAILURE");
      expect(
        classifyExecutionFailure({
          errorCode: null,
          outcomeClassification: "OUTCOME_UNKNOWN",
          cancelRequested: true,
        }),
      ).toBe("CANCELLATION");
    });

    it("enforces bounded backoff and maxAttempts total budget including original attempt", () => {
      expect(computeBoundedBackoffMs({ attemptNumber: 1, initialBackoffMs: 250 })).toBe(250);
      expect(computeBoundedBackoffMs({ attemptNumber: 2, initialBackoffMs: 250 })).toBe(500);
      expect(computeBoundedBackoffMs({ attemptNumber: 10, initialBackoffMs: 250 })).toBe(2000);

      expect(
        hasRemainingRetryBudget({
          currentAttemptsUsed: 3,
          maxAttempts: 3,
          nowMs: 1000,
          backoffMs: 250,
          deadlineMs: 10_000,
        }).allowed,
      ).toBe(false);

      expect(
        hasRemainingRetryBudget({
          currentAttemptsUsed: 1,
          maxAttempts: 3,
          nowMs: 9900,
          backoffMs: 250,
          deadlineMs: 10_000,
        }).allowed,
      ).toBe(false);
    });

    it("enforces deterministic recovery policy matrix", () => {
      const now = 10_000;
      expect(
        evaluateRecoveryPolicy({
          actionMeta: makeActionMeta(),
          failureCategory: "TRANSIENT_DATABASE_ERROR",
          outcomeClassification: "FAILED_CONFIRMED_NO_EFFECT",
          currentAttemptsUsed: 1,
          nowMs: now,
          cancelRequested: false,
          actorAuthorized: true,
        }).decision,
      ).toBe("RETRY_SAFE");

      expect(
        evaluateRecoveryPolicy({
          actionMeta: makeActionMeta({ sideEffect: "BUSINESS_MUTATION" }),
          actionMode: "EXECUTE",
          failureCategory: "UNKNOWN_TRANSACTION_OUTCOME",
          outcomeClassification: "OUTCOME_UNKNOWN",
          currentAttemptsUsed: 1,
          nowMs: now,
          cancelRequested: false,
          actorAuthorized: true,
        }).decision,
      ).toBe("RECONCILE_FIRST");

      expect(
        evaluateRecoveryPolicy({
          actionMeta: makeActionMeta(),
          failureCategory: "AUTHORIZATION_REVOKED",
          outcomeClassification: "NOT_EXECUTED",
          currentAttemptsUsed: 1,
          nowMs: now,
          cancelRequested: false,
          actorAuthorized: false,
        }).decision,
      ).toBe("STOP_UNAUTHORIZED");

      expect(
        evaluateRecoveryPolicy({
          actionMeta: makeActionMeta({ sideEffect: "BUSINESS_MUTATION" }),
          actionMode: "EXECUTE",
          failureCategory: "STALE_RESOURCE_SNAPSHOT",
          outcomeClassification: "FAILED_CONFIRMED_NO_EFFECT",
          currentAttemptsUsed: 1,
          nowMs: now,
          cancelRequested: false,
          actorAuthorized: true,
        }).decision,
      ).toBe("REQUIRE_NEW_APPROVAL");
    });
  });

  describe("Controlled failure-injection security", () => {
    it("rejects enabled failure injection in production and restricts injection to ADMIN attempt #1", () => {
      expect(() =>
        parseFailureInjectionEnv({
          NODE_ENV: "production",
          DEMO_FAILURE_INJECTION_ENABLED: "true",
        }),
      ).toThrow(/cannot be true in production/i);

      expect(parseFailureInjectionEnv({ NODE_ENV: "production" }).enabled).toBe(false);

      const injector = new ControlledFailureInjector({ enabled: true });
      expect(
        injector.shouldInjectBeforeExecution({
          scenario: "REPORT_TRANSIENT_PRE_WRITE",
          actionId: "reports.generate",
          attemptNumber: 1,
          actorRole: "VIEWER",
          operationKey: "op-1",
        }).inject,
      ).toBe(false);

      expect(
        injector.shouldInjectBeforeExecution({
          scenario: "REPORT_TRANSIENT_PRE_WRITE",
          actionId: "reports.generate",
          attemptNumber: 1,
          actorRole: "ADMIN",
          operationKey: "op-1",
        }).inject,
      ).toBe(true);

      // Same operationKey cannot inject twice
      expect(
        injector.shouldInjectBeforeExecution({
          scenario: "REPORT_TRANSIENT_PRE_WRITE",
          actionId: "reports.generate",
          attemptNumber: 1,
          actorRole: "ADMIN",
          operationKey: "op-1",
        }).inject,
      ).toBe(false);
    });
  });

  describe("Verification strategy registry", () => {
    it("covers all 14 registered actions and fails closed on unknown actions", () => {
      expect(ACTION_IDS).toHaveLength(14);
      for (const actionId of ACTION_IDS) {
        expect(resolveVerificationStrategy(actionId)).toBeTruthy();
      }
      expect(() => resolveVerificationStrategy("evil.action")).toThrow();
    });
  });
});
