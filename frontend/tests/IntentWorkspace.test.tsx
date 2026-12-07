import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { WorkflowApprovalDto, WorkflowClarificationDto } from "@intentflow/shared";
import { ApprovalPanel } from "../src/features/intent/components/ApprovalPanel";
import { ClarificationPanel } from "../src/features/intent/components/ClarificationPanel";
import { ResultRenderer } from "../src/features/intent/components/ResultRenderer";
import { WorkflowGraphPanel } from "../src/features/intent/components/WorkflowGraphPanel";
import { IntentWorkspacePage } from "../src/features/intent/pages/IntentWorkspacePage";

const mockAuthState = {
  user: {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Admin User",
    email: "admin@intentflow.demo",
    role: "ADMIN" as const,
    permissions: ["intents:submit", "workflows:read_all", "payments:read", "reports:generate"],
  },
  hasPermission: () => true,
};

vi.mock("../src/features/auth/useAuth", () => ({
  useAuth: () => mockAuthState,
}));

const mockSubmitIntent = vi.fn();
const mockPlanWorkflow = vi.fn();
const mockExecuteWorkflow = vi.fn();
const mockVerifyWorkflow = vi.fn();
const mockFetchWorkflowDetail = vi.fn();

vi.mock("../src/features/intent/intent.api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/intent/intent.api")>();
  return {
    ...actual,
    submitIntent: (...args: unknown[]) => mockSubmitIntent(...args),
    planWorkflow: (...args: unknown[]) => mockPlanWorkflow(...args),
    executeWorkflow: (...args: unknown[]) => mockExecuteWorkflow(...args),
    verifyWorkflow: (...args: unknown[]) => mockVerifyWorkflow(...args),
    fetchClarificationsTyped: vi.fn().mockResolvedValue([]),
  };
});

vi.mock("../src/features/workflows/workflow.api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/workflows/workflow.api")>();
  return {
    ...actual,
    fetchWorkflowDetail: (...args: unknown[]) => mockFetchWorkflowDetail(...args),
  };
});

class MockEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  addEventListener = vi.fn();
  close = vi.fn();
  constructor(_url: string, _init?: unknown) {
    setTimeout(() => this.onopen?.(), 0);
  }
}

vi.stubGlobal("EventSource", MockEventSource);

function renderWithProviders(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Phase 13-V Intent Workspace Components & Isolation (IF-081..IF-087)", () => {
  it("IF-082: renders human-readable price approval preview and triggers explicit approve/reject", () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();
    const approval: WorkflowApprovalDto = {
      id: "00000000-0000-4000-8000-000000000010",
      workflowId: "00000000-0000-4000-8000-000000000020",
      executionId: "00000000-0000-4000-8000-000000000030",
      planHash: "a".repeat(32),
      planVersion: 1,
      logicalStepId: "step-2",
      workflowStepId: "00000000-0000-4000-8000-000000000040",
      requestedByUserId: "00000000-0000-4000-8000-000000000001",
      decidedByUserId: null,
      status: "PENDING",
      decisionVersion: 1,
      actionId: "products.update_price",
      actionVersion: 1,
      confirmationId: "00000000-0000-4000-8000-000000000050",
      payloadHash: "b".repeat(32),
      snapshotHash: "c".repeat(32),
      preview: {
        items: [
          {
            productId: "p-1",
            sku: "SKU-SKN-001",
            productName: "Vitamin C Serum",
            oldPriceInr: "1499.00",
            newPriceInr: "1648.90",
          },
        ],
      },
      result: null,
      expiresAt: "2026-12-07T00:00:00.000Z",
      decidedAt: null,
      consumedAt: null,
      decisionComment: null,
      createdAt: "2026-12-06T00:00:00.000Z",
      updatedAt: "2026-12-06T00:00:00.000Z",
    };

    renderWithProviders(
      <ApprovalPanel approval={approval} busy={false} onApprove={onApprove} onReject={onReject} />,
    );
    expect(screen.getByText("Vitamin C Serum")).toBeInTheDocument();
    expect(screen.getByText("SKU-SKN-001")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /approve exact preview/i }));
    expect(onApprove).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText(/optional rejection reason/i), {
      target: { value: "Price too high" },
    });
    fireEvent.click(screen.getByRole("button", { name: /reject operation/i }));
    expect(onReject).toHaveBeenCalledWith("Price too high");
  });

  it("IF-084: renders structured clarification options without auto-selecting and preserves partial answers", () => {
    const onSubmit = vi.fn();
    const clarification: WorkflowClarificationDto = {
      id: "00000000-0000-4000-8000-000000000100",
      workflowId: "00000000-0000-4000-8000-000000000200",
      revision: 1,
      status: "PARTIALLY_ANSWERED",
      originalObjective: "Change the price of the serum.",
      referenceTimestampIso: "2026-12-02T12:00:00.000Z",
      missingFields: ["productIds", "priceAdjustment"],
      questions: [
        {
          id: "q-product",
          kind: "ENTITY_SELECTION",
          field: "productIds",
          message: "Which serum product did you mean?",
          options: [
            {
              id: "00000000-0000-4000-8000-000000000301",
              label: "Night Repair Serum",
              detail: "SKU-SKN-003",
            },
            {
              id: "00000000-0000-4000-8000-000000000302",
              label: "Hydrating Face Serum",
              detail: "SKU-SKN-007",
            },
          ],
        },
        {
          id: "q-pct",
          kind: "MISSING_PARAMETER",
          field: "priceAdjustment",
          message: "By what percentage should the price change?",
        },
      ],
      answers: [],
      expiresAt: "2026-12-07T00:00:00.000Z",
      resolvedAt: null,
      createdAt: "2026-12-06T00:00:00.000Z",
      updatedAt: "2026-12-06T00:00:00.000Z",
    };

    renderWithProviders(
      <ClarificationPanel clarification={clarification} busy={false} onSubmit={onSubmit} />,
    );
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect(radios[0]).not.toBeChecked();

    fireEvent.click(radios[0]!);
    fireEvent.click(screen.getByRole("button", { name: /submit clarification answers/i }));
    expect(onSubmit).toHaveBeenCalledWith([
      {
        questionId: "q-product",
        field: "productIds",
        productId: "00000000-0000-4000-8000-000000000301",
      },
    ]);
  });

  it("IF-083: renders typed business results and restricted placeholders cleanly", () => {
    renderWithProviders(
      <ResultRenderer
        steps={[
          {
            logicalStepId: "step-1",
            actionId: "payments.analyze_failures",
            status: "SUCCEEDED",
            output: {
              matchingFailedCount: 8,
              totalFailedAmountInr: "73794.00",
              failureCodeBreakdown: [
                { failureCode: "BANK_DECLINED", count: 3, totalAmountInr: "25000.00" },
              ],
              matchingPayments: [],
            },
          },
          {
            logicalStepId: "step-2",
            actionId: "reports.generate",
            status: "SUCCEEDED",
            output: {
              restricted: true,
              missingPermissions: ["payments:read"],
            },
          },
        ]}
      />,
    );

    expect(screen.getByText("Failed Payments")).toBeInTheDocument();
    expect(screen.getByText("8")).toBeInTheDocument();
    expect(screen.getByText(/restricted by current role permissions/i)).toBeInTheDocument();
  });

  it("IF-085: renders workflow graph steps and node inspector on selection", () => {
    const onSelectStep = vi.fn();
    renderWithProviders(
      <WorkflowGraphPanel
        steps={[
          {
            stepId: "step-1",
            stepIndex: 0,
            actionId: "payments.analyze_failures",
            title: "Analyze Failed Payments",
            actionMode: "DEFAULT",
            estimatedCost: 2,
            status: "SUCCEEDED",
            attemptCount: 1,
            durationMs: 42,
          },
        ]}
        selectedStepId="step-1"
        onSelectStep={onSelectStep}
      />,
    );

    expect(screen.getByTestId("graph-node-inspector")).toHaveTextContent("42 ms");
  });

  it("IF-087: ignores late response from Workflow A after Workflow B is submitted", async () => {
    let resolveA!: (val: unknown) => void;
    mockSubmitIntent.mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveA = res;
        }),
    );
    mockSubmitIntent.mockResolvedValueOnce({
      workflowId: "00000000-0000-4000-8000-00000000bbbb",
      workflowStatus: "PLANNING",
      planningReady: true,
      intent: {
        objectiveType: "SALES_COMPARISON",
        requestedOutputs: ["SALES_PERIOD_COMPARISON"],
      },
    });
    mockPlanWorkflow.mockResolvedValueOnce({
      workflowId: "00000000-0000-4000-8000-00000000bbbb",
      workflowStatus: "VALIDATING",
      plan: { steps: [], totalCost: 3 },
    });
    mockFetchWorkflowDetail.mockResolvedValue({
      workflow: { id: "00000000-0000-4000-8000-00000000bbbb", status: "VALIDATING" },
      steps: [],
    });

    renderWithProviders(<IntentWorkspacePage />);
    const input = screen.getByLabelText(/natural-language objective/i);

    fireEvent.change(input, { target: { value: "Workflow A objective" } });
    fireEvent.click(screen.getByRole("button", { name: /submit intent/i }));

    fireEvent.change(input, { target: { value: "Workflow B objective" } });
    fireEvent.click(screen.getByRole("button", { name: /submit intent/i }));

    await waitFor(() => {
      expect(screen.getByText("SALES_COMPARISON")).toBeInTheDocument();
    });

    resolveA({
      workflowId: "00000000-0000-4000-8000-00000000aaaa",
      workflowStatus: "PLANNING",
      planningReady: false,
      intent: {
        objectiveType: "PAYMENT_FAILURE_ANALYSIS",
        requestedOutputs: ["FAILURE_ANALYSIS"],
      },
    });

    await waitFor(() => {
      expect(screen.getByText("SALES_COMPARISON")).toBeInTheDocument();
      expect(screen.queryByText("PAYMENT_FAILURE_ANALYSIS")).not.toBeInTheDocument();
    });
  });

  it("automatically orchestrates interpret -> plan -> execute -> verify for read-only workflows without duplicate requests", async () => {
    mockSubmitIntent.mockResolvedValueOnce({
      workflowId: "00000000-0000-4000-8000-00000000cccc",
      workflowStatus: "PLANNING",
      planningReady: true,
      intent: {
        objectiveType: "SALES_COMPARISON",
        requestedOutputs: ["SALES_PERIOD_COMPARISON"],
      },
    });
    mockPlanWorkflow.mockResolvedValueOnce({
      workflowId: "00000000-0000-4000-8000-00000000cccc",
      workflowStatus: "VALIDATING",
      planningOutcome: "PLANNED",
      plan: { steps: [], totalCost: 3 },
    });
    mockExecuteWorkflow.mockResolvedValueOnce({
      workflowId: "00000000-0000-4000-8000-00000000cccc",
      requiresApproval: false,
      readyForVerification: true,
    });
    mockVerifyWorkflow.mockResolvedValueOnce({
      workflowId: "00000000-0000-4000-8000-00000000cccc",
      status: "PASSED",
      workflowStatus: "COMPLETED",
      summary: "All checks passed",
    });
    mockFetchWorkflowDetail.mockResolvedValue({
      workflow: { id: "00000000-0000-4000-8000-00000000cccc", status: "COMPLETED" },
      steps: [],
    });

    renderWithProviders(<IntentWorkspacePage />);
    const input = screen.getByLabelText(/natural-language objective/i);
    fireEvent.change(input, { target: { value: "Compare November 2026 sales with October 2026" } });
    fireEvent.click(screen.getByRole("button", { name: /submit intent/i }));

    await waitFor(() => {
      expect(mockExecuteWorkflow).toHaveBeenCalledTimes(1);
      expect(mockVerifyWorkflow).toHaveBeenCalledTimes(1);
    });
  });

  it("allows retrying verification after a failed verify request when backend status is VERIFYING", async () => {
    mockSubmitIntent.mockResolvedValueOnce({
      workflowId: "00000000-0000-4000-8000-00000000dddd",
      workflowStatus: "PLANNING",
      planningReady: true,
      intent: {
        objectiveType: "SALES_COMPARISON",
        requestedOutputs: ["SALES_PERIOD_COMPARISON"],
      },
    });
    mockPlanWorkflow.mockResolvedValueOnce({
      workflowId: "00000000-0000-4000-8000-00000000dddd",
      workflowStatus: "VALIDATING",
      planningOutcome: "PLANNED",
      plan: { steps: [], totalCost: 3 },
    });
    mockExecuteWorkflow.mockResolvedValueOnce({
      workflowId: "00000000-0000-4000-8000-00000000dddd",
      executionId: "00000000-0000-4000-8000-00000000eeee",
      requiresApproval: false,
      readyForVerification: true,
    });
    mockVerifyWorkflow.mockRejectedValueOnce(new Error("Transient verification timeout"));
    mockVerifyWorkflow.mockResolvedValueOnce({
      workflowId: "00000000-0000-4000-8000-00000000dddd",
      status: "PASSED",
      workflowStatus: "COMPLETED",
      summary: "All checks passed on retry",
    });
    mockFetchWorkflowDetail
      .mockResolvedValueOnce({
        workflow: {
          id: "00000000-0000-4000-8000-00000000dddd",
          status: "VERIFYING",
          executionId: "00000000-0000-4000-8000-00000000eeee",
        },
        steps: [],
      })
      .mockResolvedValue({
        workflow: {
          id: "00000000-0000-4000-8000-00000000dddd",
          status: "COMPLETED",
          executionId: "00000000-0000-4000-8000-00000000eeee",
        },
        steps: [],
      });

    renderWithProviders(<IntentWorkspacePage />);
    const input = screen.getByLabelText(/natural-language objective/i);
    fireEvent.change(input, { target: { value: "Compare November 2026 sales with October 2026" } });
    fireEvent.click(screen.getByRole("button", { name: /submit intent/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /retry verification/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /retry verification/i }));

    await waitFor(() => {
      expect(mockVerifyWorkflow).toHaveBeenCalledTimes(2);
      expect(screen.getByText("All checks passed on retry")).toBeInTheDocument();
    });
  });

  it("uses newly created workflowId on plan failure instead of stale previous workflowId", async () => {
    const wfA = "00000000-0000-4000-8000-00000000aaaa";
    const wfB = "00000000-0000-4000-8000-00000000bbbb";

    mockSubmitIntent
      .mockResolvedValueOnce({
        workflowId: wfA,
        workflowStatus: "PLANNING",
        planningReady: false,
        intent: { objectiveType: "SALES_COMPARISON", requestedOutputs: [] },
      })
      .mockResolvedValueOnce({
        workflowId: wfB,
        workflowStatus: "PLANNING",
        planningReady: true,
        intent: { objectiveType: "PAYMENT_FAILURE_ANALYSIS", requestedOutputs: [] },
      });

    mockPlanWorkflow.mockRejectedValueOnce(new Error("Planner failure for B"));
    mockFetchWorkflowDetail.mockImplementation(async (id: string) => ({
      workflow: { id, status: id === wfB ? "FAILED" : "PLANNING" },
      steps: [],
    }));

    renderWithProviders(<IntentWorkspacePage />);
    const input = screen.getByLabelText(/natural-language objective/i);

    fireEvent.change(input, { target: { value: "First objective" } });
    fireEvent.click(screen.getByRole("button", { name: /submit intent/i }));
    await waitFor(() => expect(mockFetchWorkflowDetail).toHaveBeenCalledWith(wfA));

    mockFetchWorkflowDetail.mockClear();

    fireEvent.change(input, { target: { value: "Second objective" } });
    fireEvent.click(screen.getByRole("button", { name: /submit intent/i }));

    await waitFor(() => {
      expect(screen.getByText(/Planner failure for B/i)).toBeInTheDocument();
      expect(mockFetchWorkflowDetail).toHaveBeenCalledWith(wfB);
      expect(mockFetchWorkflowDetail).not.toHaveBeenCalledWith(wfA);
    });
  });

  it("IF-102A: allows retry when verifyWorkflow resolves with non-passing status (FAILED), and blocks repeat after PASSED", async () => {
    const wfId = "00000000-0000-4000-8000-00000000102a";
    const execId = "00000000-0000-4000-8000-00000000e102";

    mockSubmitIntent.mockResolvedValueOnce({
      workflowId: wfId,
      workflowStatus: "PLANNING",
      planningReady: true,
      intent: { objectiveType: "SALES_COMPARISON", requestedOutputs: ["SALES_PERIOD_COMPARISON"] },
    });
    mockPlanWorkflow.mockResolvedValueOnce({
      workflowId: wfId,
      workflowStatus: "VALIDATING",
      planningOutcome: "PLANNED",
      plan: { steps: [], totalCost: 3 },
    });
    mockExecuteWorkflow.mockResolvedValueOnce({
      workflowId: wfId,
      executionId: execId,
      requiresApproval: false,
      readyForVerification: true,
    });
    mockVerifyWorkflow
      .mockResolvedValueOnce({
        workflowId: wfId,
        status: "FAILED",
        workflowStatus: "VERIFICATION_FAILED",
        summary: "Oracle mismatch on first attempt",
      })
      .mockResolvedValueOnce({
        workflowId: wfId,
        status: "PASSED",
        workflowStatus: "COMPLETED",
        summary: "Verification passed on retry",
      });

    mockFetchWorkflowDetail
      .mockResolvedValueOnce({
        workflow: { id: wfId, status: "VERIFICATION_FAILED", executionId: execId },
        steps: [],
      })
      .mockResolvedValue({
        workflow: { id: wfId, status: "COMPLETED", executionId: execId },
        steps: [],
      });

    renderWithProviders(<IntentWorkspacePage />);
    const input = screen.getByLabelText(/natural-language objective/i);
    fireEvent.change(input, { target: { value: "Verify non-passing retry" } });
    fireEvent.click(screen.getByRole("button", { name: /submit intent/i }));

    await waitFor(() => {
      expect(screen.getByText("Oracle mismatch on first attempt")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /retry verification/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /retry verification/i }));

    await waitFor(() => {
      expect(mockVerifyWorkflow).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Verification passed on retry")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /retry verification/i })).not.toBeInTheDocument();
    });
  });

  it("IF-103A: flushes suppressed SSE terminal refresh after imperative operation settles with failure", async () => {
    const wfId = "00000000-0000-4000-8000-00000000103a";
    const listeners = new Map<string, Array<() => void>>();
    const OriginalEventSource = globalThis.EventSource;

    class MockEventSource {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      addEventListener(type: string, cb: () => void) {
        const list = listeners.get(type) ?? [];
        list.push(cb);
        listeners.set(type, list);
      }
      close() {}
    }
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;

    try {
      let rejectExecute!: (err: Error) => void;
      mockSubmitIntent.mockResolvedValueOnce({
        workflowId: wfId,
        workflowStatus: "PLANNING",
        planningReady: true,
        intent: { objectiveType: "SALES_COMPARISON", requestedOutputs: [] },
      });
      mockPlanWorkflow.mockResolvedValueOnce({
        workflowId: wfId,
        workflowStatus: "VALIDATING",
        planningOutcome: "PLANNED",
        plan: { steps: [], totalCost: 3 },
      });
      mockExecuteWorkflow.mockImplementationOnce(
        () =>
          new Promise((_, rej) => {
            rejectExecute = rej;
          }),
      );
      mockFetchWorkflowDetail.mockResolvedValue({
        workflow: { id: wfId, status: "COMPLETED", verificationStatus: "PASSED" },
        steps: [],
      });

      renderWithProviders(<IntentWorkspacePage />);
      const input = screen.getByLabelText(/natural-language objective/i);
      fireEvent.change(input, { target: { value: "SSE deferred flush test" } });
      fireEvent.click(screen.getByRole("button", { name: /submit intent/i }));

      await waitFor(() => expect(listeners.has("workflow.terminal")).toBe(true));

      mockFetchWorkflowDetail.mockClear();
      // Fire terminal event while executeWorkflow is still in-flight (imperativeInFlightRef = true)
      for (const cb of listeners.get("workflow.terminal") ?? []) cb();
      expect(mockFetchWorkflowDetail).not.toHaveBeenCalled();

      // Now fail executeWorkflow — finally must flush the deferred SSE refresh!
      rejectExecute(new Error("Transient network drop"));

      await waitFor(() => {
        expect(mockFetchWorkflowDetail).toHaveBeenCalledWith(wfId);
      });
    } finally {
      globalThis.EventSource = OriginalEventSource;
    }
  });
});
