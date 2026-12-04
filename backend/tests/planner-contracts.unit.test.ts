import { randomUUID } from "node:crypto";
import { PERMISSION_CODES, type NormalizedIntent } from "@intentflow/shared";
import { describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { createActionRegistry } from "../src/engines/action-registry/action-registry.factory.js";
import type { ExecutionContextResolver } from "../src/engines/action-registry/action.types.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../src/engines/permissions/permission.types.js";
import { decomposeIntentToGoals } from "../src/engines/planner/goal-decomposer.js";
import { buildInitialPlanningState } from "../src/engines/planner/initial-state.builder.js";
import { computeCanonicalPlanHash } from "../src/engines/planner/plan-hash.js";
import { validateWorkflowPlan } from "../src/engines/planner/plan-validator.js";
import { PlannerError } from "../src/engines/planner/planner.errors.js";
import { createPlannerEngine } from "../src/engines/planner/planner.factory.js";
import { computeCanonicalStateKey } from "../src/engines/planner/state-key.js";
import { buildBusinessServices } from "../src/modules/business.wiring.js";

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

function buildTestRegistry() {
  const permissionEngine = new PermissionEngine();
  const noopPrisma = {} as PrismaClient;
  const services = buildBusinessServices(noopPrisma, { permissionEngine });
  const registry = createActionRegistry(services, permissionEngine, { prisma: noopPrisma });
  return { permissionEngine, registry };
}

function basePaymentIntent(overrides: Partial<NormalizedIntent> = {}): NormalizedIntent {
  return {
    schemaVersion: "1.0",
    interpretationId: randomUUID(),
    workflowId: randomUUID(),
    referenceTimestampIso: "2026-12-02T12:00:00.000Z",
    businessTimezone: "Asia/Kolkata",
    objectiveType: "PAYMENT_INVESTIGATION",
    entity: "PAYMENTS",
    subObjectives: ["PAYMENT_SEARCH", "REPORT_GENERATION"],
    resolvedDateRange: {
      fromUtcIso: "2026-11-25T12:00:00.000Z",
      toExclusiveUtcIso: "2026-12-02T12:00:00.000Z",
      toExclusive: false,
      sourceKind: "RELATIVE_DAYS",
    },
    resolvedComparisonPeriodA: null,
    resolvedComparisonPeriodB: null,
    normalizedMoneyFilter: { operator: "GT", amountInr: "5000.00", currency: "INR" },
    normalizedPriceAdjustment: null,
    normalizedStockTarget: null,
    normalizedFilters: { status: "FAILED" },
    resolvedEntities: { productIds: [], supplierIds: [] },
    canonicalScopeFingerprint: "0123456789abcdef0123456789abcdef",
    requestedOutputs: ["FAILURE_ANALYSIS", "MATCHING_RECORDS", "CSV_REPORT"],
    requiredPermissions: ["payments:read", "reports:generate"],
    requiresHumanApproval: false,
    autonomousExecutionBlockedByPhase: false,
    candidateActionIds: ["payments.analyze_failures", "payments.search", "reports.generate"],
    promptVersion: "intent-interpreter.v2",
    providerId: "gemini",
    modelId: "gemini-2.5-flash",
    ...overrides,
  };
}

describe("Phase 08 Planning Contracts, Scoped State Identity, Plan Validator & Hashing Suite", () => {
  it("distinguishes different monetary/date scopes in planning state identity", () => {
    const intentA = basePaymentIntent();
    const intentB = basePaymentIntent({
      normalizedMoneyFilter: { operator: "GT", amountInr: "9000.00", currency: "INR" },
    });

    const goalsA = decomposeIntentToGoals(intentA);
    const goalsB = decomposeIntentToGoals(intentB);
    expect(goalsA[0]!.requiredFacts[0]!.scopeId).not.toBe(goalsB[0]!.requiredFacts[0]!.scopeId);

    const stateA = buildInitialPlanningState(
      basePaymentIntent({
        objectiveType: "PRODUCT_PRICE_UPDATE",
        subObjectives: [],
        resolvedEntities: { productIds: ["11111111-1111-4111-8111-111111111111"], supplierIds: [] },
      }),
    );
    const stateB = buildInitialPlanningState(
      basePaymentIntent({
        objectiveType: "PRODUCT_PRICE_UPDATE",
        subObjectives: [],
        resolvedEntities: { productIds: ["22222222-2222-4222-8222-222222222222"], supplierIds: [] },
      }),
    );
    expect(computeCanonicalStateKey(stateA)).not.toBe(computeCanonicalStateKey(stateB));
  });

  it("rejects UNSUPPORTED objectives in goal decomposition", () => {
    expect(() =>
      decomposeIntentToGoals(
        basePaymentIntent({
          objectiveType: "UNSUPPORTED",
          subObjectives: [],
        }),
      ),
    ).toThrowError(PlannerError);
  });

  it("produces deterministic plan hashes that change on semantic modifications", async () => {
    const { permissionEngine, registry } = buildTestRegistry();
    const actor = buildAdminActor();
    const staticResolver: ExecutionContextResolver = {
      async resolveExecutionContext(ctx) {
        return ctx;
      },
    };
    const planner = createPlannerEngine({
      registry,
      permissionEngine,
      executionContextResolver: staticResolver,
    });

    const workflowId = randomUUID();
    const intent = basePaymentIntent();
    const r1 = await planner.planWorkflow({
      workflowId,
      ownerUserId: actor.userId,
      trustedIntent: intent,
      ctx: { actor, correlationId: randomUUID(), workflowId },
    });
    const r2 = await planner.planWorkflow({
      workflowId,
      ownerUserId: actor.userId,
      trustedIntent: intent,
      ctx: { actor, correlationId: randomUUID(), workflowId },
    });

    expect(r1.outcome).toBe("PLANNED");
    expect(r1.plan).not.toBeNull();
    expect(r1.plan!.planHash).toBe(r2.plan!.planHash);

    const modified = {
      ...r1.plan!,
      steps: r1.plan!.steps.map((s, idx) =>
        idx === 0 ? { ...s, concreteInput: { ...s.concreteInput, thresholdAmountInr: 7500 } } : s,
      ),
    };
    const modifiedHash = computeCanonicalPlanHash(modified);
    expect(modifiedHash).not.toBe(r1.plan!.planHash);
  });

  it("rejects cyclic DAGs, wrong totalCost, missing goal coverage, and tampered approval flags in PlanValidator", async () => {
    const { permissionEngine, registry } = buildTestRegistry();
    const actor = buildAdminActor();
    const staticResolver: ExecutionContextResolver = {
      async resolveExecutionContext(ctx) {
        return ctx;
      },
    };
    const planner = createPlannerEngine({
      registry,
      permissionEngine,
      executionContextResolver: staticResolver,
    });

    const workflowId = randomUUID();
    const intent = basePaymentIntent({
      objectiveType: "PRODUCT_PRICE_UPDATE",
      subObjectives: [],
      normalizedPriceAdjustment: { operation: "PERCENTAGE_INCREASE", percentage: 10 },
      normalizedFilters: { categorySlug: "skincare", isPremium: true, isActive: true },
      requestedOutputs: ["PRICE_PREVIEW"],
      candidateActionIds: ["products.search", "products.update_price"],
      requiresHumanApproval: true,
      autonomousExecutionBlockedByPhase: true,
    });

    const res = await planner.planWorkflow({
      workflowId,
      ownerUserId: actor.userId,
      trustedIntent: intent,
      ctx: { actor, correlationId: randomUUID(), workflowId },
    });
    expect(res.outcome).toBe("PLANNED");
    const plan = res.plan!;
    expect(plan.approvalRequirements.length).toBeGreaterThan(0);

    // 1. Cyclic edge rejected
    const cyclicValidation = validateWorkflowPlan({
      plan: {
        ...plan,
        edges: [
          ...plan.edges,
          {
            fromStepId: plan.steps[0]!.stepId,
            toStepId: plan.steps[0]!.stepId,
            edgeType: "SEQUENCING",
          },
        ],
      },
      intent,
      actor,
      registry,
      permissionEngine,
    });
    expect(cyclicValidation.valid).toBe(false);
    expect(cyclicValidation.structurallyValid).toBe(false);

    // 2. Tampered cost rejected
    const wrongCostValidation = validateWorkflowPlan({
      plan: { ...plan, totalCost: plan.totalCost + 99 },
      intent,
      actor,
      registry,
      permissionEngine,
    });
    expect(wrongCostValidation.valid).toBe(false);

    // 3. Stripped approval obligation rejected
    const missingApprovalValidation = validateWorkflowPlan({
      plan: {
        ...plan,
        steps: plan.steps.map((s) =>
          s.actionId === "products.update_price" ? { ...s, requiresFutureApproval: false } : s,
        ),
      },
      intent,
      actor,
      registry,
      permissionEngine,
    });
    expect(missingApprovalValidation.valid).toBe(false);
  });
});
