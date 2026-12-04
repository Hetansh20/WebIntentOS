import { randomUUID } from "node:crypto";
import { PERMISSION_CODES, type NormalizedIntent, type PermissionCode } from "@intentflow/shared";
import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { ActionRegistryError } from "../src/engines/action-registry/action-registry.errors.js";
import { createActionRegistry } from "../src/engines/action-registry/action-registry.factory.js";
import type { ExecutionContextResolver } from "../src/engines/action-registry/action.types.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../src/engines/permissions/permission.types.js";
import { PlannerError } from "../src/engines/planner/planner.errors.js";
import { createPlannerEngine } from "../src/engines/planner/planner.factory.js";
import { buildBusinessServices } from "../src/modules/business.wiring.js";

function makeActor(
  role: "ADMIN" | "VIEWER",
  permissions: readonly PermissionCode[],
): AuthenticatedUser {
  return {
    userId:
      role === "ADMIN"
        ? "00000000-0000-4000-8000-000000000001"
        : "00000000-0000-4000-8000-000000000003",
    email: `${role.toLowerCase()}@intentflow.demo`,
    name: role,
    role,
    permissions: [...permissions],
    sessionId: randomUUID(),
    sessionVersion: 1,
  };
}

function priceUpdateIntent(workflowId: string = randomUUID()): NormalizedIntent {
  return {
    schemaVersion: "1.0",
    interpretationId: randomUUID(),
    workflowId,
    referenceTimestampIso: "2026-12-02T12:00:00.000Z",
    businessTimezone: "Asia/Kolkata",
    objectiveType: "PRODUCT_PRICE_UPDATE",
    entity: "PRODUCTS",
    subObjectives: [],
    resolvedDateRange: null,
    resolvedComparisonPeriodA: null,
    resolvedComparisonPeriodB: null,
    normalizedMoneyFilter: null,
    normalizedPriceAdjustment: { operation: "PERCENTAGE_INCREASE", percentage: 10 },
    normalizedStockTarget: null,
    normalizedFilters: { categorySlug: "skincare", isPremium: true, isActive: true },
    resolvedEntities: { productIds: [], supplierIds: [] },
    canonicalScopeFingerprint: "0123456789abcdef0123456789abcdef",
    requestedOutputs: ["PRICE_PREVIEW"],
    requiredPermissions: ["products:read", "products:update_price"],
    requiresHumanApproval: true,
    autonomousExecutionBlockedByPhase: true,
    candidateActionIds: ["products.search", "products.update_price"],
    promptVersion: "intent-interpreter.v2",
    providerId: "gemini",
    modelId: "gemini-2.5-flash",
  };
}

describe("Phase 08 Planner Security, Ownership, Revocation & Non-Execution Suite", () => {
  it("denies planning when workflow belongs to another user", async () => {
    const permissionEngine = new PermissionEngine();
    const noopPrisma = {} as PrismaClient;
    const services = buildBusinessServices(noopPrisma, { permissionEngine });
    const registry = createActionRegistry(services, permissionEngine, { prisma: noopPrisma });
    const actor = makeActor("ADMIN", PERMISSION_CODES);

    const planner = createPlannerEngine({
      registry,
      permissionEngine,
      executionContextResolver: {
        async resolveExecutionContext(ctx) {
          return ctx;
        },
      },
    });

    const workflowId = randomUUID();
    await expect(
      planner.planWorkflow({
        workflowId,
        ownerUserId: "00000000-0000-4000-8000-999999999999",
        trustedIntent: priceUpdateIntent(),
        ctx: { actor, correlationId: randomUUID(), workflowId },
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "PLAN_PERMISSION_DENIED" });
  });

  it("denies VIEWER planning for consequential mutation and enforces DB permission revocation", async () => {
    const permissionEngine = new PermissionEngine();
    const noopPrisma = {} as PrismaClient;
    const services = buildBusinessServices(noopPrisma, { permissionEngine });
    const registry = createActionRegistry(services, permissionEngine, { prisma: noopPrisma });
    const viewer = makeActor("VIEWER", ["products:read", "workflows:create"]);

    const planner = createPlannerEngine({
      registry,
      permissionEngine,
      executionContextResolver: {
        async resolveExecutionContext(ctx) {
          return ctx;
        },
      },
    });

    const wf1 = randomUUID();
    const denied = await planner.planWorkflow({
      workflowId: wf1,
      ownerUserId: viewer.userId,
      trustedIntent: priceUpdateIntent(wf1),
      ctx: { actor: viewer, correlationId: randomUUID(), workflowId: wf1 },
    });
    expect(denied.outcome).toBe("PERMISSION_DENIED");
    expect(denied.plan).toBeNull();

    // Revoke workflows:create mid-session in ExecutionContextResolver
    const revokingResolver: ExecutionContextResolver = {
      async resolveExecutionContext() {
        throw new ActionRegistryError({
          statusCode: 401,
          code: "ACTION_PERMISSION_DENIED",
          message: "Session revoked",
          classification: "AUTHORIZATION",
        });
      },
    };
    const revokingPlanner = createPlannerEngine({
      registry,
      permissionEngine,
      executionContextResolver: revokingResolver,
    });
    await expect(
      revokingPlanner.planWorkflow({
        workflowId: wf1,
        ownerUserId: viewer.userId,
        trustedIntent: priceUpdateIntent(),
        ctx: { actor: viewer, correlationId: randomUUID(), workflowId: wf1 },
      }),
    ).rejects.toBeInstanceOf(PlannerError);
  });

  it("rejects malformed persisted intent contracts and never invokes registry.execute during planning", async () => {
    const permissionEngine = new PermissionEngine();
    const noopPrisma = {} as PrismaClient;
    const services = buildBusinessServices(noopPrisma, { permissionEngine });
    const registry = createActionRegistry(services, permissionEngine, { prisma: noopPrisma });
    const executeSpy = vi.spyOn(registry, "execute");
    const actor = makeActor("ADMIN", PERMISSION_CODES);

    const planner = createPlannerEngine({
      registry,
      permissionEngine,
      executionContextResolver: {
        async resolveExecutionContext(ctx) {
          return ctx;
        },
      },
    });

    const wfId = randomUUID();
    await expect(
      planner.planWorkflow({
        workflowId: wfId,
        ownerUserId: actor.userId,
        trustedIntent: { objectiveType: "PRODUCT_PRICE_UPDATE", broken: true },
        ctx: { actor, correlationId: randomUUID(), workflowId: wfId },
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "PLAN_INTENT_INVALID" });

    const validResult = await planner.planWorkflow({
      workflowId: wfId,
      ownerUserId: actor.userId,
      trustedIntent: priceUpdateIntent(wfId),
      ctx: { actor, correlationId: randomUUID(), workflowId: wfId },
    });
    expect(validResult.outcome).toBe("PLANNED");
    expect(executeSpy).not.toHaveBeenCalled();
  });
});
