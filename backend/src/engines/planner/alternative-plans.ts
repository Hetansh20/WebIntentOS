import type { AlternativePlanSummary } from "@intentflow/shared";
import { runDijkstraSearch } from "./dijkstra-search.js";
import type {
  DijkstraSearchParams,
  GroundedActionCandidate,
  PlanningState,
} from "./planner.types.js";

export function discoverAlternativePlans(params: {
  baseSearchParams: DijkstraSearchParams<PlanningState, GroundedActionCandidate>;
  optimalPath: readonly GroundedActionCandidate[];
  optimalCost: number;
}): AlternativePlanSummary[] {
  const { baseSearchParams, optimalPath, optimalCost } = params;
  if (optimalPath.length === 0 || baseSearchParams.limits.maxAlternatives <= 0) {
    return [];
  }

  const optimalSignature = optimalPath.map((a) => a.candidateKey).join(">");
  const seenSignatures = new Set<string>([optimalSignature]);
  const found: Array<{
    totalCost: number;
    stepCount: number;
    actionIds: GroundedActionCandidate["actionId"][];
    signature: string;
    excludedAction: string;
  }> = [];

  for (const excluded of optimalPath) {
    const altResult = runDijkstraSearch({
      ...baseSearchParams,
      getTransitions: (state) =>
        baseSearchParams
          .getTransitions(state)
          .filter((candidate) => candidate.candidateKey !== excluded.candidateKey),
    });

    if (altResult.status !== "FOUND" || altResult.path.length === 0) {
      continue;
    }

    const signature = altResult.path.map((a) => a.candidateKey).join(">");
    if (seenSignatures.has(signature)) {
      continue;
    }
    seenSignatures.add(signature);

    found.push({
      totalCost: altResult.totalCost,
      stepCount: altResult.path.length,
      actionIds: altResult.path.map((a) => a.actionId),
      signature,
      excludedAction: excluded.actionId,
    });
  }

  found.sort((a, b) => {
    if (a.totalCost !== b.totalCost) return a.totalCost - b.totalCost;
    if (a.stepCount !== b.stepCount) return a.stepCount - b.stepCount;
    return a.signature.localeCompare(b.signature);
  });

  return found.slice(0, baseSearchParams.limits.maxAlternatives).map((alt) => {
    const costDelta = Math.max(0, alt.totalCost - optimalCost);
    const costReductionRatio =
      alt.totalCost > 0 ? Number((costDelta / alt.totalCost).toFixed(4)) : 0;
    return {
      totalCost: alt.totalCost,
      stepCount: alt.stepCount,
      actionIds: alt.actionIds,
      costDelta,
      costReductionRatio,
      differenceSummary: `Alternative plan avoiding '${alt.excludedAction}' (${alt.stepCount} steps, cost ${alt.totalCost}).`,
    };
  });
}
