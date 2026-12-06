import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ExplainableOptimizationPanel } from "../src/features/intent/components/ExplainableOptimizationPanel";
import { BenchmarkLabPage } from "../src/features/benchmarks/BenchmarkLabPage";

vi.mock("../src/services/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/services/api-client")>();
  return {
    ...actual,
    requestAndValidate: vi.fn().mockResolvedValue({
      data: {
        ok: true,
        correlationId: "test-corr",
        data: { available: false, report: null },
      },
    }),
  };
});

describe("Phase 14 Frontend Features", () => {
  it("renders ExplainableOptimizationPanel with separate cost units and latency ms", () => {
    render(
      <ExplainableOptimizationPanel
        explanation={{
          workflowId: "00000000-0000-4000-8000-000000000001",
          planVersion: 1,
          planHash: "hash123",
          optimality: "OPTIMAL",
          optimalityLabel: "Proven Optimal (Dijkstra / Shortest-Cost DAG)",
          totalCostUnits: 9,
          totalDurationMs: 55,
          stepCount: 2,
          selectedActions: ["payments.search", "payments.analyze_failures"],
          rejectedAlternatives: [
            { actionId: "orders.search", reason: "Irrelevant domain", estimatedCostUnits: 4 },
          ],
          rationale: "Selected shortest-cost allowlisted path.",
        }}
      />,
    );

    expect(screen.getByText("OPTIMAL")).toBeInTheDocument();
    expect(screen.getByText("9 units")).toBeInTheDocument();
    expect(screen.getByText("55 ms")).toBeInTheDocument();
    expect(screen.getByText("orders.search")).toBeInTheDocument();
  });

  it("renders honest empty state in BenchmarkLabPage when no benchmark report exists", async () => {
    render(<BenchmarkLabPage />);
    expect(await screen.findByTestId("benchmark-empty-state")).toBeInTheDocument();
    expect(screen.getByText(/No measured benchmark run recorded yet/i)).toBeInTheDocument();
  });
});
