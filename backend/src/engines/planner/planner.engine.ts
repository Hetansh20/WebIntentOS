import crypto from "node:crypto";
import {
  PLAN_ERROR_CODES,
  normalizedIntentSchema,
  type NormalizedIntent,
  type PlanningGoal,
  type PlanningOutcomeStatus,
  type SearchStatistics,
  type WorkflowPlan,
} from "@intentflow/shared";
import { ActionRegistryError } from "../action-registry/action-registry.errors.js";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type {
  ActionExecutionContext,
  ExecutionContextResolver,
} from "../action-registry/action.types.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { evaluateActionEligibility } from "./action-eligibility.js";
import { groundCandidateActions } from "./action-grounder.js";
import { discoverAlternativePlans } from "./alternative-plans.js";
import { runDijkstraSearch } from "./dijkstra-search.js";
import { applySymbolicEffects } from "./effect-applier.js";
import { decomposeIntentToGoals } from "./goal-decomposer.js";
import { buildInitialPlanningState } from "./initial-state.builder.js";
import { buildValidatedWorkflowPlan } from "./plan-builder.js";
import { PlannerError } from "./planner.errors.js";
import {
  DEFAULT_PLANNER_LIMITS,
  type DijkstraSearchParams,
  type GroundedActionCandidate,
  type PlannerLimits,
  type PlanningState,
} from "./planner.types.js";
import { validateAndComputeStepCost } from "./planning-cost.js";
import { buildFactKey, computeCanonicalStateKey } from "./state-key.js";

export interface PlanWorkflowResult {
  readonly authorizationActor: AuthenticatedUser;
  readonly outcome: PlanningOutcomeStatus;
  readonly plan: WorkflowPlan | null;
  readonly diagnostics: SearchStatistics | null;
}

function isGoalSatisfied(state: PlanningState, goals: readonly PlanningGoal[]): boolean {
  for (const goal of goals) {
    for (const reqFact of goal.requiredFacts) {
      if (!state.facts.has(buildFactKey(reqFact))) {
        return false;
      }
    }
  }
  return true;
}

export function computeActionRegistryVersion(registry: ActionRegistry): string {
  const digest = crypto
    .createHash("sha256")
    .update(
      JSON.stringify(
        registry.list().map((m) => ({
          id: m.id,
          version: m.version,
          cost: m.cost,
          requiredPermissions: m.requiredPermissions,
          preconditions: m.preconditions,
          effects: m.effects,
          inputPorts: m.inputPorts,
          outputPorts: m.outputPorts,
          approvalPolicy: m.approvalPolicy,
          sideEffect: m.sideEffect,
        })),
      ),
    )
    .digest("hex")
    .slice(0, 16);
  return `registry-${digest}`;
}

export class PlannerEngine {
  private readonly registry: ActionRegistry;
  private readonly permissionEngine: PermissionEngine;
  private readonly executionContextResolver: ExecutionContextResolver;
  private readonly limits: PlannerLimits;
  private readonly nowMs: () => number;

  constructor(params: {
    registry: ActionRegistry;
    permissionEngine: PermissionEngine;
    executionContextResolver: ExecutionContextResolver;
    limits?: PlannerLimits;
    nowMs?: () => number;
  }) {
    this.registry = params.registry;
    this.permissionEngine = params.permissionEngine;
    this.executionContextResolver = params.executionContextResolver;
    this.limits = params.limits ?? DEFAULT_PLANNER_LIMITS;
    this.nowMs = params.nowMs ?? (() => performance.now());
  }

  private computeRegistryVersion(): string {
    return computeActionRegistryVersion(this.registry);
  }

  async resolveAuthorizedContext(
    ctx: ActionExecutionContext,
    ownerUserId: string,
  ): Promise<ActionExecutionContext> {
    let trusted: ActionExecutionContext;
    try {
      trusted = await this.executionContextResolver.resolveExecutionContext(ctx);
    } catch (error) {
      throw new PlannerError({
        statusCode: error instanceof ActionRegistryError ? error.statusCode : 503,
        code: PLAN_ERROR_CODES.PLAN_PERMISSION_DENIED,
        message: "Current session authorization could not be established.",
        classification: "AUTHORIZATION",
      });
    }

    if (trusted.actor.userId !== ownerUserId) {
      throw new PlannerError({
        statusCode: 403,
        code: PLAN_ERROR_CODES.PLAN_PERMISSION_DENIED,
        message: "Workflow does not belong to the authenticated user.",
        classification: "AUTHORIZATION",
      });
    }

    if (!this.permissionEngine.evaluatePermissions(trusted.actor, ["workflows:create"]).allowed) {
      throw new PlannerError({
        statusCode: 403,
        code: PLAN_ERROR_CODES.PLAN_PERMISSION_DENIED,
        message: "Current account lacks permission to plan workflows.",
        classification: "AUTHORIZATION",
      });
    }

    return trusted;
  }

  async planWorkflow(params: {
    workflowId: string;
    ownerUserId: string;
    trustedIntent: unknown;
    ctx: ActionExecutionContext;
  }): Promise<PlanWorkflowResult> {
    const initialCtx = await this.resolveAuthorizedContext(params.ctx, params.ownerUserId);

    const parsedIntent = normalizedIntentSchema.safeParse(params.trustedIntent);
    if (!parsedIntent.success) {
      throw new PlannerError({
        statusCode: 422,
        code: PLAN_ERROR_CODES.PLAN_INTENT_INVALID,
        message: "Persisted intent contract failed planner validation.",
        classification: "VALIDATION",
        details: { issues: parsedIntent.error.issues },
      });
    }
    const intent: NormalizedIntent = parsedIntent.data;
    if (intent.workflowId !== params.workflowId) {
      throw new PlannerError({
        statusCode: 422,
        code: PLAN_ERROR_CODES.PLAN_INTENT_INVALID,
        message: `Persisted intent workflowId '${intent.workflowId}' mismatches target workflow '${params.workflowId}'.`,
        classification: "VALIDATION",
      });
    }
    const planningDeadlineMs = this.nowMs() + this.limits.timeoutMs;

    const goals = decomposeIntentToGoals(intent);
    const initialState = buildInitialPlanningState(intent);
    const groundedCandidates = groundCandidateActions({
      intent,
      goals,
      registry: this.registry,
    });

    // Check upfront if any required candidate is blocked strictly by actor permissions
    const requiredActionIds = new Set(intent.candidateActionIds);
    for (const candidate of groundedCandidates) {
      if (requiredActionIds.has(candidate.actionId)) {
        const perm = this.permissionEngine.evaluatePermissions(
          initialCtx.actor,
          candidate.requiredPermissions,
        );
        if (!perm.allowed) {
          return {
            authorizationActor: initialCtx.actor,
            outcome: "PERMISSION_DENIED",
            plan: null,
            diagnostics: null,
          };
        }
      }
    }

    const baseSearchParams: DijkstraSearchParams<PlanningState, GroundedActionCandidate> = {
      initialState,
      getStateKey: computeCanonicalStateKey,
      isGoal: (state) => isGoalSatisfied(state, goals),
      getTransitions: (state) =>
        groundedCandidates.filter(
          (candidate) =>
            evaluateActionEligibility({
              candidate,
              state,
              actor: initialCtx.actor,
              permissionEngine: this.permissionEngine,
              registry: this.registry,
            }).eligible,
        ),
      applyTransition: applySymbolicEffects,
      getCost: (candidate) => validateAndComputeStepCost(candidate.cost),
      getTieBreakKey: (candidate) => candidate.candidateKey,
      limits: this.limits,
      nowMs: this.nowMs,
    };

    const searchResult = runDijkstraSearch(baseSearchParams);
    const statistics: SearchStatistics = {
      algorithm: "DIJKSTRA",
      optimality: searchResult.optimality,
      terminationReason: searchResult.terminationReason,
      expandedStates: searchResult.expandedStates,
      generatedTransitions: searchResult.generatedTransitions,
      prunedTransitions: searchResult.prunedTransitions,
      groundedCandidatesCount: groundedCandidates.length,
      elapsedMs: searchResult.elapsedMs,
      limits: { ...this.limits },
    };

    if (searchResult.status === "LIMIT_REACHED") {
      return {
        authorizationActor: initialCtx.actor,
        outcome: "SEARCH_LIMIT_REACHED",
        plan: null,
        diagnostics: statistics,
      };
    }

    if (searchResult.status !== "FOUND" || searchResult.path.length === 0) {
      // Distinguish permission-blocked from impossible graph
      const anyBlockedByPerm = groundedCandidates.some(
        (c) =>
          !this.permissionEngine.evaluatePermissions(initialCtx.actor, c.requiredPermissions)
            .allowed,
      );
      return {
        authorizationActor: initialCtx.actor,
        outcome: anyBlockedByPerm ? "PERMISSION_DENIED" : "NO_FEASIBLE_PLAN",
        plan: null,
        diagnostics: statistics,
      };
    }

    const alternatives = discoverAlternativePlans({
      baseSearchParams,
      optimalPath: searchResult.path,
      optimalCost: searchResult.totalCost,
      remainingExpandedBudget: Math.max(
        0,
        this.limits.maxExpandedStates - searchResult.expandedStates,
      ),
      remainingTransitionBudget: Math.max(
        0,
        this.limits.maxGeneratedTransitions - searchResult.generatedTransitions,
      ),
      deadlineMs: planningDeadlineMs,
      validateCandidatePath: (altPath, altCost) => {
        const altCandidatePlan = buildValidatedWorkflowPlan({
          workflowId: params.workflowId,
          ownerUserId: params.ownerUserId,
          intent,
          goals,
          initialState,
          selectedPath: altPath,
          totalCost: altCost,
          statistics,
          alternatives: [],
          registryVersion: this.computeRegistryVersion(),
          actor: initialCtx.actor,
          registry: this.registry,
          permissionEngine: this.permissionEngine,
        });
        return altCandidatePlan.validation.valid;
      },
    });

    // Revalidate authorization before committing plan
    const freshCtx = await this.resolveAuthorizedContext(params.ctx, params.ownerUserId);

    const plan = buildValidatedWorkflowPlan({
      workflowId: params.workflowId,
      ownerUserId: params.ownerUserId,
      intent,
      goals,
      initialState,
      selectedPath: searchResult.path,
      totalCost: searchResult.totalCost,
      statistics,
      alternatives,
      registryVersion: this.computeRegistryVersion(),
      actor: freshCtx.actor,
      registry: this.registry,
      permissionEngine: this.permissionEngine,
    });

    if (!plan.validation.valid) {
      return {
        authorizationActor: freshCtx.actor,
        outcome: plan.validation.currentlyAuthorized
          ? "PLAN_VALIDATION_FAILED"
          : "PERMISSION_DENIED",
        plan: null,
        diagnostics: statistics,
      };
    }

    return {
      authorizationActor: freshCtx.actor,
      outcome: "PLANNED",
      plan,
      diagnostics: statistics,
    };
  }
}
