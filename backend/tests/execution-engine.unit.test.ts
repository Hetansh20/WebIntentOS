import { randomUUID } from "node:crypto";
import { PERMISSION_CODES, type PlanStep } from "@intentflow/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createActionCost } from "../src/engines/action-registry/action-cost.js";
import { ActionRegistry } from "../src/engines/action-registry/action-registry.js";
import type { ExecutionContextResolver } from "../src/engines/action-registry/action.types.js";
import { createExecutionDeadlineController } from "../src/engines/execution/execution-deadline.js";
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
    outputSchema: z.object({ items: z.array(z.string()) }).strict(),
    requiredPermissions: ["products:read"],
    riskLevel: "LOW",
    sideEffect: "READ_ONLY",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [{ factType: "PRODUCTS_RESOLVED", scopeKeys: ["q"], description: "Resolved" }],
    inputPorts: [{ key: "q", type: "STRING", required: true, description: "Query" }],
    outputPorts: [{ key: "items", type: "PRODUCT_ID_LIST", description: "Product IDs" }],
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
    effects: [{ factType: "REPORT_GENERATED", scopeKeys: ["reportType"], description: "Generated" }],
    inputPorts: [{ key: "reportType", type: "REPORT_TYPE", required: true, description: "Type" }],
    outputPorts: [{ key: "reportId", type: "REPORT_ID", description: "Report ID" }],
    dependencies: [],
    cost: createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 }),
    timeoutMs: 5_000,
    retryPolicy: {
      retryable: true,
      maxAttempts: 2,
      retryableErrorCodes: ["ACTION_TIMEOUT"],
      backoffStrategy: "FIXED",
      backoffMs: 5,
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

  registry.freeze();
  return registry;
}

describe("Phase 09 Workflow Execution Engine, Bindings & Retry Safety Unit Suite", () => {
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

  it("resolves typed runtime bindings safely and blocks prototype pollution or missing upstream outputs", () => {
    const registry = buildRegistry();
    const reportId = randomUUID();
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
      completedStepOutputs: new Map([["step-01", { reportId }]]),
      registry,
    });
    expect(resolved).toEqual({ reportId });

    expect(() =>
      resolveStepRuntimeInput({
        step: {
          ...baseStep,
          symbolicBindings: [{ ...baseStep.symbolicBindings[0]!, targetInput: "__proto__" }],
        },
        completedStepOutputs: new Map([["step-01", { reportId }]]),
        registry,
      }),
    ).toThrowError(ExecutionError);

    expect(() =>
      resolveStepRuntimeInput({
        step: baseStep,
        completedStepOutputs: new Map(),
        registry,
      }),
    ).toThrowError(ExecutionError);
  });

  it("retries ONLY FAILED_CONFIRMED_NO_EFFECT and never retries OUTCOME_UNKNOWN", async () => {
    let searchAttempts = 0;
    let reportAttempts = 0;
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
        throw new Error("Socket reset after artifact write");
      },
    });

    const actor = buildActor();
    const deadline = createExecutionDeadlineController({ deadlineMs: 10_000 });
    try {
      const searchRes = await executePlanStepWithRetries({
        workflowId: randomUUID(),
        executionId: randomUUID(),
        planHash: "0123456789abcdef0123456789abcdef",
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
        onAttemptCompleted: async () => undefined,
      });
      expect(searchRes.succeeded).toBe(true);
      expect(searchRes.attemptCount).toBe(2);
      expect(searchAttempts).toBe(2);

      const reportRes = await executePlanStepWithRetries({
        workflowId: randomUUID(),
        executionId: randomUUID(),
        planHash: "0123456789abcdef0123456789abcdef",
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
        onAttemptCompleted: async () => undefined,
      });
      expect(reportRes.succeeded).toBe(false);
      expect(reportRes.finalOutcome).toBe("OUTCOME_UNKNOWN");
      expect(reportAttempts).toBe(1);
    } finally {
      deadline.dispose();
    }
  });
});
