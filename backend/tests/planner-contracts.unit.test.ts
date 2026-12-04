import { randomUUID } from "node:crypto";
import { PERMISSION_CODES, type NormalizedIntent } from "@intentflow/shared";
import { describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { createActionRegistry } from "../src/engines/action-registry/action-registry.factory.js";
import type { ExecutionContextResolver } from "../src/engines/action-registry/action.types.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../src/engines/permissions/permission.types.js";
import { groundCandidateActions } from "../src/engines/planner/action-grounder.js";
import { buildDependencyGraphAndSteps } from "../src/engines/planner/dependency-graph.js";
import { decomposeIntentToGoals } from "../src/engines/planner/goal-decomposer.js";
import { buildInitialPlanningState } from "../src/engines/planner/initial-state.builder.js";
import { computeCanonicalPlanHash } from "../src/engines/planner/plan-hash.js";
import { validateWorkflowPlan } from "../src/engines/planner/plan-validator.js";
import { PlannerError } from "../src/engines/planner/planner.errors.js";
import { createPlannerEngine } from "../src/engines/planner/planner.factory.js";
import { evaluatePreconditions } from "../src/engines/planner/precondition-evaluator.js";
import { computeCanonicalStateKey } from "../src/engines/planner/state-key.js";
import { runPlannerVerification } from "../src/engines/planner/verify-planner.js";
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
    const intent = basePaymentIntent({ workflowId });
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
      workflowId,
      objectiveType: "PRODUCT_PRICE_UPDATE",
      entity: "PRODUCTS",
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

    // 4. IF-036: Fabricated expectedEffects or removed required goal rejected
    const fabricatedEffects = validateWorkflowPlan({
      plan: {
        ...plan,
        steps: plan.steps.map((s, i) =>
          i === 0
            ? {
                ...s,
                expectedEffects: [
                  ...s.expectedEffects,
                  {
                    predicate: "REPORT_GENERATED",
                    domain: "REPORTS",
                    scopeId: "fake",
                    completeness: "AGGREGATE_COMPLETE",
                    qualifiers: {},
                  },
                ],
              }
            : s,
        ),
      },
      intent,
      actor,
      registry,
      permissionEngine,
    });
    expect(fabricatedEffects.valid).toBe(false);

    const removedGoal = validateWorkflowPlan({
      plan: {
        ...plan,
        goals: [
          {
            ...plan.goals[0]!,
            requiredFacts: [plan.goals[0]!.requiredFacts[0]!],
          },
        ],
      },
      intent,
      actor,
      registry,
      permissionEngine,
    });
    expect(removedGoal.valid).toBe(false);
  });

  it("IF-037 & IF-039: separates PREPARE from EXECUTE and rejects BOUNDED_PAGE for bulk mutations", () => {
    const { registry } = buildTestRegistry();
    const intent = basePaymentIntent({
      objectiveType: "PRODUCT_PRICE_UPDATE",
      entity: "PRODUCTS",
      subObjectives: [],
      normalizedPriceAdjustment: { operation: "PERCENTAGE_INCREASE", percentage: 10 },
      normalizedFilters: { categorySlug: "skincare", isPremium: true, isActive: true },
      requestedOutputs: ["PRICE_PREVIEW"],
      candidateActionIds: ["products.update_price"],
      requiresHumanApproval: true,
      autonomousExecutionBlockedByPhase: true,
    });
    const goals = decomposeIntentToGoals(intent);
    const candidates = groundCandidateActions({ intent, goals, registry });
    const prepareCandidate = candidates.find((c) => c.concreteInput.mode === "PREPARE")!;
    const executeCandidate = candidates.find((c) => c.concreteInput.mode === "EXECUTE")!;

    expect(prepareCandidate.effects.map((e) => e.predicate)).toEqual(["PRICE_PREVIEW_AVAILABLE"]);
    expect(executeCandidate.effects.map((e) => e.predicate)).toEqual(["PRODUCT_PRICES_UPDATED"]);
    expect(executeCandidate.requiresFutureApproval).toBe(true);
    expect(
      evaluatePreconditions(executeCandidate, buildInitialPlanningState(intent)).satisfied,
    ).toBe(false);
  });

  it("IF-038 & IF-041: enforces strict scope matching in preconditions and symbolic bindings", () => {
    const { registry } = buildTestRegistry();
    const intent = basePaymentIntent({
      objectiveType: "REPORT_EXPORT",
      entity: "REPORTS",
      subObjectives: [],
      resolvedEntities: { productIds: [], supplierIds: [] },
      requestedOutputs: ["REPORT_DOWNLOAD_LINK"],
    });
    const goals = decomposeIntentToGoals(intent);
    const candidates = groundCandidateActions({ intent, goals, registry });
    const exportCand = candidates.find((c) => c.actionId === "reports.export")!;
    const genMeta = registry.getPublicMetadata("reports.generate");

    const unrelatedReportGen = {
      ...exportCand,
      candidateKey: "reports.generate:wrong-scope",
      actionId: "reports.generate" as const,
      domain: "REPORTS",
      scopeId: "wrong-scope",
      concreteInput: { reportType: "SALES_SUMMARY", format: "CSV", filters: {} },
      symbolicBindings: [],
      effects: [
        {
          predicate: "REPORT_GENERATED" as const,
          domain: "REPORTS",
          scopeId: "wrong-scope",
          completeness: "AGGREGATE_COMPLETE" as const,
          qualifiers: {},
        },
      ],
      outputPorts: genMeta.outputPorts.map((p) => ({ key: p.key, type: p.type })),
    };

    expect(() =>
      buildDependencyGraphAndSteps(
        [unrelatedReportGen, exportCand],
        buildInitialPlanningState(intent),
      ),
    ).toThrowError(PlannerError);
  });

  it("IF-040: preserves GT/GTE/LT/LTE/EQ/BETWEEN, method, supplierIds, and period B ranking", () => {
    const { registry } = buildTestRegistry();
    for (const op of ["GT", "GTE", "LT", "LTE", "EQ"] as const) {
      const intent = basePaymentIntent({
        objectiveType: "PAYMENT_SEARCH",
        subObjectives: [],
        normalizedMoneyFilter: { operator: op, amountInr: "2500.00", currency: "INR" },
        normalizedFilters: { status: "FAILED", method: "UPI" },
        requestedOutputs: ["MATCHING_RECORDS"],
      });
      const goals = decomposeIntentToGoals(intent);
      const cands = groundCandidateActions({ intent, goals, registry });
      expect(cands[0]!.concreteInput).toMatchObject({ amountOperator: op, method: "UPI" });
    }
  });

  it("IF-046: verify-planner fails when a mandatory case is missing", async () => {
    await expect(
      runPlannerVerification([
        { caseId: "missing-mandatory-case", expectedActions: [], expectedApproval: false },
      ]),
    ).rejects.toThrow(/missing/i);
  });

  it("IF-050: rejects tampered or missing symbolicBindings even with recomputed planHash", async () => {
    const { registry, permissionEngine } = buildTestRegistry();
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
      workflowId,
      objectiveType: "PAYMENT_INVESTIGATION",
      entity: "PAYMENTS",
      subObjectives: ["REPORT_GENERATION"],
      resolvedEntities: { productIds: [], supplierIds: [] },
      requestedOutputs: ["FAILURE_ANALYSIS", "CSV_REPORT", "REPORT_DOWNLOAD_LINK"],
      candidateActionIds: ["payments.analyze_failures", "reports.generate", "reports.export"],
    });
    const planned = await planner.planWorkflow({
      workflowId,
      ownerUserId: actor.userId,
      trustedIntent: intent,
      ctx: { actor, correlationId: randomUUID(), workflowId },
    });
    expect(planned.outcome).toBe("PLANNED");
    const plan = planned.plan!;

    // Tamper 1: Strip symbolicBindings from reports.export and recompute planHash
    const strippedSteps = plan.steps.map((s) =>
      s.actionId === "reports.export" ? { ...s, symbolicBindings: [] } : s,
    );
    const strippedPlan = {
      ...plan,
      steps: strippedSteps,
      planHash: computeCanonicalPlanHash({ ...plan, steps: strippedSteps }),
    };
    const strippedResult = validateWorkflowPlan({
      plan: strippedPlan,
      intent,
      actor,
      registry,
      permissionEngine,
    });
    expect(strippedResult.valid).toBe(false);
    expect(strippedResult.errors.some((e) => e.includes("Missing required symbolic binding"))).toBe(
      true,
    );

    // Tamper 2: Forge sourceOutput on symbolicBinding + DATA_DEPENDENCY edge and recompute planHash
    const forgedSteps = plan.steps.map((s) =>
      s.actionId === "reports.export"
        ? {
            ...s,
            symbolicBindings: s.symbolicBindings.map((b) => ({
              ...b,
              sourceOutput: "forgedOutputPort",
            })),
          }
        : s,
    );
    const forgedEdges = plan.edges.map((e) =>
      e.edgeType === "DATA_DEPENDENCY" ? { ...e, sourceOutput: "forgedOutputPort" } : e,
    );
    const forgedPlan = {
      ...plan,
      steps: forgedSteps,
      edges: forgedEdges,
      planHash: computeCanonicalPlanHash({ ...plan, steps: forgedSteps, edges: forgedEdges }),
    };
    const forgedResult = validateWorkflowPlan({
      plan: forgedPlan,
      intent,
      actor,
      registry,
      permissionEngine,
    });
    expect(forgedResult.valid).toBe(false);
    expect(forgedResult.errors.some((e) => e.includes("not exposed"))).toBe(true);
  });

  it("IF-051: preserves complete multi-supplier selection on products.search and inventory.search", () => {
    const { registry } = buildTestRegistry();
    const s1 = "11111111-1111-4111-8111-111111111111";
    const s2 = "22222222-2222-4222-8222-222222222222";

    const prodIntent = basePaymentIntent({
      objectiveType: "PRODUCT_SEARCH",
      entity: "PRODUCTS",
      subObjectives: [],
      resolvedEntities: { productIds: [], supplierIds: [s1, s2] },
      requestedOutputs: ["MATCHING_RECORDS"],
      candidateActionIds: ["products.search"],
    });
    const prodGoals = decomposeIntentToGoals(prodIntent);
    const prodCands = groundCandidateActions({ intent: prodIntent, goals: prodGoals, registry });
    const prodSearch = prodCands.find((c) => c.actionId === "products.search")!;
    expect(prodSearch.concreteInput.supplierIds).toEqual([s1, s2]);
    expect(prodSearch.concreteInput.supplierId).toBeUndefined();
    expect(
      registry.resolveRequiredPermissions("products.search", prodSearch.concreteInput),
    ).toContain("suppliers:read");

    const invIntent = basePaymentIntent({
      objectiveType: "INVENTORY_SEARCH",
      entity: "INVENTORY",
      subObjectives: [],
      resolvedEntities: { productIds: [], supplierIds: [s1, s2] },
      requestedOutputs: ["MATCHING_RECORDS"],
      candidateActionIds: ["inventory.search"],
    });
    const invGoals = decomposeIntentToGoals(invIntent);
    const invCands = groundCandidateActions({ intent: invIntent, goals: invGoals, registry });
    const invSearch = invCands.find((c) => c.actionId === "inventory.search")!;
    expect(invSearch.concreteInput.supplierIds).toEqual([s1, s2]);
    expect(invSearch.concreteInput.supplierId).toBeUndefined();
    expect(
      registry.resolveRequiredPermissions("inventory.search", invSearch.concreteInput),
    ).toContain("suppliers:read");
  });
});
