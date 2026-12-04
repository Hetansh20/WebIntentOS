import { randomUUID } from "node:crypto";
import {
  PERMISSION_CODES,
  type PlanStep,
  type TrustedRuntimeOutputEnvelope,
} from "@intentflow/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createActionCost } from "../src/engines/action-registry/action-cost.js";
import { ActionRegistry } from "../src/engines/action-registry/action-registry.js";
import type { ExecutionContextResolver } from "../src/engines/action-registry/action.types.js";
import { createExecutionDeadlineController } from "../src/engines/execution/execution-deadline.js";
import {
  deriveActualOutputCompleteness,
  isStepApprovalGated,
} from "../src/engines/execution/execution.engine.js";
import { assertValidExecutionTransition } from "../src/engines/execution/execution-state-machine.js";
import { ExecutionError } from "../src/engines/execution/execution.errors.js";
import { resolveStepRuntimeInput } from "../src/engines/execution/runtime-binding-resolver.js";
import { executePlanStepWithRetries } from "../src/engines/execution/step-executor.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../src/engines/permissions/permission.types.js";
import { AppError } from "../src/errors/app-error.js";

function buildActor(): AuthenticatedUser {
  return {
    userId: randomUUID(),
    email: "admin@intentflow.demo",
    name: "Admin",
    role: "ADMIN",
    permissions: [...PERMISSION_CODES],
    sessionId: randomUUID(),
    sessionVersion: 1,
  };
}

function buildRegistry(params?: {
  onSearch?: () => Promise<{ items: string[] }>;
  onReport?: () => Promise<{ reportId: string }>;
}) {
  const permissionEngine = new PermissionEngine();
  const resolver: ExecutionContextResolver = {
    async resolveExecutionContext(ctx) {
      return ctx;
    },
  };
  const registry = new ActionRegistry(permissionEngine, { executionContextResolver: resolver });

  registry.register({
    id: "products.search",
    version: 1,
    title: "Search Products",
    description: "Search products for execution tests",
    category: "PRODUCTS",
    inputSchema: z.object({ q: z.string() }).strict(),
    outputSchema: z
      .object({
        items: z.array(z.string()).optional(),
        productIds: z.array(z.string()).optional(),
      })
      .strict(),
    requiredPermissions: ["products:read"],
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [{ factType: "PRODUCTS_RESOLVED", scopeKeys: ["q"], description: "Resolved" }],
    inputPorts: [{ key: "q", type: "STRING", required: true, description: "Query" }],
    outputPorts: [
      { key: "items", type: "PRODUCT_ID_LIST", description: "Product IDs" },
      { key: "productIds", type: "PRODUCT_ID_LIST", description: "Product IDs" },
    ],
    dependencies: [],
    cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 }),
    timeoutMs: 5_000,
    retryPolicy: {
      retryable: true,
      maxAttempts: 3,
      retryableErrorCodes: ["CONFLICT_STALE_STATE"],
      backoffStrategy: "FIXED",
      backoffMs: 5,
      requiresStateVerificationBeforeRetry: false,
      requiresIdempotencyKey: false,
    },
    idempotency: { policy: "NOT_REQUIRED", scopeDescription: "Read", keyHeaderSupported: false },
    verification: { strategy: "RECORD_READBACK", mutatesState: false, readbackChecks: ["items"] },
    businessServiceName: "ProductsService",
    handler: params?.onSearch ?? (async () => ({ items: [] })),
  });

  registry.register({
    id: "reports.generate",
    version: 1,
    title: "Generate Report",
    description: "Generate report for execution tests",
    category: "REPORTS",
    inputSchema: z.object({ reportType: z.string() }).strict(),
    outputSchema: z.object({ reportId: z.string().uuid() }).strict(),
    requiredPermissions: ["reports:generate"],
    riskLevel: "MEDIUM",
    sideEffect: "ARTIFACT_CREATION",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      { factType: "REPORT_GENERATED", scopeKeys: ["reportType"], description: "Generated" },
    ],
    inputPorts: [{ key: "reportType", type: "REPORT_TYPE", required: true, description: "Type" }],
    outputPorts: [{ key: "reportId", type: "REPORT_ID", description: "Report ID" }],
    dependencies: [],
    cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 }),
    timeoutMs: 5_000,
    retryPolicy: {
      retryable: false,
      maxAttempts: 1,
      retryableErrorCodes: [],
      backoffStrategy: "NONE",
      backoffMs: 0,
      requiresStateVerificationBeforeRetry: true,
      requiresIdempotencyKey: true,
    },
    idempotency: { policy: "REQUIRED", scopeDescription: "Report", keyHeaderSupported: true },
    verification: { strategy: "REPORT_ARTIFACT_CHECK", mutatesState: true, readbackChecks: ["id"] },
    businessServiceName: "ReportsService",
    handler: params?.onReport ?? (async () => ({ reportId: randomUUID() })),
  });

  registry.register({
    id: "reports.export",
    version: 1,
    title: "Export Report",
    description: "Export report for execution tests",
    category: "REPORTS",
    inputSchema: z.object({ reportId: z.string().uuid() }).strict(),
    outputSchema: z.object({ downloadUrl: z.string() }).strict(),
    requiredPermissions: ["reports:export"],
    riskLevel: "LOW",
    sideEffect: "ARTIFACT_ACCESS",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [
      {
        factType: "REPORT_GENERATED",
        scopeKeys: ["reportId"],
        description: "Report exists",
        preconditionClass: "DATA_DEPENDENCY",
        required: true,
      },
    ],
    effects: [
      { factType: "REPORT_ARTIFACT_AVAILABLE", scopeKeys: ["reportId"], description: "Exported" },
    ],
    inputPorts: [{ key: "reportId", type: "REPORT_ID", required: true, description: "Report ID" }],
    outputPorts: [{ key: "downloadUrl", type: "STRING", description: "Download URL" }],
    dependencies: [],
    cost: createActionCost({ baseCost: 1, databaseCost: 0, computationCost: 0 }),
    timeoutMs: 5_000,
    retryPolicy: {
      retryable: false,
      maxAttempts: 1,
      retryableErrorCodes: [],
      backoffStrategy: "NONE",
      backoffMs: 0,
      requiresStateVerificationBeforeRetry: false,
      requiresIdempotencyKey: false,
    },
    idempotency: { policy: "NOT_REQUIRED", scopeDescription: "Export", keyHeaderSupported: false },
    verification: { strategy: "RECORD_READBACK", mutatesState: false, readbackChecks: ["url"] },
    businessServiceName: "ReportsService",
    handler: async (input) => ({ downloadUrl: `/api/v1/reports/${input.reportId}/download` }),
  });

  registry.register({
    id: "products.update_price",
    version: 1,
    title: "Update Product Prices",
    description: "Prepare or execute price updates",
    category: "PRODUCTS",
    inputSchema: z
      .object({
        mode: z.enum(["PREPARE", "EXECUTE"]),
        confirmationId: z.string().uuid().optional(),
      })
      .strict(),
    outputSchema: z.object({ stage: z.string() }).strict(),
    requiredPermissions: ["products:update_price"],
    riskLevel: "HIGH",
    sideEffect: "BUSINESS_MUTATION",
    approvalPolicy: "REQUIRED",
    preconditions: [],
    effects: [
      { factType: "PRICE_PREVIEW_AVAILABLE", scopeKeys: ["mode"], description: "Preview ready" },
    ],
    inputPorts: [],
    outputPorts: [],
    dependencies: [],
    cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 }),
    timeoutMs: 5_000,
    retryPolicy: {
      retryable: false,
      maxAttempts: 1,
      retryableErrorCodes: [],
      backoffStrategy: "NONE",
      backoffMs: 0,
      requiresStateVerificationBeforeRetry: true,
      requiresIdempotencyKey: true,
    },
    idempotency: { policy: "REQUIRED", scopeDescription: "Mutation", keyHeaderSupported: true },
    verification: { strategy: "RECORD_READBACK", mutatesState: true, readbackChecks: ["stage"] },
    businessServiceName: "ProductsService",
    handler: async (input) => ({ stage: input.mode }),
  });

  registry.register({
    id: "products.compare",
    version: 1,
    title: "Compare Products",
    description: "Compare 2 to 10 products",
    category: "PRODUCTS",
    inputSchema: z.object({ ids: z.array(z.string().uuid()).min(2).max(10) }).strict(),
    outputSchema: z.object({ products: z.array(z.unknown()) }).strict(),
    requiredPermissions: ["products:read"],
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [{ factType: "PRODUCTS_RESOLVED", scopeKeys: ["ids"], description: "Compared" }],
    inputPorts: [
      {
        key: "ids",
        type: "PRODUCT_ID_LIST",
        required: true,
        minItems: 2,
        maxItems: 10,
        description: "IDs",
      },
    ],
    outputPorts: [{ key: "products", type: "PRODUCT_COMPARISON_RESULT", description: "Compared" }],
    dependencies: [],
    cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 }),
    timeoutMs: 5_000,
    retryPolicy: {
      retryable: false,
      maxAttempts: 1,
      retryableErrorCodes: [],
      backoffStrategy: "NONE",
      backoffMs: 0,
      requiresStateVerificationBeforeRetry: false,
      requiresIdempotencyKey: false,
    },
    idempotency: { policy: "NOT_REQUIRED", scopeDescription: "Read", keyHeaderSupported: false },
    verification: {
      strategy: "RECORD_READBACK",
      mutatesState: false,
      readbackChecks: ["products"],
    },
    businessServiceName: "ProductsService",
    handler: async () => ({ products: [] }),
  });

  registry.freeze();
  return registry;
}

describe("Phase 09-V Workflow Execution Engine, Provenance, Approval Boundary & Durable Attempt Suite", () => {
  it("enforces execution state machine transitions and blocks illegal direct COMPLETED", () => {
    expect(() => assertValidExecutionTransition("VALIDATING", "EXECUTING")).not.toThrow();
    expect(() => assertValidExecutionTransition("EXECUTING", "VERIFYING")).not.toThrow();
    expect(() => assertValidExecutionTransition("EXECUTING", "AWAITING_APPROVAL")).not.toThrow();
    expect(() => assertValidExecutionTransition("EXECUTING", "COMPLETED")).toThrowError(
      ExecutionError,
    );
    expect(() => assertValidExecutionTransition("PLANNING", "EXECUTING")).toThrowError(
      ExecutionError,
    );
  });

  it("IF-052: validates trusted output provenance and rejects valid UUIDs from wrong execution/workflow/scope", () => {
    const registry = buildRegistry();
    const workflowId = randomUUID();
    const executionId = randomUUID();
    const planHash = "0123456789abcdef0123456789abcdef";
    const reportId = randomUUID();

    const validEnvelope: TrustedRuntimeOutputEnvelope = {
      workflowId,
      executionId,
      planHash,
      planVersion: 1,
      logicalStepId: "step-01",
      persistedStepId: randomUUID(),
      actionId: "reports.generate",
      actionVersion: 1,
      attemptId: randomUUID(),
      attemptNumber: 1,
      scopeId: "report:default",
      completeness: "AGGREGATE_COMPLETE",
      validatedOutput: { reportId },
    };

    const baseStep: PlanStep = {
      stepId: "step-02",
      stepIndex: 1,
      actionId: "reports.export",
      actionVersion: 1,
      title: "Export Report",
      concreteInput: {},
      symbolicBindings: [
        {
          targetInput: "reportId",
          sourceStepId: "step-01",
          sourceActionId: "reports.generate",
          sourceOutput: "reportId",
          portType: "REPORT_ID",
          scopeId: "report:default",
        },
      ],
      dependsOnStepIds: ["step-01"],
      dependsOnStepIndices: [0],
      scopeId: "report:default",
      requiredPermissions: ["reports:export"],
      sideEffect: "ARTIFACT_ACCESS",
      riskLevel: "LOW",
      approvalPolicy: "NOT_REQUIRED",
      requiresFutureApproval: false,
      verificationStrategy: "RECORD_READBACK",
      cost: createActionCost({ baseCost: 1, databaseCost: 0, computationCost: 0 }),
      expectedEffects: [],
    };

    const resolved = resolveStepRuntimeInput({
      step: baseStep,
      context: {
        workflowId,
        executionId,
        planHash,
        planVersion: 1,
        trustedOutputs: new Map([["step-01", validEnvelope]]),
        stepStatuses: new Map([["step-01", "SUCCEEDED"]]),
      },
      registry,
    });
    expect(resolved).toEqual({ reportId });

    // Adversarial 1: Valid reportId UUID, but envelope came from a different executionId
    expect(() =>
      resolveStepRuntimeInput({
        step: baseStep,
        context: {
          workflowId,
          executionId,
          planHash,
          planVersion: 1,
          trustedOutputs: new Map([["step-01", { ...validEnvelope, executionId: randomUUID() }]]),
          stepStatuses: new Map([["step-01", "SUCCEEDED"]]),
        },
        registry,
      }),
    ).toThrowError(ExecutionError);

    // Adversarial 2: Valid reportId UUID, but envelope came from a different scopeId
    expect(() =>
      resolveStepRuntimeInput({
        step: baseStep,
        context: {
          workflowId,
          executionId,
          planHash,
          planVersion: 1,
          trustedOutputs: new Map([
            ["step-01", { ...validEnvelope, scopeId: "report:other-scope" }],
          ]),
          stepStatuses: new Map([["step-01", "SUCCEEDED"]]),
        },
        registry,
      }),
    ).toThrowError(ExecutionError);

    // IF-060: Bounded page or INCOMPLETE_OR_UNKNOWN cannot satisfy BUSINESS_MUTATION or multi-item comparison
    expect(
      deriveActualOutputCompleteness("products.search", {
        isCompleteDataset: false,
        productIds: [reportId],
      }),
    ).toBe("BOUNDED_PAGE");
    expect(deriveActualOutputCompleteness("products.search", { productIds: [reportId] })).toBe(
      "INCOMPLETE_OR_UNKNOWN",
    );

    const compareStep: PlanStep = {
      ...baseStep,
      actionId: "products.compare",
      sideEffect: "READ_ONLY",
      symbolicBindings: [
        {
          targetInput: "ids",
          sourceStepId: "step-01",
          sourceActionId: "products.search",
          sourceOutput: "productIds",
          portType: "PRODUCT_ID_LIST",
          scopeId: "prod:default",
        },
      ],
      scopeId: "prod:default",
    };
    expect(() =>
      resolveStepRuntimeInput({
        step: compareStep,
        context: {
          workflowId,
          executionId,
          planHash,
          planVersion: 1,
          trustedOutputs: new Map([
            [
              "step-01",
              {
                ...validEnvelope,
                actionId: "products.search",
                scopeId: "prod:default",
                completeness: "BOUNDED_PAGE",
                validatedOutput: { productIds: [randomUUID(), randomUUID()] },
              },
            ],
          ]),
          stepStatuses: new Map([["step-01", "SUCCEEDED"]]),
        },
        registry,
      }),
    ).toThrowError(ExecutionError);

    // Adversarial 3: Prototype pollution key rejected
    expect(() =>
      resolveStepRuntimeInput({
        step: {
          ...baseStep,
          symbolicBindings: [{ ...baseStep.symbolicBindings[0]!, targetInput: "__proto__" }],
        },
        context: {
          workflowId,
          executionId,
          planHash,
          planVersion: 1,
          trustedOutputs: new Map([["step-01", validEnvelope]]),
          stepStatuses: new Map([["step-01", "SUCCEEDED"]]),
        },
        registry,
      }),
    ).toThrowError(ExecutionError);
  });

  it("IF-053: distinguishes PREPARE from EXECUTE in mode-dependent approval gating", () => {
    const registry = buildRegistry();
    const meta = registry.getPublicMetadata("products.update_price");

    const prepareStep: PlanStep = {
      stepId: "step-01",
      stepIndex: 0,
      actionId: "products.update_price",
      actionVersion: 1,
      title: "Prepare Price Update",
      concreteInput: { mode: "PREPARE" },
      symbolicBindings: [],
      dependsOnStepIds: [],
      dependsOnStepIndices: [],
      scopeId: "prod:skincare",
      requiredPermissions: ["products:update_price"],
      sideEffect: "BUSINESS_MUTATION",
      riskLevel: "HIGH",
      approvalPolicy: "REQUIRED",
      requiresFutureApproval: false,
      verificationStrategy: "RECORD_READBACK",
      cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 }),
      expectedEffects: [],
    };
    expect(isStepApprovalGated(prepareStep, meta)).toBe(false);

    const executeStep: PlanStep = {
      ...prepareStep,
      stepId: "step-02",
      stepIndex: 1,
      concreteInput: { mode: "EXECUTE" },
      requiresFutureApproval: true,
    };
    expect(isStepApprovalGated(executeStep, meta)).toBe(true);
  });

  it("IF-056 & IF-057: retries only READ_ONLY/rollbackConfirmed, preserves durable attempts, and marks reconciliation on persistence failure", async () => {
    let searchAttempts = 0;
    let reportAttempts = 0;
    const lifecycleEvents: string[] = [];
    let reconciliationAttemptId: string | null = null;

    const registry = buildRegistry({
      onSearch: async () => {
        searchAttempts++;
        if (searchAttempts < 2) {
          throw new AppError(409, "CONFLICT_STALE_STATE", "Retryable transient read conflict");
        }
        return { items: [randomUUID()] };
      },
      onReport: async () => {
        reportAttempts++;
        return { reportId: randomUUID() };
      },
    });

    const actor = buildActor();
    const deadline = createExecutionDeadlineController({ deadlineMs: 10_000 });
    try {
      const searchRes = await executePlanStepWithRetries({
        workflowId: randomUUID(),
        executionId: randomUUID(),
        claimToken: randomUUID(),
        workflowStepId: randomUUID(),
        planHash: "0123456789abcdef0123456789abcdef",
        planVersion: 1,
        step: {
          stepId: "step-01",
          stepIndex: 0,
          actionId: "products.search",
          actionVersion: 1,
          title: "Search",
          concreteInput: { q: "serum" },
          symbolicBindings: [],
          dependsOnStepIds: [],
          dependsOnStepIndices: [],
          scopeId: "prod:default",
          requiredPermissions: ["products:read"],
          sideEffect: "READ_ONLY",
          riskLevel: "LOW",
          approvalPolicy: "NOT_REQUIRED",
          requiresFutureApproval: false,
          verificationStrategy: "RECORD_READBACK",
          cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 }),
          expectedEffects: [],
        },
        resolvedInput: { q: "serum" },
        actor,
        correlationId: randomUUID(),
        registry,
        deadline,
        isCancellationRequested: async () => false,
        onAttemptReserved: async ({ attemptNumber }) => {
          lifecycleEvents.push(`reserve:${attemptNumber}`);
          return { attemptId: randomUUID() };
        },
        onAttemptInvocationStarted: async () => {
          lifecycleEvents.push("start");
        },
        onAttemptCompleted: async (_id, rec) => {
          lifecycleEvents.push(`complete:${rec.outcome}`);
        },
        onMarkReconciliationRequired: async (attemptId) => {
          reconciliationAttemptId = attemptId;
        },
      });
      expect(searchRes.succeeded).toBe(true);
      expect(searchRes.attemptCount).toBe(2);
      expect(searchAttempts).toBe(2);
      expect(lifecycleEvents).toEqual([
        "reserve:1",
        "start",
        "complete:FAILED_CONFIRMED_NO_EFFECT",
        "reserve:2",
        "start",
        "complete:SUCCEEDED",
      ]);

      // Persistence failure after report handler succeeded -> OUTCOME_UNKNOWN + reconciliationRequired
      await expect(
        executePlanStepWithRetries({
          workflowId: randomUUID(),
          executionId: randomUUID(),
          claimToken: randomUUID(),
          workflowStepId: randomUUID(),
          planHash: "0123456789abcdef0123456789abcdef",
          planVersion: 1,
          step: {
            stepId: "step-02",
            stepIndex: 1,
            actionId: "reports.generate",
            actionVersion: 1,
            title: "Report",
            concreteInput: { reportType: "SALES_SUMMARY" },
            symbolicBindings: [],
            dependsOnStepIds: [],
            dependsOnStepIndices: [],
            scopeId: "rep:default",
            requiredPermissions: ["reports:generate"],
            sideEffect: "ARTIFACT_CREATION",
            riskLevel: "MEDIUM",
            approvalPolicy: "NOT_REQUIRED",
            requiresFutureApproval: false,
            verificationStrategy: "REPORT_ARTIFACT_CHECK",
            cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 }),
            expectedEffects: [],
          },
          resolvedInput: { reportType: "SALES_SUMMARY" },
          actor,
          correlationId: randomUUID(),
          registry,
          deadline,
          isCancellationRequested: async () => false,
          onAttemptReserved: async () => ({ attemptId: "00000000-0000-4000-8000-000000000099" }),
          onAttemptInvocationStarted: async () => undefined,
          onAttemptCompleted: async () => {
            throw new Error("Simulated DB connection drop during result persistence");
          },
          onMarkReconciliationRequired: async (attemptId) => {
            reconciliationAttemptId = attemptId;
          },
        }),
      ).rejects.toThrow(/reconciliation required/i);
      expect(reportAttempts).toBe(1);
      expect(reconciliationAttemptId).toBe("00000000-0000-4000-8000-000000000099");
    } finally {
      deadline.dispose();
    }
  });
});
