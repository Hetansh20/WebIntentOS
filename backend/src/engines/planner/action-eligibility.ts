import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import type { GroundedActionCandidate, PlanningState } from "./planner.types.js";
import { evaluatePreconditions } from "./precondition-evaluator.js";
import { buildFactKey } from "./state-key.js";

export interface EligibilityCheckResult {
  readonly eligible: boolean;
  readonly reason?: string;
}

export function evaluateActionEligibility(params: {
  candidate: GroundedActionCandidate;
  state: PlanningState;
  actor: AuthenticatedUser;
  permissionEngine: PermissionEngine;
  registry: ActionRegistry;
}): EligibilityCheckResult {
  const { candidate, state, actor, permissionEngine, registry } = params;

  if (!registry.has(candidate.actionId)) {
    return { eligible: false, reason: `Action '${candidate.actionId}' is not registered.` };
  }

  if (state.appliedCandidateKeys.includes(candidate.candidateKey)) {
    return { eligible: false, reason: "Candidate already applied in current path." };
  }

  const staticPerm = permissionEngine.evaluatePermissions(actor, candidate.requiredPermissions);
  if (!staticPerm.allowed) {
    return {
      eligible: false,
      reason: `Missing permissions: ${staticPerm.missingPermissions.join(", ")}`,
    };
  }

  if (candidate.symbolicBindings.length === 0) {
    try {
      const dynamicPerms = registry.resolveRequiredPermissions(
        candidate.actionId,
        candidate.concreteInput,
      );
      if (dynamicPerms.length > 0) {
        const dynamicCheck = permissionEngine.evaluatePermissions(actor, dynamicPerms);
        if (!dynamicCheck.allowed) {
          return {
            eligible: false,
            reason: `Missing dynamic permissions: ${dynamicCheck.missingPermissions.join(", ")}`,
          };
        }
      }
    } catch {
      return { eligible: false, reason: "Dynamic permission evaluation failed." };
    }
  }

  const preconditionResult = evaluatePreconditions(candidate, state);
  if (!preconditionResult.satisfied) {
    return { eligible: false, reason: preconditionResult.unmetReason };
  }

  // Prune transitions that add zero new scoped facts
  const addsNewFact = candidate.effects.some((effect) => !state.facts.has(buildFactKey(effect)));
  if (!addsNewFact) {
    return { eligible: false, reason: "Transition adds no new scoped facts." };
  }

  return { eligible: true };
}
