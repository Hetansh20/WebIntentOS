import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { PERMISSION_CODES } from "@intentflow/shared";
import { z } from "zod";
import { ActionRegistry } from "../action-registry/action-registry.js";
import { createActionCost } from "../action-registry/action-cost.js";
import type { ExecutionContextResolver } from "../action-registry/action.types.js";
import { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { assertValidExecutionTransition } from "./execution-state-machine.js";
import { resolveStepRuntimeInput } from "./runtime-binding-resolver.js";

export async function runExecutionVerification(): Promise<Record<string, unknown>> {
  const permissionEngine = new PermissionEngine();
  const resolver: ExecutionContextResolver = {
    async resolveExecutionContext(ctx) {
      return ctx;
    },
  };
  const registry = new ActionRegistry(permissionEngine, { executionContextResolver: resolver });

  registry.register({
    id: "reports.generate",
    version: 1,
    title: "Verify Report Generate",
    description: "Offline verification stub for report generation",
    category: "REPORTS",
    inputSchema: z.object({ reportType: z.string() }).strict(),
    outputSchema: z.object({ reportId: z.string().uuid() }).strict(),
    requiredPermissions: ["reports:generate"],
    riskLevel: "LOW",
    sideEffect: "ARTIFACT_CREATION",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      { factType: "REPORT_GENERATED", scopeKeys: ["reportType"], description: "Generated" },
    ],
    inputPorts: [{ key: "reportType", type: "REPORT_TYPE", required: true, description: "Type" }],
    outputPorts: [{ key: "reportId", type: "REPORT_ID", description: "Report UUID" }],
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
    idempotency: { policy: "NOT_REQUIRED", scopeDescription: "Verify", keyHeaderSupported: false },
    verification: { strategy: "REPORT_ARTIFACT_CHECK", mutatesState: true, readbackChecks: ["id"] },
    businessServiceName: "ReportsService",
    handler: async () => ({ reportId: randomUUID() }),
  });

  registry.register({
    id: "reports.export",
    version: 1,
    title: "Verify Report Export",
    description: "Offline verification stub for report export",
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
    inputPorts: [
      { key: "reportId", type: "REPORT_ID", required: true, description: "Report UUID" },
    ],
    outputPorts: [{ key: "downloadUrl", type: "STRING", description: "Download path" }],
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
    idempotency: { policy: "NOT_REQUIRED", scopeDescription: "Verify", keyHeaderSupported: false },
    verification: { strategy: "RECORD_READBACK", mutatesState: false, readbackChecks: ["url"] },
    businessServiceName: "ReportsService",
    handler: async (input) => ({ downloadUrl: `/api/v1/reports/${input.reportId}/download` }),
  });
  registry.freeze();

  assertValidExecutionTransition("VALIDATING", "EXECUTING");
  assertValidExecutionTransition("EXECUTING", "VERIFYING");
  assertValidExecutionTransition("EXECUTING", "AWAITING_APPROVAL");

  const workflowId = randomUUID();
  const executionId = randomUUID();
  const planHash = "0123456789abcdef0123456789abcdef";
  const sampleReportId = randomUUID();
  const completed = new Map([
    [
      "step-01",
      {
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
        validatedOutput: { reportId: sampleReportId },
      },
    ],
  ]);

  const resolved = resolveStepRuntimeInput({
    step: {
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
    },
    context: {
      workflowId,
      executionId,
      planHash,
      planVersion: 1,
      trustedOutputs: completed,
      stepStatuses: new Map([["step-01", "SUCCEEDED"]]),
    },
    registry,
  });

  const actor: AuthenticatedUser = {
    userId: randomUUID(),
    email: "verify@intentflow.demo",
    name: "Verify",
    role: "ADMIN",
    permissions: [...PERMISSION_CODES],
    sessionId: randomUUID(),
    sessionVersion: 1,
  };
  const outcome = await registry.executeWithOutcome("reports.export", resolved, {
    actor,
    correlationId: randomUUID(),
  });
  if (outcome.outcome !== "SUCCEEDED") {
    throw new Error(`Expected SUCCEEDED in execution verification, got ${outcome.outcome}`);
  }

  return {
    verified: true,
    mode: "OFFLINE_EXECUTION_CONTRACTS_AND_BINDINGS",
    stateMachineTransitionsVerified: 3,
    runtimeBindingVerified: true,
    outcomeClassificationVerified: outcome.outcome,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runExecutionVerification()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
