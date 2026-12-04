import { PLAN_ERROR_CODES } from "@intentflow/shared";
import { PlannerError } from "./planner.errors.js";
import type { DijkstraSearchParams, DijkstraSearchResult, PlannerLimits } from "./planner.types.js";
import { MinPriorityQueue } from "./priority-queue.js";

interface QueueEntry<TState, TAction> {
  readonly state: TState;
  readonly stateKey: string;
  readonly cost: number;
  readonly stepCount: number;
  readonly tieBreakChain: string;
  readonly path: readonly TAction[];
}

function compareEntries<TState, TAction>(
  a: QueueEntry<TState, TAction>,
  b: QueueEntry<TState, TAction>,
): number {
  if (a.cost !== b.cost) return a.cost - b.cost;
  if (a.stepCount !== b.stepCount) return a.stepCount - b.stepCount;
  const tieCmp = a.tieBreakChain.localeCompare(b.tieBreakChain);
  if (tieCmp !== 0) return tieCmp;
  return a.stateKey.localeCompare(b.stateKey);
}

/**
 * Returns true if label `existing` dominates `candidate` for step-constrained shortest-path:
 * existing has <= cost AND <= stepCount (with deterministic tie-break when both are equal).
 */
function dominates<TState, TAction>(
  existing: QueueEntry<TState, TAction>,
  candidate: QueueEntry<TState, TAction>,
): boolean {
  if (existing.cost < candidate.cost && existing.stepCount <= candidate.stepCount) return true;
  if (existing.cost <= candidate.cost && existing.stepCount < candidate.stepCount) return true;
  if (existing.cost === candidate.cost && existing.stepCount === candidate.stepCount) {
    return compareEntries(existing, candidate) <= 0;
  }
  return false;
}

function assertValidLimits(limits: PlannerLimits): void {
  const fields: Array<[string, number, number]> = [
    ["maxExpandedStates", limits.maxExpandedStates, 1],
    ["maxGeneratedTransitions", limits.maxGeneratedTransitions, 1],
    ["maxStepsPerPlan", limits.maxStepsPerPlan, 1],
    ["maxCandidatesPerState", limits.maxCandidatesPerState, 1],
    ["maxAlternatives", limits.maxAlternatives, 0],
    ["timeoutMs", limits.timeoutMs, 1],
  ];
  for (const [name, value, min] of fields) {
    if (!Number.isFinite(value) || value < min) {
      throw new PlannerError({
        statusCode: 500,
        code: PLAN_ERROR_CODES.PLAN_VALIDATION_FAILED,
        message: `Invalid planner limit '${name}': ${String(value)}.`,
        classification: "INTERNAL",
      });
    }
  }
}

export function runDijkstraSearch<TState, TAction>(
  params: DijkstraSearchParams<TState, TAction>,
): DijkstraSearchResult<TAction> {
  assertValidLimits(params.limits);
  const nowMs = params.nowMs ?? (() => performance.now());
  const startMs = nowMs();

  const initialKey = params.getStateKey(params.initialState);
  const initialEntry: QueueEntry<TState, TAction> = {
    state: params.initialState,
    stateKey: initialKey,
    cost: 0,
    stepCount: 0,
    tieBreakChain: "",
    path: [],
  };

  const queue = new MinPriorityQueue<QueueEntry<TState, TAction>>(compareEntries);
  const nondominated = new Map<string, Array<QueueEntry<TState, TAction>>>();
  nondominated.set(initialKey, [initialEntry]);
  queue.push(initialEntry);

  let expandedStates = 0;
  let generatedTransitions = 0;
  let prunedTransitions = 0;
  let truncatedByStepLimit = false;
  let truncatedByCandidateCap = false;

  while (!queue.isEmpty()) {
    if (nowMs() - startMs >= params.limits.timeoutMs) {
      return {
        status: "LIMIT_REACHED",
        optimality: "BOUNDED_SEARCH_TRUNCATED",
        terminationReason: "TIME_LIMIT_EXCEEDED",
        path: [],
        totalCost: 0,
        expandedStates,
        generatedTransitions,
        prunedTransitions,
        elapsedMs: Math.max(0, Math.round(nowMs() - startMs)),
      };
    }

    const current = queue.pop()!;
    const activeLabels = nondominated.get(current.stateKey);
    if (!activeLabels || !activeLabels.includes(current)) {
      continue;
    }

    if (params.isGoal(current.state)) {
      const truncated = truncatedByStepLimit || truncatedByCandidateCap;
      return {
        status: "FOUND",
        optimality: truncated ? "FEASIBLE_BOUNDED_SEARCH_LIMIT" : "PROVEN_WITHIN_SUPPORTED_GRAPH",
        terminationReason: "GOAL_REACHED",
        path: current.path,
        totalCost: current.cost,
        expandedStates,
        generatedTransitions,
        prunedTransitions,
        elapsedMs: Math.max(0, Math.round(nowMs() - startMs)),
      };
    }

    if (expandedStates >= params.limits.maxExpandedStates) {
      return {
        status: "LIMIT_REACHED",
        optimality: "BOUNDED_SEARCH_TRUNCATED",
        terminationReason: "MAX_EXPANDED_STATES",
        path: [],
        totalCost: 0,
        expandedStates,
        generatedTransitions,
        prunedTransitions,
        elapsedMs: Math.max(0, Math.round(nowMs() - startMs)),
      };
    }

    if (current.stepCount >= params.limits.maxStepsPerPlan) {
      truncatedByStepLimit = true;
      prunedTransitions += 1;
      continue;
    }

    expandedStates += 1;

    const rawTransitions = [...params.getTransitions(current.state)].sort((a, b) =>
      params.getTieBreakKey(a).localeCompare(params.getTieBreakKey(b)),
    );
    const transitions =
      rawTransitions.length > params.limits.maxCandidatesPerState
        ? ((truncatedByCandidateCap = true),
          rawTransitions.slice(0, params.limits.maxCandidatesPerState))
        : rawTransitions;

    for (const action of transitions) {
      if (generatedTransitions >= params.limits.maxGeneratedTransitions) {
        return {
          status: "LIMIT_REACHED",
          optimality: "BOUNDED_SEARCH_TRUNCATED",
          terminationReason: "MAX_GENERATED_TRANSITIONS",
          path: [],
          totalCost: 0,
          expandedStates,
          generatedTransitions,
          prunedTransitions,
          elapsedMs: Math.max(0, Math.round(nowMs() - startMs)),
        };
      }

      const edgeCost = params.getCost(action);
      if (!Number.isFinite(edgeCost) || edgeCost < 0) {
        throw new PlannerError({
          statusCode: 500,
          code: PLAN_ERROR_CODES.PLAN_REGISTRY_INVALID,
          message: `Edge cost must be finite and nonnegative; received ${String(edgeCost)}.`,
          classification: "INTERNAL",
        });
      }

      const nextCumulativeCost = current.cost + edgeCost;
      if (!Number.isFinite(nextCumulativeCost)) {
        throw new PlannerError({
          statusCode: 500,
          code: PLAN_ERROR_CODES.PLAN_REGISTRY_INVALID,
          message: "Cumulative path cost overflowed finite bounds.",
          classification: "INTERNAL",
        });
      }

      generatedTransitions += 1;
      const nextState = params.applyTransition(current.state, action);
      const nextStateKey = params.getStateKey(nextState);

      if (nextStateKey === current.stateKey) {
        prunedTransitions += 1;
        continue;
      }

      const nextTieKey = params.getTieBreakKey(action);
      const nextEntry: QueueEntry<TState, TAction> = {
        state: nextState,
        stateKey: nextStateKey,
        cost: nextCumulativeCost,
        stepCount: current.stepCount + 1,
        tieBreakChain: current.tieBreakChain
          ? `${current.tieBreakChain}>${nextTieKey}`
          : nextTieKey,
        path: [...current.path, action],
      };

      const existing = nondominated.get(nextStateKey) ?? [];
      if (existing.some((label) => dominates(label, nextEntry))) {
        prunedTransitions += 1;
        continue;
      }

      const retained = existing.filter((label) => !dominates(nextEntry, label));
      retained.push(nextEntry);
      nondominated.set(nextStateKey, retained);
      queue.push(nextEntry);
    }
  }

  if (truncatedByStepLimit || truncatedByCandidateCap) {
    return {
      status: "LIMIT_REACHED",
      optimality: "BOUNDED_SEARCH_TRUNCATED",
      terminationReason: truncatedByStepLimit ? "MAX_STEPS_PER_PLAN" : "MAX_GENERATED_TRANSITIONS",
      path: [],
      totalCost: 0,
      expandedStates,
      generatedTransitions,
      prunedTransitions,
      elapsedMs: Math.max(0, Math.round(nowMs() - startMs)),
    };
  }

  return {
    status: "NO_FEASIBLE_SOLUTION",
    optimality: "NO_FEASIBLE_SOLUTION",
    terminationReason: "GRAPH_EXHAUSTED",
    path: [],
    totalCost: 0,
    expandedStates,
    generatedTransitions,
    prunedTransitions,
    elapsedMs: Math.max(0, Math.round(nowMs() - startMs)),
  };
}
