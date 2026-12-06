import type { OptimizationExplanationDto, PlanOptimality } from "@intentflow/shared";

interface RawPlanStep {
  stepId?: string;
  actionId?: string;
  estimatedCost?: number;
  dependsOn?: string[];
  reason?: string;
}

interface RawRejectedCandidate {
  actionId?: string;
  reason?: string;
  estimatedCost?: number;
}

interface RawPlan {
  optimality?: string;
  totalCost?: number;
  steps?: RawPlanStep[];
  rejectedCandidates?: RawRejectedCandidate[];
  explanation?: string;
}

function normalizeOptimality(raw: string | undefined): PlanOptimality {
  if (raw === "OPTIMAL" || raw === "BOUNDED" || raw === "HEURISTIC" || raw === "NOT_OPTIMAL") {
    return raw;
  }
  return "BOUNDED";
}

function optimalityLabelFor(opt: PlanOptimality): string {
  switch (opt) {
    case "OPTIMAL":
      return "Proven Optimal (Dijkstra / Shortest-Cost DAG)";
    case "BOUNDED":
      return "Bounded-Optimal (Policy-Constrained Plan)";
    case "HEURISTIC":
      return "Heuristic Plan (Fallback Selection)";
    case "NOT_OPTIMAL":
      return "Sub-Optimal / Incomplete Plan";
  }
}

export function buildOptimizationExplanation(params: {
  workflowId: string;
  planJson: unknown;
  planHash: string | null;
  planVersion: number | null;
  executionDurationMs: number | null;
}): OptimizationExplanationDto | null {
  if (!params.planJson || typeof params.planJson !== "object" || Array.isArray(params.planJson)) {
    return null;
  }
  const raw = params.planJson as RawPlan;
  const steps = Array.isArray(raw.steps) ? raw.steps : [];
  const selectedActions = steps
    .map((s) => (typeof s.actionId === "string" ? s.actionId : null))
    .filter((id): id is string => id !== null);
  const totalCostUnits =
    typeof raw.totalCost === "number" && Number.isFinite(raw.totalCost) && raw.totalCost >= 0
      ? raw.totalCost
      : steps.reduce(
          (acc, s) => acc + (typeof s.estimatedCost === "number" ? s.estimatedCost : 1),
          0,
        );

  const optimality = normalizeOptimality(raw.optimality);
  const rejectedAlternatives = Array.isArray(raw.rejectedCandidates)
    ? raw.rejectedCandidates
        .filter((c) => typeof c.actionId === "string" && typeof c.reason === "string")
        .map((c) => ({
          actionId: c.actionId!,
          reason: c.reason!,
          ...(typeof c.estimatedCost === "number" ? { estimatedCostUnits: c.estimatedCost } : {}),
        }))
    : [];

  const rationale =
    typeof raw.explanation === "string" && raw.explanation.trim().length > 0
      ? raw.explanation
      : `Selected ${selectedActions.length} allowlisted action(s) (${selectedActions.join(" -> ") || "none"}) at ${totalCostUnits} deterministic planner cost unit(s) under ${optimality} search.`;

  return {
    workflowId: params.workflowId,
    planVersion: params.planVersion ?? 1,
    planHash: params.planHash ?? "unexecuted",
    optimality,
    optimalityLabel: optimalityLabelFor(optimality),
    totalCostUnits,
    totalDurationMs:
      typeof params.executionDurationMs === "number" && params.executionDurationMs >= 0
        ? params.executionDurationMs
        : null,
    stepCount: selectedActions.length,
    selectedActions,
    rejectedAlternatives,
    rationale,
  };
}
