import type { ActionPrecondition, ScopedFact } from "@intentflow/shared";
import type { GroundedActionCandidate, PlanningState } from "./planner.types.js";

export interface PreconditionEvaluationResult {
  readonly satisfied: boolean;
  readonly requiresFutureApproval: boolean;
  readonly unmetReason?: string;
}

const KNOWN_PRECONDITION_CLASSES = new Set([
  "DATA_DEPENDENCY",
  "AUTHORIZATION",
  "SECURITY_APPROVAL",
  "RESOURCE_STATE",
]);

function matchesFact(
  fact: ScopedFact,
  precondition: ActionPrecondition,
  candidateScopeId: string,
): boolean {
  if (fact.predicate !== precondition.factType) {
    return false;
  }
  // Scope-compatible if exact scope match or cross-domain report/supplier dependency
  if (fact.scopeId === candidateScopeId) {
    return true;
  }
  return (
    precondition.factType === "REPORT_GENERATED" ||
    precondition.factType === "SUPPLIERS_RESOLVED" ||
    precondition.factType === "REPLENISHMENT_CALCULATED"
  );
}

export function evaluatePreconditions(
  candidate: GroundedActionCandidate,
  state: PlanningState,
): PreconditionEvaluationResult {
  let requiresFutureApproval = candidate.approvalPolicy === "REQUIRED";

  for (const precondition of candidate.preconditions) {
    if (!KNOWN_PRECONDITION_CLASSES.has(precondition.preconditionClass)) {
      return {
        satisfied: false,
        requiresFutureApproval,
        unmetReason: `Unknown precondition class '${precondition.preconditionClass}'.`,
      };
    }

    if (precondition.preconditionClass === "SECURITY_APPROVAL") {
      requiresFutureApproval = true;
      continue;
    }

    if (!precondition.required) {
      continue;
    }

    let found = false;
    for (const fact of state.facts.values()) {
      if (matchesFact(fact, precondition, candidate.scopeId)) {
        found = true;
        break;
      }
    }

    if (!found) {
      return {
        satisfied: false,
        requiresFutureApproval,
        unmetReason: `Missing required precondition fact '${precondition.factType}' for scope '${candidate.scopeId}'.`,
      };
    }
  }

  return {
    satisfied: true,
    requiresFutureApproval,
  };
}
