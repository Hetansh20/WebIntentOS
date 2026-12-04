import type { NormalizedIntent, ScopedFact } from "@intentflow/shared";
import { buildIntentDomainScopes } from "./goal-decomposer.js";
import type { PlanningState } from "./planner.types.js";
import { buildFactKey } from "./state-key.js";

/**
 * Constructs initial abstract planning state strictly from verified interpretation-time facts.
 * A non-empty resolved productIds array only establishes COMPLETE_SELECTION when no broader
 * category/attribute filter scope is present (preventing partial-page IDs from satisfying bulk scopes).
 */
export function buildInitialPlanningState(intent: NormalizedIntent): PlanningState {
  const facts = new Map<string, ScopedFact>();
  const scopes = buildIntentDomainScopes(intent);

  const hasBulkProductFilter =
    typeof intent.normalizedFilters.categorySlug === "string" ||
    typeof intent.normalizedFilters.isPremium === "boolean" ||
    typeof intent.normalizedFilters.isActive === "boolean" ||
    typeof intent.normalizedFilters.search === "string";

  if (intent.resolvedEntities.productIds.length > 0 && !hasBulkProductFilter) {
    const fact: ScopedFact = {
      predicate: "PRODUCTS_RESOLVED",
      domain: "PRODUCTS",
      scopeId: scopes.productScopeId,
      completeness: "COMPLETE_SELECTION",
      qualifiers: {},
    };
    facts.set(buildFactKey(fact), fact);
  }

  if (intent.resolvedEntities.supplierIds.length > 0) {
    const fact: ScopedFact = {
      predicate: "SUPPLIERS_RESOLVED",
      domain: "SUPPLIERS",
      scopeId: scopes.supplierScopeId,
      completeness: "COMPLETE_SELECTION",
      qualifiers: {},
    };
    facts.set(buildFactKey(fact), fact);
  }

  if (intent.resolvedEntities.reportId) {
    const fact: ScopedFact = {
      predicate: "REPORT_GENERATED",
      domain: "REPORTS",
      scopeId: scopes.reportScopeId,
      completeness: "AGGREGATE_COMPLETE",
      qualifiers: {},
    };
    facts.set(buildFactKey(fact), fact);
  }

  return {
    facts,
    stepCount: 0,
    appliedCandidateKeys: [],
    approvalObligations: [],
  };
}
