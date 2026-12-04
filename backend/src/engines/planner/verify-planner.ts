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

/**
 * Canonical RBAC permissions matching prisma/seed/rbac.seed.ts (IF-046).
 */
const CANONICAL_ROLE_PERMISSIONS: Record<RoleCode, readonly PermissionCode[]> = {
  ADMIN: [...PERMISSION_CODES],
  MANAGER: [
    "products:read",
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
    permissions: [...CANONICAL_ROLE_PERMISSIONS[role]],
    sessionId: randomUUID(),
    sessionVersion: 1,
  };
}

export interface MandatoryPlannerCheck {
  caseId: string;
  expectedActions: string[];
  expectedApproval: boolean;
}

export const MANDATORY_PLANNER_CASES: readonly MandatoryPlannerCheck[] = [
  {
    caseId: "eval-01",
    expectedActions: ["payments.analyze_failures", "payments.search", "reports.generate"],
    expectedApproval: false,
  },
  {
    caseId: "eval-02",
    expectedActions: [
      "inventory.calculate_reorder",
      "purchase_orders.create_draft",
      "purchase_orders.create_draft",
    ],
    expectedApproval: true,
  },
  {
    caseId: "eval-03",
    expectedActions: ["products.update_price", "products.update_price"],
    expectedApproval: true,
  },
  {
    caseId: "eval-04",
    expectedActions: ["sales.compare", "sales.get_summary"],
    expectedApproval: false,
  },
  {
    caseId: "eval-07",
    expectedActions: ["reports.generate"],
    expectedApproval: false,
  },
  {
    caseId: "eval-08",
    expectedActions: ["payments.search"],
    expectedApproval: false,
  },
];

export async function runPlannerVerification(
  casesToVerify: readonly MandatoryPlannerCheck[] = MANDATORY_PLANNER_CASES,
) {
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

  // 1. Offline synthetic step-constrained Dijkstra check (IF-043)
  const edges: Record<string, Array<{ to: string; cost: number; id: string }>> = {
    S: [
      { to: "A", cost: 1, id: "s-a" },
      { to: "X", cost: 3, id: "s-x" },
    ],
    A: [{ to: "X", cost: 1, id: "a-x" }],
    X: [{ to: "G", cost: 1, id: "x-g" }],
    G: [],
  };
  const dijkstraCheck = runDijkstraSearch({
    initialState: "S",
    getStateKey: (s) => s,
    isGoal: (s) => s === "G",
    getTransitions: (s) => edges[s] ?? [],
    applyTransition: (_s, e) => e.to,
    getCost: (e) => e.cost,
    getTieBreakKey: (e) => e.id,
    limits: { ...DEFAULT_PLANNER_LIMITS, maxStepsPerPlan: 2 },
  });
  if (
    dijkstraCheck.status !== "FOUND" ||
    dijkstraCheck.totalCost !== 4 ||
    dijkstraCheck.path.map((e) => e.id).join(">") !== "s-x>x-g"
  ) {
    throw new Error(`Constrained Dijkstra counterexample failed: cost=${dijkstraCheck.totalCost}`);
  }

  // 2. Explicit mandatory canonical cases (fail closed if any case is missing or skipped)
  const allCases = loadEvaluationCases();
  const entityResolver = new IntentEntityResolver(services, permissionEngine);
  const referenceInstant = captureReferenceInstant(
    new FixedReferenceClock("2026-12-02T12:00:00.000Z"),
  );

  let plannedCount = 0;
  let lastHash = "";

  for (const spec of casesToVerify) {
    const row = allCases.find((c) => c.id === spec.caseId);
    if (!row) {
      throw new Error(`Mandatory planner verification case '${spec.caseId}' is missing.`);
    }
    const actor = makeActor(row.role);
    const workflowId = randomUUID();
    const validation = await validateAndNormalizeIntent({
      providerOutput: row.providerSample,
      referenceInstant,
      actor,
      businessCtx: { actor, correlationId: randomUUID() },
      workflowId,
      registry,
      permissionEngine,
      entityResolver,
      promptVersion: INTENT_PROMPT_VERSION,
      providerId: "verify-offline",
      modelId: "none",
    });

    if (validation.interpretationStatus !== "READY_FOR_PLANNING" || !validation.intent) {
      throw new Error(
        `Mandatory case '${spec.caseId}' failed intent readiness: ${validation.interpretationStatus}`,
      );
    }

    const result = await planner.planWorkflow({
      workflowId,
      ownerUserId: actor.userId,
      trustedIntent: validation.intent as NormalizedIntent,
      ctx: { actor, correlationId: randomUUID(), workflowId },
    });
    if (result.outcome !== "PLANNED" || !result.plan || !result.plan.validation.valid) {
      throw new Error(`Planner failed for mandatory case '${spec.caseId}': ${result.outcome}`);
    }

    const actualActions = result.plan.steps.map((s) => s.actionId);
    if ([...actualActions].sort().join(",") !== [...spec.expectedActions].sort().join(",")) {
      throw new Error(
        `Case '${spec.caseId}' action mismatch: expected [${spec.expectedActions.join(",")}], got [${actualActions.join(",")}]`,
      );
    }
    const hasApproval = result.plan.approvalRequirements.length > 0;
    if (hasApproval !== spec.expectedApproval) {
      throw new Error(
        `Case '${spec.caseId}' approval mismatch: expected ${spec.expectedApproval}, got ${hasApproval}`,
      );
    }

    const recomputedHash = computeCanonicalPlanHash(result.plan);
    if (recomputedHash !== result.plan.planHash) {
      throw new Error(`Plan hash mismatch for case '${spec.caseId}'`);
    }
    lastHash = recomputedHash;
    plannedCount += 1;
  }

  if (plannedCount !== casesToVerify.length) {
    throw new Error(`Expected ${casesToVerify.length} verified cases, got ${plannedCount}`);
  }

  return {
    verified: true,
    mode: "OFFLINE_SYNTHETIC_AND_CANONICAL_CONTRACTS",
    algorithm: "DIJKSTRA",
    registeredActionsCount: registry.list().length,
    constrainedCounterexampleCost: dijkstraCheck.totalCost,
    plannedCanonicalCases: plannedCount,
    samplePlanHashPrefix: lastHash.slice(0, 16),
  };
}

const isDirectRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].replace(/\\/g, "/").endsWith("verify-planner.ts");

if (isDirectRun) {
  runPlannerVerification()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error(
        JSON.stringify({
          verified: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      process.exitCode = 1;
    });
}
