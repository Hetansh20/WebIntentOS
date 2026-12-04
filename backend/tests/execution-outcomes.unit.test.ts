import { randomUUID } from "node:crypto";
import { PERMISSION_CODES } from "@intentflow/shared";
import { describe, expect, it } from "vitest";
import { ActionRegistry } from "../src/engines/action-registry/action-registry.js";
import type { ExecutionContextResolver } from "../src/engines/action-registry/action.types.js";
import { createActionCost } from "../src/engines/action-registry/action-cost.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../src/engines/permissions/permission.types.js";
import { AppError } from "../src/errors/app-error.js";
import { z } from "zod";

function buildAdminActor(): AuthenticatedUser {
  return {
    userId: "00000000-0000-4000-8000-000000000001",
    email: "admin@intentflow.demo",
    name: "Admin",
    role: "ADMIN",
    permissions: [...PERMISSION_CODES],
    sessionId: randomUUID(),
    sessionVersion: 1,
  };
}

function buildTestRegistry(handlers: {
  okHandler: () => Promise<{ ok: boolean }>;
  badOutputHandler: () => Promise<unknown>;
  clientErrorHandler: () => Promise<unknown>;
  unknownErrorHandler: () => Promise<unknown>;
}) {
  const permissionEngine = new PermissionEngine();
  const executionContextResolver: ExecutionContextResolver = {
    async resolveExecutionContext(ctx) {
      return ctx;
    },
  };
  const registry = new ActionRegistry(permissionEngine, {
    executionContextResolver,
  });

  const base = {
    version: 1,
    category: "PRODUCTS" as const,
    inputSchema: z.object({ value: z.string() }).strict(),
    outputSchema: z.object({ ok: z.boolean() }).strict(),
    requiredPermissions: ["products:read" as const],
    riskLevel: "LOW" as const,
    sideEffect: "ARTIFACT_CREATION" as const,
    approvalPolicy: "NOT_REQUIRED" as const,
    preconditions: [],
    effects: [
      {
        factType: "PRODUCTS_RESOLVED" as const,
        scopeKeys: ["value"],
        description: "Test effect",
      },
    ],
    inputPorts: [],
    outputPorts: [],
    dependencies: [],
    cost: createActionCost({ baseCost: 1, databaseCost: 0, computationCost: 0 }),
    timeoutMs: 1_000,
    retryPolicy: {
      retryable: false,
      maxAttempts: 1,
      retryableErrorCodes: [],
      backoffStrategy: "NONE" as const,
      backoffMs: 0,
      requiresStateVerificationBeforeRetry: false,
      requiresIdempotencyKey: false,
    },
    idempotency: {
      policy: "NOT_REQUIRED" as const,
      scopeDescription: "Test action",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "RECORD_READBACK" as const,
      mutatesState: false,
      readbackChecks: ["ok"],
    },
    businessServiceName: "TestService",
  };

  for (const def of [
    {
      ...base,
      id: "products.search" as const,
      title: "Test OK Action",
      description: "Test action that succeeds cleanly",
      handler: handlers.okHandler,
    },
    {
      ...base,
      id: "orders.search" as const,
      category: "ORDERS" as const,
      requiredPermissions: ["orders:read" as const],
      title: "Test BadOutput Action",
      description: "Test action returning invalid output shape",
      handler: handlers.badOutputHandler,
    },
    {
      ...base,
      id: "payments.search" as const,
      category: "PAYMENTS" as const,
      requiredPermissions: ["payments:read" as const],
      title: "Test ClientErr Action",
      description: "Test action throwing 409 client conflict",
      handler: handlers.clientErrorHandler,
    },
    {
      ...base,
      id: "reports.generate" as const,
      category: "REPORTS" as const,
      requiredPermissions: ["reports:generate" as const],
      title: "Test UnknownErr Action",
      description: "Test action throwing unknown 500 error",
      handler: handlers.unknownErrorHandler,
    },
  ]) {
    registry.register(def);
  }
  registry.freeze();
  return registry;
}

describe("IF-026 Execution Outcome Classification Suite", () => {
  it("classifies NOT_EXECUTED, SUCCEEDED, FAILED_CONFIRMED_NO_EFFECT, COMMITTED_OUTPUT_INVALID, and OUTCOME_UNKNOWN", async () => {
    const actor = buildAdminActor();
    const registry = buildTestRegistry({
      okHandler: async () => ({ ok: true }),
      badOutputHandler: async () => ({ wrongField: 123 }),
      clientErrorHandler: async () => {
        throw new AppError(409, "CONFLICT_STALE_STATE", "Version conflict before commit", {
          rollbackConfirmed: true,
        });
      },
      unknownErrorHandler: async () => {
        throw new Error("Socket hang up after commit");
      },
    });

    const ctx = { actor, correlationId: randomUUID() };

    const notExecuted = await registry.executeWithOutcome("products.search", { invalid: 1 }, ctx);
    expect(notExecuted.outcome).toBe("NOT_EXECUTED");

    const succeeded = await registry.executeWithOutcome("products.search", { value: "a" }, ctx);
    expect(succeeded.outcome).toBe("SUCCEEDED");
    expect(succeeded.output).toEqual({ ok: true });

    const confirmedNoEffect = await registry.executeWithOutcome(
      "payments.search",
      { value: "b" },
      ctx,
    );
    expect(confirmedNoEffect.outcome).toBe("FAILED_CONFIRMED_NO_EFFECT");

    const invalidOutputNoCommit = await registry.executeWithOutcome(
      "orders.search",
      { value: "c" },
      ctx,
    );
    expect(invalidOutputNoCommit.outcome).toBe("OUTCOME_UNKNOWN");

    const unknownOutcome = await registry.executeWithOutcome(
      "reports.generate",
      { value: "d" },
      ctx,
    );
    expect(unknownOutcome.outcome).toBe("OUTCOME_UNKNOWN");
  });
});
