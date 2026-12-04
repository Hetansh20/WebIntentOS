import type { ScopedFact } from "@intentflow/shared";
import type { GroundedActionCandidate, PlanningState } from "./planner.types.js";
import { buildFactKey } from "./state-key.js";

export function applySymbolicEffects(
  state: PlanningState,
  candidate: GroundedActionCandidate,
): PlanningState {
  const nextFacts = new Map<string, ScopedFact>(state.facts);
  for (const effect of candidate.effects) {
    const key = buildFactKey(effect);
    nextFacts.set(key, { ...effect, sourceActionId: candidate.actionId });
  }

  const nextApprovals = candidate.requiresFutureApproval
    ? [...new Set([...state.approvalObligations, candidate.actionId])]
    : state.approvalObligations;

  return {
    facts: nextFacts,
    stepCount: state.stepCount + 1,
    appliedCandidateKeys: [...state.appliedCandidateKeys, candidate.candidateKey],
    approvalObligations: nextApprovals,
  };
}
