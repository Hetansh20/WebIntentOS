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

function matchesFactStrictly(
  fact: ScopedFact,
  precondition: ActionPrecondition,
  candidateScopeId: string,
  candidateDomain: string,
): boolean {
  if (fact.predicate !== precondition.factType) {
    return false;
  }
  if (fact.scopeId !== candidateScopeId) {
    return false;
  }
  // Paginated results cannot satisfy mutation/comparison/report completeness dependencies
  if (
    fact.completeness === "BOUNDED_PAGE" &&
    (candidateDomain === "PURCHASE_ORDERS" ||
      candidateDomain === "REPORTS" ||
      precondition.factType === "PRODUCTS_RESOLVED" ||
      precondition.factType === "REPLENISHMENT_CALCULATED")
  ) {
    return false;
  }
  return true;
}

export function evaluatePreconditions(
  candidate: GroundedActionCandidate,
  state: PlanningState,
): PreconditionEvaluationResult {
  let requiresFutureApproval = candidate.approvalPolicy === "REQUIRED";
  const isExecuteMode = candidate.concreteInput.mode === "EXECUTE";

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

    // In EXECUTE mode, preview fact must already exist in state
    const isRequired =
      precondition.required ||
      (isExecuteMode &&
        (precondition.factType === "PRICE_PREVIEW_AVAILABLE" ||
          precondition.factType === "PURCHASE_ORDER_PREVIEW_AVAILABLE"));

    if (!isRequired) {
      continue;
    }

    let found = false;
    for (const fact of state.facts.values()) {
      if (matchesFactStrictly(fact, precondition, candidate.scopeId, candidate.domain)) {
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
