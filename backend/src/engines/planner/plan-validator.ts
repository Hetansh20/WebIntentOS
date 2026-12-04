import { isDeepStrictEqual } from "node:util";
import {
  workflowPlanSchema,
  type NormalizedIntent,
  type PlanValidationResult,
  type ScopedFact,
  type WorkflowPlan,
} from "@intentflow/shared";
import { arePortTypesCompatible } from "../action-registry/action-bindings.js";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { groundCandidateActions } from "./action-grounder.js";
import { topologicalSortSteps } from "./dependency-graph.js";
import { applySymbolicEffects } from "./effect-applier.js";
import { decomposeIntentToGoals } from "./goal-decomposer.js";
import { buildInitialPlanningState } from "./initial-state.builder.js";
import { computeCanonicalPlanHash } from "./plan-hash.js";
import { validateTotalPlanCost } from "./planning-cost.js";
import { evaluatePreconditions } from "./precondition-evaluator.js";
import { buildFactKey } from "./state-key.js";

/**
 * Independent semantic & structural PlanValidator (IF-036 & IF-042).
 * Never trusts caller-declared plan.goals or step.expectedEffects; independently derives
 * expected goals and transitions from the trusted NormalizedIntent and ActionRegistry.
 */
export function validateWorkflowPlan(params: {
  plan: WorkflowPlan;
  intent: NormalizedIntent;
  actor: AuthenticatedUser;
  registry: ActionRegistry;
  permissionEngine: PermissionEngine;
}): PlanValidationResult {
  const parsed = workflowPlanSchema.safeParse(params.plan);
  if (!parsed.success) {
    return {
      valid: false,
      structurallyValid: false,
      semanticallyValid: false,
      currentlyAuthorized: false,
      executionBlockedByPhase: true,
      errors: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    };
  }

  const { plan, intent, actor, registry, permissionEngine } = params;
  const errors: string[] = [];

  // 1. Workflow & intent identity binding
  if (plan.workflowId !== intent.workflowId) {
    errors.push(
      `Plan workflowId '${plan.workflowId}' mismatches intent workflowId '${intent.workflowId}'.`,
    );
  }
  if (plan.ownerUserId !== actor.userId) {
    errors.push(`Plan ownerUserId '${plan.ownerUserId}' mismatches actor '${actor.userId}'.`);
  }
  if (plan.intentFingerprint !== intent.canonicalScopeFingerprint) {
    errors.push("Plan intentFingerprint mismatches persisted intent canonicalScopeFingerprint.");
  }
  if (plan.objectiveType !== intent.objectiveType) {
    errors.push(
      `Plan objectiveType '${plan.objectiveType}' mismatches intent '${intent.objectiveType}'.`,
    );
  }
  if (plan.referenceTimestampIso !== intent.referenceTimestampIso) {
    errors.push("Plan referenceTimestampIso mismatches persisted intent referenceTimestampIso.");
  }

  // 2. Independently derive required goals from trusted intent (IF-036)
  const derivedGoals = decomposeIntentToGoals(intent);
  if (!isDeepStrictEqual(plan.goals, derivedGoals)) {
    errors.push("Plan goals do not match goals independently derived from trusted intent.");
  }

  // 3. Recompute and verify canonical planHash (IF-045)
  try {
    const recomputedHash = computeCanonicalPlanHash(plan);
    if (recomputedHash !== plan.planHash) {
      errors.push("Plan hash verification failed (semantic content modified).");
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : "Plan hash canonicalization failed.");
  }

  // 4. Graph & Kahn's topological sort + edge/dependsOnStepIndices consistency
  const topo = topologicalSortSteps(plan.steps, plan.edges);
  if (!topo.acyclic) {
    errors.push("Workflow plan DAG contains a cycle or duplicate step identifier.");
  }
  const stepMap = new Map(plan.steps.map((s) => [s.stepId, s]));

  // 5. Reconstruct authoritative grounded candidates from ActionRegistry + trusted intent
  const authoritativeCandidates = groundCandidateActions({
    intent,
    goals: derivedGoals,
    registry,
  });

  let currentlyAuthorized = true;
  let simState = buildInitialPlanningState(intent);

  for (const stepId of topo.orderedStepIds) {
    const step = stepMap.get(stepId);
    if (!step) continue;

    if (!registry.has(step.actionId)) {
      errors.push(`Unregistered action '${step.actionId}' at step '${step.stepId}'.`);
      continue;
    }
    const meta = registry.getPublicMetadata(step.actionId);

    // Verify authoritative registry metadata (never trust caller-declared step metadata)
    if (meta.version !== step.actionVersion) {
      errors.push(
        `Action '${step.actionId}' version mismatch: expected ${meta.version}, got ${step.actionVersion}.`,
      );
    }
    if (!isDeepStrictEqual(step.cost, meta.cost)) {
      errors.push(`Step '${step.stepId}' cost was tampered with.`);
    }
    if (
      step.sideEffect !== meta.sideEffect ||
      step.riskLevel !== meta.riskLevel ||
      step.approvalPolicy !== meta.approvalPolicy
    ) {
      errors.push(`Step '${step.stepId}' security/side-effect metadata mismatches registry.`);
    }
    if (!isDeepStrictEqual(step.requiredPermissions, meta.requiredPermissions)) {
      errors.push(`Step '${step.stepId}' requiredPermissions mismatch registry.`);
    }
    if (step.verificationStrategy !== meta.verification.strategy) {
      errors.push(`Step '${step.stepId}' verificationStrategy mismatches registry.`);
    }

    // Match step against an authoritative grounded transition
    const stepMode = step.concreteInput.mode;
    const groundedMatch = authoritativeCandidates.find(
      (c) =>
        c.actionId === step.actionId &&
        c.scopeId === step.scopeId &&
        c.concreteInput.mode === stepMode,
    );
    if (!groundedMatch) {
      errors.push(
        `Step '${step.stepId}' (${step.actionId}) does not match any authoritative grounded transition for this intent.`,
      );
      continue;
    }

    if (!isDeepStrictEqual(step.concreteInput, groundedMatch.concreteInput)) {
      errors.push(
        `Step '${step.stepId}' concreteInput deviates from authoritative grounded parameters.`,
      );
    }
    if (!isDeepStrictEqual(step.expectedEffects, groundedMatch.effects)) {
      errors.push(`Step '${step.stepId}' expectedEffects were fabricated or altered.`);
    }
    if (groundedMatch.requiresFutureApproval && !step.requiresFutureApproval) {
      errors.push(
        `Approval-required step '${step.stepId}' is missing requiresFutureApproval=true.`,
      );
    }

    // Verify permissions
    const permEval = permissionEngine.evaluatePermissions(actor, meta.requiredPermissions);
    if (!permEval.allowed) {
      currentlyAuthorized = false;
      errors.push(
        `Actor lacks required permissions [${permEval.missingPermissions.join(", ")}] for '${step.actionId}'.`,
      );
    }
    if (step.symbolicBindings.length === 0) {
      try {
        registry.validateInput(step.actionId, step.concreteInput);
        const dynPerms = registry.resolveRequiredPermissions(step.actionId, step.concreteInput);
        if (dynPerms.length > 0) {
          const dynEval = permissionEngine.evaluatePermissions(actor, dynPerms);
          if (!dynEval.allowed) {
            currentlyAuthorized = false;
            errors.push(
              `Actor lacks dynamic permissions [${dynEval.missingPermissions.join(", ")}] for '${step.actionId}'.`,
            );
          }
        }
      } catch (err) {
        errors.push(
          `Step '${step.stepId}' input validation failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // Verify symbolic bindings, dependsOnStepIndices, and edge agreement (IF-050)
    const incomingEdges = plan.edges.filter((e) => e.toStepId === step.stepId);
    const edgeSourcesForStep = new Set(incomingEdges.map((e) => e.fromStepId));
    const declaredSources = new Set(step.dependsOnStepIds);
    if (!isDeepStrictEqual([...edgeSourcesForStep].sort(), [...declaredSources].sort())) {
      errors.push(`Step '${step.stepId}' dependsOnStepIds disagrees with plan edges.`);
    }
    const expectedIndices = [...declaredSources]
      .map((id) => stepMap.get(id)?.stepIndex)
      .filter((idx): idx is number => idx !== undefined)
      .sort((a, b) => a - b);
    if (
      !isDeepStrictEqual(
        [...step.dependsOnStepIndices].sort((a, b) => a - b),
        expectedIndices,
      )
    ) {
      errors.push(`Step '${step.stepId}' dependsOnStepIndices disagrees with dependsOnStepIds.`);
    }

    const expectedReqByTarget = new Map(
      groundedMatch.symbolicBindings.map((req) => [req.targetInput, req]),
    );
    const seenTargets = new Set<string>();
    const actualBindingByTarget = new Map<string, (typeof step.symbolicBindings)[number]>();

    for (const binding of step.symbolicBindings) {
      if (seenTargets.has(binding.targetInput)) {
        errors.push(`Duplicate target binding '${binding.targetInput}' on '${step.stepId}'.`);
      }
      seenTargets.add(binding.targetInput);
      actualBindingByTarget.set(binding.targetInput, binding);

      if (Object.prototype.hasOwnProperty.call(step.concreteInput, binding.targetInput)) {
        errors.push(
          `Conflicting concrete and symbolic binding '${binding.targetInput}' on '${step.stepId}'.`,
        );
      }
      if (binding.scopeId !== step.scopeId) {
        errors.push(`Binding scope '${binding.scopeId}' mismatches step scope '${step.scopeId}'.`);
      }

      const expectedReq = expectedReqByTarget.get(binding.targetInput);
      if (!expectedReq) {
        errors.push(
          `Unexpected symbolic binding '${binding.targetInput}' on '${step.stepId}' not present in grounded action.`,
        );
      } else {
        if (binding.portType !== expectedReq.requiredPortType) {
          errors.push(
            `Symbolic binding '${binding.targetInput}' portType '${binding.portType}' mismatches expected '${expectedReq.requiredPortType}'.`,
          );
        }
        if (binding.scopeId !== expectedReq.scopeId) {
          errors.push(
            `Symbolic binding '${binding.targetInput}' scopeId '${binding.scopeId}' mismatches expected '${expectedReq.scopeId}'.`,
          );
        }
      }

      const sourceStep = stepMap.get(binding.sourceStepId);
      if (!sourceStep || sourceStep.stepIndex >= step.stepIndex) {
        errors.push(
          `Binding source '${binding.sourceStepId}' is missing or does not precede '${step.stepId}'.`,
        );
      } else {
        if (sourceStep.actionId !== binding.sourceActionId) {
          errors.push(
            `Binding sourceActionId '${binding.sourceActionId}' mismatches step '${sourceStep.stepId}' action '${sourceStep.actionId}'.`,
          );
        }
        if (!edgeSourcesForStep.has(sourceStep.stepId)) {
          errors.push(`Missing dependency edge from '${sourceStep.stepId}' to '${step.stepId}'.`);
        }
        if (
          expectedReq &&
          !sourceStep.expectedEffects.some(
            (ef) =>
              ef.predicate === expectedReq.requiredFactPredicate &&
              ef.scopeId === expectedReq.scopeId,
          )
        ) {
          errors.push(
            `Binding source step '${sourceStep.stepId}' does not produce required fact '${expectedReq.requiredFactPredicate}' in scope '${expectedReq.scopeId}'.`,
          );
        }
        if (registry.has(sourceStep.actionId)) {
          const sourceMeta = registry.getPublicMetadata(sourceStep.actionId);
          const sourcePort = sourceMeta.outputPorts.find((p) => p.key === binding.sourceOutput);
          const targetPort = meta.inputPorts.find((p) => p.key === binding.targetInput);
          if (!sourcePort) {
            errors.push(
              `Binding sourceOutput '${binding.sourceOutput}' is not exposed by '${sourceStep.actionId}'.`,
            );
          } else if (!targetPort) {
            errors.push(
              `Binding targetInput '${binding.targetInput}' is not an input port of '${step.actionId}'.`,
            );
          } else {
            const portCompatible =
              arePortTypesCompatible(sourcePort.type, targetPort.type) ||
              (targetPort.type === "CONFIRMATION_ID" &&
                sourcePort.type === "MUTATION_PREVIEW_RESULT");
            if (!portCompatible || targetPort.type !== binding.portType) {
              errors.push(
                `Incompatible port binding '${sourceStep.actionId}.${sourcePort.key}' (${sourcePort.type}) -> '${step.actionId}.${targetPort.key}' (${targetPort.type} vs ${binding.portType}).`,
              );
            }
          }
        }
      }

      const matchingDataEdge = incomingEdges.some(
        (e) =>
          e.edgeType === "DATA_DEPENDENCY" &&
          e.fromStepId === binding.sourceStepId &&
          e.portType === binding.portType &&
          e.sourceOutput === binding.sourceOutput &&
          e.targetInput === binding.targetInput,
      );
      if (!matchingDataEdge) {
        errors.push(
          `Missing matching DATA_DEPENDENCY edge for binding '${binding.sourceStepId}.${binding.sourceOutput}' -> '${step.stepId}.${binding.targetInput}'.`,
        );
      }
    }

    for (const req of groundedMatch.symbolicBindings) {
      if (!actualBindingByTarget.has(req.targetInput)) {
        errors.push(
          `Missing required symbolic binding '${req.targetInput}' on step '${step.stepId}' (${step.actionId}).`,
        );
      }
    }

    for (const edge of incomingEdges) {
      if (edge.edgeType === "DATA_DEPENDENCY") {
        const matched = step.symbolicBindings.some(
          (b) =>
            b.sourceStepId === edge.fromStepId &&
            b.targetInput === edge.targetInput &&
            b.sourceOutput === edge.sourceOutput &&
            b.portType === edge.portType,
        );
        if (!matched) {
          errors.push(
            `Orphan or mismatched DATA_DEPENDENCY edge from '${edge.fromStepId}' to '${step.stepId}'.`,
          );
        }
      }
    }

    // Replay preconditions & authoritative effects in topological order
    const preEval = evaluatePreconditions(groundedMatch, simState);
    if (!preEval.satisfied) {
      errors.push(preEval.unmetReason ?? `Preconditions failed at step '${step.stepId}'.`);
    }
    simState = applySymbolicEffects(simState, groundedMatch);
  }

  // 6. Verify total cost matches sum of registry step costs
  try {
    const computedCost = validateTotalPlanCost(plan.steps.map((s) => s.cost));
    if (computedCost !== plan.totalCost) {
      errors.push(
        `Plan totalCost (${plan.totalCost}) does not equal sum of step costs (${computedCost}).`,
      );
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : "Invalid step cost.");
  }

  // 7. Verify all independently derived goals are satisfied by simulated authoritative facts
  for (const goal of derivedGoals) {
    for (const reqFact of goal.requiredFacts) {
      const key = buildFactKey(reqFact);
      const achieved: ScopedFact | undefined = simState.facts.get(key);
      if (!achieved) {
        errors.push(
          `Required goal fact '${reqFact.predicate}' for scope '${reqFact.scopeId}' is not satisfied.`,
        );
      }
    }
  }

  const structurallyValid = topo.acyclic && errors.length === 0;
  const semanticallyValid = errors.length === 0;

  return {
    valid: structurallyValid && semanticallyValid && currentlyAuthorized,
    structurallyValid,
    semanticallyValid,
    currentlyAuthorized,
    executionBlockedByPhase: true,
    errors,
  };
}
