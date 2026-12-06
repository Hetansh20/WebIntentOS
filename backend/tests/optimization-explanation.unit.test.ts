import { describe, expect, it } from "vitest";
import { buildOptimizationExplanation } from "../src/engines/optimization-explanation/explain.js";

describe("Phase 14 Explainable Optimization", () => {
  const wfId = "00000000-0000-4000-8000-000000000001";

  it("preserves optimality enum and separates cost units from execution latency ms", () => {
    const out = buildOptimizationExplanation({
      workflowId: wfId,
      planHash: "abc123",
      planVersion: 2,
      executionDurationMs: 42,
      planJson: {
        optimality: "OPTIMAL",
        totalCost: 9,
        steps: [
          { stepId: "s1", actionId: "payments.search", estimatedCost: 3 },
          { stepId: "s2", actionId: "payments.analyze_failures", estimatedCost: 6 },
        ],
        rejectedCandidates: [
          {
            actionId: "orders.search",
            reason: "Does not satisfy payment failure goal",
            estimatedCost: 5,
          },
        ],
      },
    });

    expect(out).not.toBeNull();
    expect(out?.optimality).toBe("OPTIMAL");
    expect(out?.totalCostUnits).toBe(9);
    expect(out?.totalDurationMs).toBe(42);
    expect(out?.selectedActions).toEqual(["payments.search", "payments.analyze_failures"]);
    expect(out?.rejectedAlternatives).toHaveLength(1);
  });

  it("handles BOUNDED, HEURISTIC, and null execution duration cleanly", () => {
    const out = buildOptimizationExplanation({
      workflowId: wfId,
      planHash: null,
      planVersion: null,
      executionDurationMs: null,
      planJson: {
        optimality: "HEURISTIC",
        totalCost: 4,
        steps: [{ stepId: "s1", actionId: "sales.compare", estimatedCost: 4 }],
      },
    });
    expect(out?.optimality).toBe("HEURISTIC");
    expect(out?.totalDurationMs).toBeNull();
    expect(out?.planHash).toBe("unexecuted");
  });
});
