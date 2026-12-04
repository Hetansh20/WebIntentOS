import type {
  AlternativePlanSummary,
  OptimalityClassification,
  PlanExplanation,
  PlanStep,
  PlanningGoal,
} from "@intentflow/shared";

export function buildPlanExplanation(params: {
  goals: readonly PlanningGoal[];
  steps: readonly PlanStep[];
  totalCost: number;
  optimality: OptimalityClassification;
  alternatives: readonly AlternativePlanSummary[];
}): PlanExplanation {
  const selectedActionIds = params.steps.map((s) => s.actionId);
  const reusedOutputs = params.steps.flatMap((s) =>
    s.symbolicBindings.map(
      (b) => `${b.sourceStepId}.${b.sourceOutput}->${s.stepId}.${b.targetInput}`,
    ),
  );
  const requiredApprovals = params.steps
    .filter((s) => s.requiresFutureApproval)
    .map((s) => s.actionId);
  const avoidedRedundantActions: string[] = [];

  if (
    selectedActionIds.includes("inventory.calculate_reorder") &&
    !selectedActionIds.includes("inventory.search")
  ) {
    avoidedRedundantActions.push("inventory.search");
  }
  if (
    selectedActionIds.includes("inventory.calculate_reorder") &&
    !selectedActionIds.includes("suppliers.resolve") &&
    !params.goals.some((g) => g.objectiveType === "SUPPLIER_RESOLUTION")
  ) {
    avoidedRedundantActions.push("suppliers.resolve");
  }

  const runtimeChecksRequired = [
    "Revalidate active session, user status, and DB permissions prior to execution.",
    ...(requiredApprovals.length > 0
      ? [
          "Obtain explicit non-expired human approval bound to exact preview snapshot before mutation.",
        ]
      : []),
    "Verify post-execution database/artifact state via StateVerificationEngine.",
  ];

  const bestAlt = params.alternatives[0];
  const altClause = bestAlt
    ? ` Best discovered alternative costs ${bestAlt.totalCost} (${bestAlt.costDelta} higher).`
    : " No lower-or-equal alternative path was discovered within the bounded search.";

  const summary = `Selected ${params.steps.length}-step plan [${selectedActionIds.join(" -> ")}] with heuristic cost ${params.totalCost} (${params.optimality}) covering ${params.goals.length} goal(s).${altClause}`;

  return {
    summary,
    requiredGoalCount: params.goals.length,
    selectedActionIds,
    totalHeuristicCost: params.totalCost,
    stepCount: params.steps.length,
    reusedOutputs,
    avoidedRedundantActions,
    requiredApprovals,
    runtimeChecksRequired,
    optimality: params.optimality,
  };
}
