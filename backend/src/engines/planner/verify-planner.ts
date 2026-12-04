import { randomUUID } from "node:crypto";
import {
  PERMISSION_CODES,
  type NormalizedIntent,
  type PermissionCode,
  type RoleCode,
} from "@intentflow/shared";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { createActionRegistry } from "../action-registry/action-registry.factory.js";
import type { ExecutionContextResolver } from "../action-registry/action.types.js";
import { loadEvaluationCases } from "../intent/evaluation.js";
import { IntentEntityResolver } from "../intent/entity-resolver.js";
import { validateAndNormalizeIntent } from "../intent/intent.validator.js";
import { INTENT_PROMPT_VERSION } from "../intent/prompts/intent-interpreter.v1.js";
import { captureReferenceInstant, FixedReferenceClock } from "../intent/reference-clock.js";
import { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { buildBusinessServices } from "../../modules/business.wiring.js";
import { createPlannerEngine } from "./planner.factory.js";
import { computeCanonicalPlanHash } from "./plan-hash.js";
import { runDijkstraSearch } from "./dijkstra-search.js";
import { DEFAULT_PLANNER_LIMITS } from "./planner.types.js";

const ROLE_PERMISSIONS: Record<RoleCode, readonly PermissionCode[]> = {
  ADMIN: [...PERMISSION_CODES],
  MANAGER: [
    "products:read",
    "products:update_price",
    "inventory:read",
    "suppliers:read",
    "orders:read",
    "payments:read",
    "sales:read",
    "purchase_orders:create",
    "reports:generate",
    "reports:export",
    "workflows:create",
  ],
  VIEWER: [
    "products:read",
    "inventory:read",
    "suppliers:read",
    "orders:read",
    "payments:read",
    "sales:read",
    "workflows:create",
  ],
};

function makeActor(role: RoleCode): AuthenticatedUser {
  return {
    userId: `00000000-0000-4000-8000-00000000000${role === "ADMIN" ? "1" : role === "MANAGER" ? "2" : "3"}`,
    email: `${role.toLowerCase()}@intentflow.demo`,
    name: role,
    role,
    permissions: [...ROLE_PERMISSIONS[role]],
    sessionId: randomUUID(),
    sessionVersion: 1,
  };
}

async function main() {
  const permissionEngine = new PermissionEngine();
  const offlinePrisma = {
    category: {
      findMany: async () => [
        {
          id: "00000000-0000-4000-8000-000000000010",
          slug: "skincare",
          name: "Skincare",
          _count: { products: 6 },
        },
      ],
      count: async () => 1,
    },
    product: { findMany: async () => [] },
    supplier: { findMany: async () => [] },
  } as unknown as PrismaClient;
  const services = buildBusinessServices(offlinePrisma, { permissionEngine });
  const registry = createActionRegistry(services, permissionEngine, { prisma: offlinePrisma });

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

  // 1. Verify synthetic Dijkstra correctness (greedy trap: 1-step cost 10 vs 2-step cost 4)
  const edges: Record<string, Array<{ to: string; cost: number; id: string }>> = {
    START: [
      { to: "GOAL", cost: 10, id: "direct-expensive" },
      { to: "MID", cost: 2, id: "step-a" },
    ],
    MID: [{ to: "GOAL", cost: 2, id: "step-b" }],
    GOAL: [],
  };
  const dijkstraCheck = runDijkstraSearch({
    initialState: "START",
    getStateKey: (s) => s,
    isGoal: (s) => s === "GOAL",
    getTransitions: (s) => edges[s] ?? [],
    applyTransition: (_s, e) => e.to,
    getCost: (e) => e.cost,
    getTieBreakKey: (e) => e.id,
    limits: DEFAULT_PLANNER_LIMITS,
  });
  if (dijkstraCheck.status !== "FOUND" || dijkstraCheck.totalCost !== 4) {
    throw new Error(`Dijkstra synthetic check failed: cost=${dijkstraCheck.totalCost}`);
  }

  // 2. Verify canonical ready-for-planning cases from evaluation fixtures
  const cases = loadEvaluationCases().filter((c) => c.expectedStatus === "READY_FOR_PLANNING");
  const entityResolver = new IntentEntityResolver(services, permissionEngine);
  const referenceInstant = captureReferenceInstant(
    new FixedReferenceClock("2026-12-02T12:00:00.000Z"),
  );

  let plannedCount = 0;
  let lastHash = "";
  for (const row of cases.slice(0, 6)) {
    const actor = makeActor(row.role);
    const validation = await validateAndNormalizeIntent({
      providerOutput: row.providerSample,
      referenceInstant,
      actor,
      businessCtx: { actor, correlationId: randomUUID() },
      workflowId: randomUUID(),
      registry,
      permissionEngine,
      entityResolver,
      promptVersion: INTENT_PROMPT_VERSION,
      providerId: "verify-static",
      modelId: "none",
    });

    if (validation.interpretationStatus === "READY_FOR_PLANNING" && validation.intent) {
      const workflowId = randomUUID();
      const result = await planner.planWorkflow({
        workflowId,
        ownerUserId: actor.userId,
        trustedIntent: validation.intent as NormalizedIntent,
        ctx: { actor, correlationId: randomUUID(), workflowId },
      });
      if (result.outcome !== "PLANNED" || !result.plan || !result.plan.validation.valid) {
        throw new Error(`Planner failed for case ${row.id}: ${result.outcome}`);
      }
      const recomputedHash = computeCanonicalPlanHash({
        schemaVersion: result.plan.schemaVersion,
        workflowId: result.plan.workflowId,
        objectiveType: result.plan.objectiveType,
        referenceTimestampIso: result.plan.referenceTimestampIso,
        registryVersion: result.plan.registryVersion,
        costModelVersion: result.plan.costModelVersion,
        goals: result.plan.goals,
        steps: result.plan.steps,
        edges: result.plan.edges,
        totalCost: result.plan.totalCost,
        optimization: result.plan.optimization,
        alternatives: result.plan.alternatives,
        explanation: result.plan.explanation,
        approvalRequirements: result.plan.approvalRequirements,
        executionConstraints: result.plan.executionConstraints,
      });
      if (recomputedHash !== result.plan.planHash) {
        throw new Error(`Plan hash mismatch for case ${row.id}`);
      }
      lastHash = recomputedHash;
      plannedCount += 1;
    }
  }

  console.log(
    JSON.stringify(
      {
        verified: true,
        algorithm: "DIJKSTRA",
        registeredActionsCount: registry.list().length,
        syntheticOracleCost: dijkstraCheck.totalCost,
        plannedCanonicalCases: plannedCount,
        samplePlanHashPrefix: lastHash.slice(0, 16),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(
    JSON.stringify({ verified: false, error: err instanceof Error ? err.message : String(err) }),
  );
  process.exitCode = 1;
});
