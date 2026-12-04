import { describe, expect, it } from "vitest";
import { runDijkstraSearch } from "../src/engines/planner/dijkstra-search.js";
import { PlannerError } from "../src/engines/planner/planner.errors.js";
import {
  DEFAULT_PLANNER_LIMITS,
  type PlanningState,
} from "../src/engines/planner/planner.types.js";
import { MinPriorityQueue } from "../src/engines/planner/priority-queue.js";
import { computeCanonicalStateKey } from "../src/engines/planner/state-key.js";

interface SyntheticEdge {
  id: string;
  to: string;
  cost: number;
}

/**
 * Independent exhaustive DFS brute-force oracle for small graphs (used strictly in tests).
 */
function bruteForceOptimalCost(
  graph: Record<string, SyntheticEdge[]>,
  start: string,
  goal: string,
): number | null {
  let best: number | null = null;
  const visited = new Set<string>();

  function dfs(node: string, cost: number) {
    if (best !== null && cost >= best) return;
    if (node === goal) {
      best = cost;
      return;
    }
    visited.add(node);
    for (const edge of graph[node] ?? []) {
      if (!visited.has(edge.to)) {
        dfs(edge.to, cost + edge.cost);
      }
    }
    visited.delete(node);
  }

  dfs(start, 0);
  return best;
}

describe("Phase 08 Dijkstra Algorithm, Priority Queue & Independent Oracle Suite", () => {
  it("1. returns 0-step cost-0 plan when initial state already satisfies goal", () => {
    const res = runDijkstraSearch<string, SyntheticEdge>({
      initialState: "GOAL",
      getStateKey: (s) => s,
      isGoal: (s) => s === "GOAL",
      getTransitions: () => [{ id: "noop", to: "OTHER", cost: 1 }],
      applyTransition: (_s, e) => e.to,
      getCost: (e) => e.cost,
      getTieBreakKey: (e) => e.id,
      limits: DEFAULT_PLANNER_LIMITS,
    });
    expect(res.status).toBe("FOUND");
    expect(res.totalCost).toBe(0);
    expect(res.path).toHaveLength(0);
    expect(res.optimality).toBe("PROVEN_WITHIN_SUPPORTED_GRAPH");
  });

  it("2-5. solves single transition, multi-path, fewer-steps-not-cheapest, and greedy-trap graphs", () => {
    const graph: Record<string, SyntheticEdge[]> = {
      S: [
        { id: "greedy-cheap-first", to: "A", cost: 1 },
        { id: "direct-expensive", to: "G", cost: 10 },
        { id: "smart-start", to: "B", cost: 2 },
      ],
      A: [{ id: "trap-expensive", to: "G", cost: 20 }],
      B: [{ id: "smart-mid", to: "C", cost: 1 }],
      C: [{ id: "smart-end", to: "G", cost: 2 }],
      G: [],
    };
    const res = runDijkstraSearch<string, SyntheticEdge>({
      initialState: "S",
      getStateKey: (s) => s,
      isGoal: (s) => s === "G",
      getTransitions: (s) => graph[s] ?? [],
      applyTransition: (_s, e) => e.to,
      getCost: (e) => e.cost,
      getTieBreakKey: (e) => e.id,
      limits: DEFAULT_PLANNER_LIMITS,
    });
    expect(res.status).toBe("FOUND");
    expect(res.totalCost).toBe(5);
    expect(res.path.map((e) => e.id)).toEqual(["smart-start", "smart-mid", "smart-end"]);
    expect(res.totalCost).toBe(bruteForceOptimalCost(graph, "S", "G"));
  });

  it("6. breaks equal-cost ties deterministically across repeated runs", () => {
    const graph: Record<string, SyntheticEdge[]> = {
      S: [
        { id: "z-edge", to: "G", cost: 5 },
        { id: "a-edge", to: "G", cost: 5 },
      ],
      G: [],
    };
    const run = () =>
      runDijkstraSearch<string, SyntheticEdge>({
        initialState: "S",
        getStateKey: (s) => s,
        isGoal: (s) => s === "G",
        getTransitions: (s) => graph[s] ?? [],
        applyTransition: (_s, e) => e.to,
        getCost: (e) => e.cost,
        getTieBreakKey: (e) => e.id,
        limits: DEFAULT_PLANNER_LIMITS,
      });
    const r1 = run();
    const r2 = run();
    expect(r1.path.map((e) => e.id)).toEqual(["a-edge"]);
    expect(r2.path.map((e) => e.id)).toEqual(r1.path.map((e) => e.id));
  });

  it("7-9. handles unreachable goals, cyclic graphs, and zero-cost cycles without infinite loops", () => {
    const cyclicGraph: Record<string, SyntheticEdge[]> = {
      S: [{ id: "s-a", to: "A", cost: 0 }],
      A: [
        { id: "a-b", to: "B", cost: 0 },
        { id: "a-s", to: "S", cost: 0 },
      ],
      B: [{ id: "b-s", to: "S", cost: 0 }],
      UNREACHABLE_GOAL: [],
    };
    const res = runDijkstraSearch<string, SyntheticEdge>({
      initialState: "S",
      getStateKey: (s) => s,
      isGoal: (s) => s === "UNREACHABLE_GOAL",
      getTransitions: (s) => cyclicGraph[s] ?? [],
      applyTransition: (_s, e) => e.to,
      getCost: (e) => e.cost,
      getTieBreakKey: (e) => e.id,
      limits: DEFAULT_PLANNER_LIMITS,
    });
    expect(res.status).toBe("NO_FEASIBLE_SOLUTION");
    expect(res.terminationReason).toBe("GRAPH_EXHAUSTED");
  });

  it("10-11. rejects negative, NaN, and infinite edge costs", () => {
    for (const badCost of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        runDijkstraSearch<string, SyntheticEdge>({
          initialState: "S",
          getStateKey: (s) => s,
          isGoal: (s) => s === "G",
          getTransitions: () => [{ id: "bad", to: "G", cost: badCost }],
          applyTransition: (_s, e) => e.to,
          getCost: (e) => e.cost,
          getTieBreakKey: (e) => e.id,
          limits: DEFAULT_PLANNER_LIMITS,
        }),
      ).toThrowError(PlannerError);
    }
  });

  it("12-13. ignores stale priority queue entries and updates state reached via cheaper later path", () => {
    // S -> X (cost 10), S -> Y (cost 2) -> X (cost 1) -> G (cost 1)
    const graph: Record<string, SyntheticEdge[]> = {
      S: [
        { id: "direct-x", to: "X", cost: 10 },
        { id: "to-y", to: "Y", cost: 2 },
      ],
      Y: [{ id: "y-to-x", to: "X", cost: 1 }],
      X: [{ id: "x-to-g", to: "G", cost: 1 }],
      G: [],
    };
    const res = runDijkstraSearch<string, SyntheticEdge>({
      initialState: "S",
      getStateKey: (s) => s,
      isGoal: (s) => s === "G",
      getTransitions: (s) => graph[s] ?? [],
      applyTransition: (_s, e) => e.to,
      getCost: (e) => e.cost,
      getTieBreakKey: (e) => e.id,
      limits: DEFAULT_PLANNER_LIMITS,
    });
    expect(res.status).toBe("FOUND");
    expect(res.totalCost).toBe(4);
    expect(res.path.map((e) => e.id)).toEqual(["to-y", "y-to-x", "x-to-g"]);
  });

  it("15-18. enforces maxStepsPerPlan, maxExpandedStates, and injectable clock timeout bounds", () => {
    const chain: Record<string, SyntheticEdge[]> = {
      N0: [{ id: "e0", to: "N1", cost: 1 }],
      N1: [{ id: "e1", to: "N2", cost: 1 }],
      N2: [{ id: "e2", to: "N3", cost: 1 }],
      N3: [{ id: "e3", to: "G", cost: 1 }],
      G: [],
    };

    const stepLimited = runDijkstraSearch<string, SyntheticEdge>({
      initialState: "N0",
      getStateKey: (s) => s,
      isGoal: (s) => s === "G",
      getTransitions: (s) => chain[s] ?? [],
      applyTransition: (_s, e) => e.to,
      getCost: (e) => e.cost,
      getTieBreakKey: (e) => e.id,
      limits: { ...DEFAULT_PLANNER_LIMITS, maxStepsPerPlan: 2 },
    });
    expect(stepLimited.status).toBe("LIMIT_REACHED");
    expect(stepLimited.optimality).toBe("BOUNDED_SEARCH_TRUNCATED");
    expect(stepLimited.terminationReason).toBe("MAX_STEPS_PER_PLAN");

    const expandLimited = runDijkstraSearch<string, SyntheticEdge>({
      initialState: "N0",
      getStateKey: (s) => s,
      isGoal: (s) => s === "G",
      getTransitions: (s) => chain[s] ?? [],
      applyTransition: (_s, e) => e.to,
      getCost: (e) => e.cost,
      getTieBreakKey: (e) => e.id,
      limits: { ...DEFAULT_PLANNER_LIMITS, maxExpandedStates: 2 },
    });
    expect(expandLimited.status).toBe("LIMIT_REACHED");
    expect(expandLimited.terminationReason).toBe("MAX_EXPANDED_STATES");

    let tick = 0;
    const timeLimited = runDijkstraSearch<string, SyntheticEdge>({
      initialState: "N0",
      getStateKey: (s) => s,
      isGoal: (s) => s === "G",
      getTransitions: (s) => chain[s] ?? [],
      applyTransition: (_s, e) => e.to,
      getCost: (e) => e.cost,
      getTieBreakKey: (e) => e.id,
      limits: { ...DEFAULT_PLANNER_LIMITS, timeoutMs: 5 },
      nowMs: () => (tick += 3),
    });
    expect(timeLimited.status).toBe("LIMIT_REACHED");
    expect(timeLimited.terminationReason).toBe("TIME_LIMIT_EXCEEDED");
  });

  it("matches independent exhaustive brute-force oracle across multi-branch cyclic graphs", () => {
    const graph: Record<string, SyntheticEdge[]> = {
      N0: [
        { id: "e01", to: "N1", cost: 4 },
        { id: "e02", to: "N2", cost: 2 },
        { id: "e03", to: "N3", cost: 9 },
      ],
      N1: [
        { id: "e12", to: "N2", cost: 1 },
        { id: "e14", to: "N4", cost: 7 },
      ],
      N2: [
        { id: "e21", to: "N1", cost: 1 },
        { id: "e23", to: "N3", cost: 3 },
        { id: "e24", to: "N4", cost: 8 },
      ],
      N3: [{ id: "e34", to: "N4", cost: 2 }],
      N4: [],
    };
    const oracleCost = bruteForceOptimalCost(graph, "N0", "N4");
    const dijkstra = runDijkstraSearch<string, SyntheticEdge>({
      initialState: "N0",
      getStateKey: (s) => s,
      isGoal: (s) => s === "N4",
      getTransitions: (s) => graph[s] ?? [],
      applyTransition: (_s, e) => e.to,
      getCost: (e) => e.cost,
      getTieBreakKey: (e) => e.id,
      limits: DEFAULT_PLANNER_LIMITS,
    });
    expect(dijkstra.status).toBe("FOUND");
    expect(dijkstra.totalCost).toBe(oracleCost);
    expect(dijkstra.totalCost).toBe(7); // N0 -> N2 (2) -> N3 (3) -> N4 (2)
  });

  it("maintains min-heap ordering in MinPriorityQueue", () => {
    const pq = new MinPriorityQueue<number>((a, b) => a - b);
    for (const v of [9, 2, 7, 1, 5, 3]) pq.push(v);
    const popped: number[] = [];
    while (!pq.isEmpty()) popped.push(pq.pop()!);
    expect(popped).toEqual([1, 2, 3, 5, 7, 9]);
  });

  it("IF-043: solves step-constrained Dijkstra counterexample (S->X->G cost 4, maxSteps=2)", () => {
    const graph: Record<string, SyntheticEdge[]> = {
      S: [
        { id: "s-a", to: "A", cost: 1 },
        { id: "s-x", to: "X", cost: 3 },
      ],
      A: [{ id: "a-x", to: "X", cost: 1 }],
      X: [{ id: "x-g", to: "G", cost: 1 }],
      G: [],
    };
    const res = runDijkstraSearch<string, SyntheticEdge>({
      initialState: "S",
      getStateKey: (s) => s,
      isGoal: (s) => s === "G",
      getTransitions: (s) => graph[s] ?? [],
      applyTransition: (_s, e) => e.to,
      getCost: (e) => e.cost,
      getTieBreakKey: (e) => e.id,
      limits: { ...DEFAULT_PLANNER_LIMITS, maxStepsPerPlan: 2 },
    });
    expect(res.status).toBe("FOUND");
    expect(res.totalCost).toBe(4);
    expect(res.path.map((e) => e.id)).toEqual(["s-x", "x-g"]);
  });

  it("IF-044: classifies candidate-capped feasible solution as FEASIBLE_BOUNDED_SEARCH_LIMIT and rejects invalid limits", () => {
    const graph: Record<string, SyntheticEdge[]> = {
      S: [
        { id: "a", to: "G", cost: 2 },
        { id: "b", to: "G", cost: 5 },
      ],
      G: [],
    };
    const capped = runDijkstraSearch<string, SyntheticEdge>({
      initialState: "S",
      getStateKey: (s) => s,
      isGoal: (s) => s === "G",
      getTransitions: (s) => graph[s] ?? [],
      applyTransition: (_s, e) => e.to,
      getCost: (e) => e.cost,
      getTieBreakKey: (e) => e.id,
      limits: { ...DEFAULT_PLANNER_LIMITS, maxCandidatesPerState: 1 },
    });
    expect(capped.status).toBe("FOUND");
    expect(capped.optimality).toBe("FEASIBLE_BOUNDED_SEARCH_LIMIT");

    expect(() =>
      runDijkstraSearch<string, SyntheticEdge>({
        initialState: "S",
        getStateKey: (s) => s,
        isGoal: (s) => s === "G",
        getTransitions: () => [],
        applyTransition: (s) => s,
        getCost: (e) => e.cost,
        getTieBreakKey: (e) => e.id,
        limits: { ...DEFAULT_PLANNER_LIMITS, maxStepsPerPlan: 0 },
      }),
    ).toThrowError(PlannerError);
  });

  it("IF-048: distinguishes states with identical facts but different appliedCandidateKeys", () => {
    const facts = new Map([
      [
        "F1",
        {
          predicate: "PRODUCTS_RESOLVED" as const,
          domain: "PRODUCTS",
          scopeId: "scope-1",
          completeness: "BOUNDED_PAGE" as const,
          qualifiers: {},
        },
      ],
    ]);
    const s1: PlanningState = {
      facts,
      stepCount: 1,
      appliedCandidateKeys: ["action-a"],
      approvalObligations: [],
    };
    const s2: PlanningState = {
      facts,
      stepCount: 1,
      appliedCandidateKeys: ["action-b"],
      approvalObligations: [],
    };
    expect(computeCanonicalStateKey(s1)).not.toBe(computeCanonicalStateKey(s2));
  });
});
