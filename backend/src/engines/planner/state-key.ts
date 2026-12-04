import crypto from "node:crypto";
import type { ScopedFact } from "@intentflow/shared";
import type { PlanningState } from "./planner.types.js";

export function buildFactKey(fact: ScopedFact): string {
  const qualifierEntries = Object.entries(fact.qualifiers)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  return `${fact.predicate}|${fact.domain}|${fact.scopeId}|${fact.completeness}|${qualifierEntries}`;
}

export function computeCanonicalStateKey(state: PlanningState): string {
  const factKeys = [...state.facts.keys()].sort((a, b) => a.localeCompare(b));
  const approvals = [...new Set(state.approvalObligations)].sort((a, b) => a.localeCompare(b));
  const applied = [...new Set(state.appliedCandidateKeys)].sort((a, b) => a.localeCompare(b));
  const canonical = JSON.stringify({
    facts: factKeys,
    approvals,
    applied,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}
