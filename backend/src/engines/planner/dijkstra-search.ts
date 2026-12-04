import { PLAN_ERROR_CODES } from "@intentflow/shared";
import { PlannerError } from "./planner.errors.js";
import type { DijkstraSearchParams, DijkstraSearchResult } from "./planner.types.js";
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

export function runDijkstraSearch<TState, TAction>(
  params: DijkstraSearchParams<TState, TAction>,
): DijkstraSearchResult<TAction> {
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
  const bestKnown = new Map<string, QueueEntry<TState, TAction>>();
  bestKnown.set(initialKey, initialEntry);
  queue.push(initialEntry);

  let expandedStates = 0;
  let generatedTransitions = 0;
  let prunedTransitions = 0;
  let truncatedBySearchBound = false;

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
    const bestForKey = bestKnown.get(current.stateKey);
    if (bestForKey && compareEntries(current, bestForKey) > 0) {
      continue;
    }

    if (params.isGoal(current.state)) {
      return {
        status: "FOUND",
        optimality: truncatedBySearchBound
          ? "FEASIBLE_BOUNDED_SEARCH_LIMIT"
          : "PROVEN_WITHIN_SUPPORTED_GRAPH",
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
      truncatedBySearchBound = true;
      prunedTransitions += 1;
      continue;
    }

    expandedStates += 1;

    const rawTransitions = [...params.getTransitions(current.state)].sort((a, b) =>
      params.getTieBreakKey(a).localeCompare(params.getTieBreakKey(b)),
    );
    const transitions =
      rawTransitions.length > params.limits.maxCandidatesPerState
        ? ((truncatedBySearchBound = true),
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

      generatedTransitions += 1;
      const nextState = params.applyTransition(current.state, action);
      const nextStateKey = params.getStateKey(nextState);

      // Prevent zero-progress cycles / self-loops
      if (nextStateKey === current.stateKey) {
        prunedTransitions += 1;
        continue;
      }

      const nextTieKey = params.getTieBreakKey(action);
      const nextEntry: QueueEntry<TState, TAction> = {
        state: nextState,
        stateKey: nextStateKey,
        cost: current.cost + edgeCost,
        stepCount: current.stepCount + 1,
        tieBreakChain: current.tieBreakChain
          ? `${current.tieBreakChain}>${nextTieKey}`
          : nextTieKey,
        path: [...current.path, action],
      };

      const existingBest = bestKnown.get(nextStateKey);
      if (!existingBest || compareEntries(nextEntry, existingBest) < 0) {
        bestKnown.set(nextStateKey, nextEntry);
        queue.push(nextEntry);
      } else {
        prunedTransitions += 1;
      }
    }
  }

  return {
    status: "NO_FEASIBLE_SOLUTION",
    optimality: truncatedBySearchBound ? "BOUNDED_SEARCH_TRUNCATED" : "NO_FEASIBLE_SOLUTION",
    terminationReason: truncatedBySearchBound ? "MAX_STEPS_PER_PLAN" : "GRAPH_EXHAUSTED",
    path: [],
    totalCost: 0,
    expandedStates,
    generatedTransitions,
    prunedTransitions,
    elapsedMs: Math.max(0, Math.round(nowMs() - startMs)),
  };
}
