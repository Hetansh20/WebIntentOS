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
import { runIndependentVerification } from "../src/engines/verification/verification.engine.js";
import {
  verifyProductPriceMutationReadback,
  verifyPurchaseOrderDraftReadback,
} from "../src/engines/verification/verifiers/mutation-verifiers.js";
import { reconcileUnknownStepOutcome } from "../src/engines/recovery/unknown-outcome-reconciler.js";
import type { Prisma, PrismaClient } from "../src/generated/prisma/client.js";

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

  describe("Phase 11-V IF-065, IF-071, IF-074 unit regressions", () => {
    const actor = {
      userId: "user-1",
      email: "admin@intentflow.demo",
      role: "ADMIN" as const,
      permissions: [
        "payments:read",
        "reports:read",
        "reports:generate",
        "products:update_price",
        "purchase_orders:create",
      ],
      sessionId: "sess-1",
    };

    it("IF-065: rejects missing requestedOutputs/objective coverage and PREPARE-only mutation objective", async () => {
      const mockPrisma = {
        payment: {
          findMany: async () => [
            { id: "pay-1", status: "FAILED", amountInr: { toFixed: () => "100.00" } },
          ],
        },
        operationConfirmation: {
          findFirst: async () => ({ id: "conf-1", status: "PENDING" }),
        },
      } as unknown as PrismaClient;

      // Plan only searches payments, but intent requires CSV_REPORT and REPORT_GENERATION
      const missingReportResult = await runIndependentVerification({
        prisma: mockPrisma,
        actor,
        workflowId: "wf-1",
        executionId: "exec-1",
        intent: {
          schemaVersion: "1.0",
          objectiveType: "REPORT_GENERATION",
          requestedOutputs: ["CSV_REPORT", "MATCHING_RECORDS"],
          entities: {},
          filters: { reportType: "FAILED_PAYMENTS" },
          parameters: {},
          timeWindow: null,
          requiresConfirmation: false,
          confidence: 0.95,
          clarificationNeeded: false,
          clarificationQuestion: null,
          missingFields: [],
          ambiguities: [],
          rawObjective: "Generate failed payments CSV report",
        },
        plan: {
          schemaVersion: "1.0",
          workflowId: "wf-1",
          ownerUserId: "user-1",
          intentFingerprint: "fp-1",
          objectiveType: "REPORT_GENERATION",
          requestedOutputs: ["CSV_REPORT", "MATCHING_RECORDS"],
          registryVersion: "v1",
          plannerVersion: "1.0",
          createdAt: "2026-01-01T00:00:00.000Z",
          planHash: "hash-1",
          planVersion: 1,
          totalCost: 1,
          steps: [
            {
              stepId: "step-1",
              actionId: "payments.search",
              actionVersion: 1,
              title: "Search payments",
              dependsOn: [],
              concreteInput: {},
              inputBindings: [],
              expectedEffects: [],
              preconditions: [],
              requiredPermissions: ["payments:read"],
              sideEffect: "READ_ONLY",
              riskLevel: "LOW",
              approvalPolicy: "NOT_REQUIRED",
              estimatedCost: 1,
            },
          ],
          dependencyEdges: [],
          executionOrder: ["step-1"],
          approvalCheckpoints: [],
        },
        steps: [
          {
            logicalStepId: "step-1",
            actionId: "payments.search",
            resolvedInput: {},
            output: { payments: [{ id: "pay-1" }], totalCount: 1 },
          },
        ],
      });

      expect(missingReportResult.status).toBe("MISMATCH");
      expect(missingReportResult.allMandatoryGoalsSatisfied).toBe(false);
      expect(missingReportResult.mismatchedGoals).toContain("OUTPUT:CSV_REPORT");
      expect(missingReportResult.mismatchedGoals).toContain("OBJECTIVE:REPORT_GENERATION");

      // PREPARE-only step cannot satisfy PRICE_UPDATE objective
      const prepareOnlyResult = await runIndependentVerification({
        prisma: mockPrisma,
        actor,
        workflowId: "wf-2",
        executionId: "exec-2",
        intent: {
          schemaVersion: "1.0",
          objectiveType: "PRICE_UPDATE",
          requestedOutputs: ["PRICE_PREVIEW"],
          entities: {},
          filters: {},
          parameters: {},
          timeWindow: null,
          requiresConfirmation: true,
          confidence: 0.95,
          clarificationNeeded: false,
          clarificationQuestion: null,
          missingFields: [],
          ambiguities: [],
          rawObjective: "Update product prices",
        },
        plan: {
          schemaVersion: "1.0",
          workflowId: "wf-2",
          ownerUserId: "user-1",
          intentFingerprint: "fp-2",
          objectiveType: "PRICE_UPDATE",
          requestedOutputs: ["PRICE_PREVIEW"],
          registryVersion: "v1",
          plannerVersion: "1.0",
          createdAt: "2026-01-01T00:00:00.000Z",
          planHash: "hash-2",
          planVersion: 1,
          totalCost: 1,
          steps: [
            {
              stepId: "step-1",
              actionId: "products.update_price",
              actionVersion: 1,
              title: "Prepare price update",
              dependsOn: [],
              concreteInput: { mode: "PREPARE" },
              inputBindings: [],
              expectedEffects: [],
              preconditions: [],
              requiredPermissions: ["products:update_price"],
              sideEffect: "MUTATING_HIGH_RISK",
              riskLevel: "HIGH",
              approvalPolicy: "HUMAN_APPROVAL_REQUIRED",
              estimatedCost: 1,
            },
          ],
          dependencyEdges: [],
          executionOrder: ["step-1"],
          approvalCheckpoints: [],
        },
        steps: [
          {
            logicalStepId: "step-1",
            actionId: "products.update_price",
            resolvedInput: { mode: "PREPARE", confirmationId: "conf-1" },
            output: { confirmationId: "conf-1" },
          },
        ],
      });

      expect(prepareOnlyResult.status).toBe("MISMATCH");
      expect(prepareOnlyResult.mismatchedGoals).toContain("OBJECTIVE:PRICE_UPDATE");
    });

    it("IF-075: unsupported objectives receive no permissive fallback", async () => {
      const mockPrisma = {} as unknown as PrismaClient;
      const result = await runIndependentVerification({
        prisma: mockPrisma,
        actor,
        workflowId: "wf-unsupported",
        executionId: "exec-unsupported",
        intent: {
          schemaVersion: "1.0",
          objectiveType: "UNSUPPORTED",
          requestedOutputs: [],
          entities: {},
          filters: {},
          parameters: {},
          timeWindow: null,
          requiresConfirmation: false,
          confidence: 0.95,
          clarificationNeeded: false,
          clarificationQuestion: null,
          missingFields: [],
          ambiguities: [],
          rawObjective: "Send supplier email",
        },
        plan: {
          schemaVersion: "1.0",
          workflowId: "wf-unsupported",
          ownerUserId: "user-1",
          intentFingerprint: "fp-unsupported",
          objectiveType: "UNSUPPORTED",
          requestedOutputs: [],
          registryVersion: "v1",
          plannerVersion: "1.0",
          createdAt: "2026-01-01T00:00:00.000Z",
          planHash: "hash-unsupported",
          planVersion: 1,
          totalCost: 1,
          steps: [],
          dependencyEdges: [],
          executionOrder: [],
          approvalCheckpoints: [],
        },
        steps: [],
      });
      expect(result.status).toBe("MISMATCH");
      expect(result.mismatchedGoals).toContain("OBJECTIVE:UNSUPPORTED");
    });

    it("IF-076: report reconciliation rejects a mismatched request hash", async () => {
      const mockPrisma = {
        report: {
          findFirst: async () => ({
            id: "report-1",
            ownerUserId: "user-1",
            idempotencyKey: "idem-1",
            requestHash: "wrong-request-hash",
            reportType: "FAILED_PAYMENTS",
            format: "CSV",
            status: "GENERATED",
            contentBytes: "header\n",
            checksumSha256: "checksum",
            requiredPermissions: ["payments:read", "reports:generate"],
            filtersJson: {},
            expiresAt: new Date(Date.now() + 600_000),
            title: "Report",
            fileName: "report.csv",
            mimeType: "text/csv",
            rowCount: 1,
            createdAt: new Date(),
            updatedAt: new Date(),
          }),
        },
      } as unknown as PrismaClient;
      const result = await reconcileUnknownStepOutcome({
        prisma: mockPrisma,
        actor,
        workflowId: "wf-1",
        executionId: "exec-1",
        logicalStepId: "step-1",
        actionId: "reports.generate",
        idempotencyKey: "idem-1",
        resolvedInput: { reportType: "FAILED_PAYMENTS", filters: {} },
        expectedRequestHash: "expected-request-hash",
        expectedReportType: "FAILED_PAYMENTS",
        expectedReportFormat: "CSV",
        expectedSourceScope: {},
      });
      expect(result.status).toBe("OUTCOME_UNKNOWN");
      expect(result.safeToRetry).toBe(false);
    });

    it("IF-078: strict verification rejects missing attempt provenance", async () => {
      const mockPrisma = {} as unknown as PrismaClient;
      const result = await runIndependentVerification({
        prisma: mockPrisma,
        actor,
        workflowId: "wf-provenance",
        executionId: "exec-provenance",
        intent: {
          schemaVersion: "1.0",
          objectiveType: "PAYMENT_SEARCH",
          requestedOutputs: ["MATCHING_RECORDS"],
          entities: {},
          filters: {},
          parameters: {},
          timeWindow: null,
          requiresConfirmation: false,
          confidence: 0.95,
          clarificationNeeded: false,
          clarificationQuestion: null,
          missingFields: [],
          ambiguities: [],
          rawObjective: "Find payments",
        },
        plan: {
          schemaVersion: "1.0",
          workflowId: "wf-provenance",
          ownerUserId: "user-1",
          intentFingerprint: "fp-provenance",
          objectiveType: "PAYMENT_SEARCH",
          requestedOutputs: ["MATCHING_RECORDS"],
          registryVersion: "v1",
          plannerVersion: "1.0",
          createdAt: "2026-01-01T00:00:00.000Z",
          planHash: "hash-provenance",
          planVersion: 1,
          totalCost: 1,
          steps: [
            {
              stepId: "step-1",
              actionId: "payments.search",
              actionVersion: 1,
              title: "Search payments",
              dependsOn: [],
              concreteInput: {},
              inputBindings: [],
              expectedEffects: [],
              preconditions: [],
              requiredPermissions: ["payments:read"],
              sideEffect: "READ_ONLY",
              riskLevel: "LOW",
              approvalPolicy: "NOT_REQUIRED",
              estimatedCost: 1,
            },
          ],
          dependencyEdges: [],
          executionOrder: ["step-1"],
          approvalCheckpoints: [],
        },
        steps: [
          {
            logicalStepId: "step-1",
            actionId: "payments.search",
            status: "SUCCEEDED",
            outcome: "SUCCEEDED",
            resolvedInput: {},
            output: { items: [], matchingCount: 0 },
          },
        ],
        strictAttemptProvenance: true,
      });
      expect(result.status).toBe("INCONCLUSIVE");
      expect(result.inconclusiveChecks).toContain("STEP:step-1:payments.search");
    });

    it("IF-071: unconsumed approval/confirmation preserves OUTCOME_UNKNOWN with safeToRetry=false", async () => {
      const mockPrisma = {
        workflowApproval: {
          findFirst: async () => ({ id: "app-1", status: "APPROVED", resultJson: null }),
        },
        operationConfirmation: {
          findFirst: async () => ({ id: "conf-1", status: "PENDING" }),
        },
      } as unknown as PrismaClient;

      const reconciled = await reconcileUnknownStepOutcome({
        prisma: mockPrisma,
        actor,
        workflowId: "wf-1",
        executionId: "exec-1",
        logicalStepId: "step-1",
        actionId: "products.update_price",
        idempotencyKey: "idem-1",
        resolvedInput: { mode: "EXECUTE", confirmationId: "conf-1" },
      });

      expect(reconciled.status).toBe("OUTCOME_UNKNOWN");
      expect(reconciled.safeToRetry).toBe(false);
    });

    it("IF-074: missing expected price/version or empty PO groups fails with MISMATCH", async () => {
      const mockPrismaPrice = {
        workflowApproval: {
          findFirst: async () => ({
            id: "app-1",
            status: "CONSUMED",
            consumedByExecutionId: "exec-1",
          }),
        },
        operationConfirmation: {
          findFirst: async () => ({
            id: "conf-1",
            status: "CONSUMED",
            previewJson: { items: [{ productId: "prod-1" }] },
          }),
        },
        product: {
          findMany: async () => [
            { id: "prod-1", sku: "SKU-1", priceInr: { toFixed: () => "100.00" }, version: 2 },
          ],
        },
      } as unknown as PrismaClient;

      const priceOutcome = await verifyProductPriceMutationReadback({
        prisma: mockPrismaPrice,
        actor,
        workflowId: "wf-1",
        executionId: "exec-1",
        logicalStepId: "step-1",
        resolvedInput: { confirmationId: "conf-1" },
      });
      expect(priceOutcome.status).toBe("MISMATCH");

      const mockPrismaPo = {
        workflowApproval: {
          findFirst: async () => ({
            id: "app-2",
            status: "CONSUMED",
            consumedByExecutionId: "exec-1",
          }),
        },
        operationConfirmation: {
          findFirst: async () => ({
            id: "conf-2",
            status: "CONSUMED",
            previewJson: { groups: [] },
          }),
        },
      } as unknown as PrismaClient;

      const poOutcome = await verifyPurchaseOrderDraftReadback({
        prisma: mockPrismaPo,
        actor,
        workflowId: "wf-1",
        executionId: "exec-1",
        logicalStepId: "step-1",
        resolvedInput: { confirmationId: "conf-2" },
      });
      expect(poOutcome.status).toBe("MISMATCH");
    });
  });
});
