import * as React from "react";
import { useNavigate } from "react-router-dom";
import { ReactFlow, Background, Controls, MiniMap, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { AlertCircle, CheckCircle2, Play, Send, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { StatusBadge } from "../../../components/business/StatusBadge";
import { useAuth } from "../../auth/useAuth";
import { API_BASE_URL } from "../../../services/api-client";
import { fetchWorkflowDetail } from "../../workflows/workflow.api";
import {
  approveWorkflow,
  executeWorkflow,
  fetchApprovals,
  fetchClarifications,
  planWorkflow,
  submitClarification,
  submitIntent,
  verifyWorkflow,
} from "../intent.api";

const examples = [
  "Find failed payments above ₹5,000 from the last seven days, analyze failure reasons and generate a CSV report.",
  "Find products below 10 units and create purchase order drafts to restock them to 50 units.",
  "Increase active premium skincare product prices by 10%.",
  "Compare November 2026 sales with October 2026 and show the top five products.",
  "Change the price of the serum.",
  "Compare selected products.",
];

export function IntentWorkspacePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [objective, setObjective] = React.useState("");
  const [workflowId, setWorkflowId] = React.useState<string | null>(null);
  const [interpretation, setInterpretation] = React.useState<Record<string, unknown> | null>(null);
  const [plan, setPlan] = React.useState<Record<string, unknown> | null>(null);
  const [execution, setExecution] = React.useState<Record<string, unknown> | null>(null);
  const [approval, setApproval] = React.useState<Record<string, unknown> | null>(null);
  const [verification, setVerification] = React.useState<Record<string, unknown> | null>(null);
  const [clarifications, setClarifications] = React.useState<Array<Record<string, unknown>>>([]);
  const [clarificationAnswers, setClarificationAnswers] = React.useState<Record<string, unknown>>(
    {},
  );
  const [liveStatus, setLiveStatus] = React.useState<"connecting" | "live" | "polling">(
    "connecting",
  );
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const submit = async () => {
    if (objective.trim().length < 3) {
      setError("Enter a more descriptive business objective.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await submitIntent(objective.trim());
      setWorkflowId(result.workflowId);
      setInterpretation(result as unknown as Record<string, unknown>);
      if (result.workflowStatus === "AWAITING_CLARIFICATION") {
        const questions = await fetchClarifications(result.workflowId);
        setClarifications(questions);
      }
      if (result.planningReady) {
        const planned = await planWorkflow(result.workflowId);
        setPlan(planned as unknown as Record<string, unknown>);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit the objective.");
    } finally {
      setBusy(false);
    }
  };

  const execute = async () => {
    if (!workflowId) return;
    setBusy(true);
    setError("");
    try {
      const result = await executeWorkflow(workflowId);
      setExecution(result as unknown as Record<string, unknown>);
      if (result.requiresApproval) {
        const approvals = await fetchApprovals(workflowId);
        setApproval(
          (approvals.find((item) => item.status === "PENDING") as unknown as Record<
            string,
            unknown
          >) ?? null,
        );
      } else if (result.readyForVerification) {
        const verified = await verifyWorkflow(workflowId);
        setVerification(verified as unknown as Record<string, unknown>);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to execute the workflow.");
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    if (!workflowId || !approval) return;
    setBusy(true);
    setError("");
    try {
      const decision = await approveWorkflow(workflowId, approval as never);
      setApproval(null);
      setExecution(decision.continuedExecution as unknown as Record<string, unknown>);
      if (decision.continuedExecution?.readyForVerification) {
        const verified = await verifyWorkflow(workflowId);
        setVerification(verified as unknown as Record<string, unknown>);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to approve the operation.");
    } finally {
      setBusy(false);
    }
  };

  React.useEffect(() => {
    if (!workflowId) return;
    let streamOpened = false;
    const eventSource = new EventSource(`${API_BASE_URL}/workflows/${workflowId}/events`, {
      withCredentials: true,
    });
    eventSource.onopen = () => {
      streamOpened = true;
      setLiveStatus("live");
    };
    eventSource.addEventListener("workflow.snapshot", (event) => {
      const snapshot = JSON.parse((event as MessageEvent).data) as Record<string, unknown>;
      setExecution(snapshot);
    });
    eventSource.addEventListener("workflow.terminal", (event) => {
      const terminal = JSON.parse((event as MessageEvent).data) as Record<string, unknown>;
      setExecution(terminal);
      void verifyWorkflow(workflowId)
        .then((result) => setVerification(result as unknown as Record<string, unknown>))
        .catch(() => undefined);
    });
    eventSource.onerror = () => {
      if (!streamOpened) setLiveStatus("polling");
    };

    const fallback = window.setInterval(() => {
      if (streamOpened) return;
      void fetchWorkflowDetail(workflowId)
        .then((detail) => setExecution(detail.workflow as unknown as Record<string, unknown>))
        .catch(() => setLiveStatus("polling"));
    }, 2000);

    void fetchClarifications(workflowId)
      .then(setClarifications)
      .catch(() => setClarifications([]));

    return () => {
      window.clearInterval(fallback);
      eventSource.close();
    };
  }, [workflowId]);

  const planRecord = plan as {
    plan?: {
      steps?: Array<{
        stepId: string;
        stepIndex: number;
        actionId: string;
        cost?: { totalCost?: number };
        concreteInput?: Record<string, unknown>;
      }>;
    };
    totalPlannedCost?: number;
  } | null;
  const nodes: Node[] =
    planRecord?.plan?.steps?.map((step, index) => ({
      id: step.stepId,
      position: { x: index * 260, y: 80 },
      data: {
        label: (
          <div className="min-w-[200px] text-left">
            <div className="text-xs text-slate-400">Step {step.stepIndex + 1}</div>
            <div className="font-medium text-slate-100">{step.actionId}</div>
            <div className="mt-1 text-xs text-slate-400">Cost {step.cost?.totalCost ?? 0}</div>
          </div>
        ),
      },
    })) ?? [];
  const edges: Edge[] = [];
  for (const step of planRecord?.plan?.steps ?? []) {
    const dependencies = (step as { dependsOnStepIndices?: number[] }).dependsOnStepIndices ?? [];
    for (const dependencyIndex of dependencies) {
      const source = planRecord?.plan?.steps?.find(
        (candidate) => candidate.stepIndex === dependencyIndex,
      );
      if (source) {
        edges.push({
          id: `${source.stepId}-${step.stepId}`,
          source: source.stepId,
          target: step.stepId,
          animated: false,
        });
      }
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-slate-100">
          What would you like to accomplish?
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">
          Describe a business objective. IntentFlow understands it, builds a workflow, executes
          authorized actions and verifies the result.
        </p>
      </div>

      <Card>
        <CardContent className="pt-5">
          <label
            htmlFor="intent-objective"
            className="mb-2 block text-sm font-medium text-slate-200"
          >
            Natural-language objective
          </label>
          <textarea
            id="intent-objective"
            value={objective}
            onChange={(event) => setObjective(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter") void submit();
            }}
            maxLength={2000}
            rows={4}
            className="w-full resize-y rounded-md border border-slate-700 bg-slate-950 px-3 py-3 text-sm text-slate-100 outline-none focus:border-indigo-400"
            placeholder="Example: Find failed payments above ₹5,000 from the last seven days..."
          />
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs text-slate-500">{objective.length}/2000</span>
            <Button disabled={busy} onClick={() => void submit()}>
              <Send className="h-4 w-4" />
              Submit intent
            </Button>
          </div>
          {error ? (
            <div role="alert" className="mt-3 flex items-center gap-2 text-sm text-red-400">
              <AlertCircle className="h-4 w-4" />
              {error}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {!workflowId ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {examples.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => setObjective(example)}
              className="rounded-md border border-slate-800 bg-slate-900/60 p-4 text-left text-sm text-slate-300 transition hover:border-slate-700 hover:bg-slate-900"
            >
              <Sparkles className="mb-2 h-4 w-4 text-indigo-400" />
              {example}
            </button>
          ))}
        </div>
      ) : null}

      {workflowId ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Workflow graph</CardTitle>
              </CardHeader>
              <CardContent className="h-[380px] overflow-hidden rounded-b-lg">
                {nodes.length > 0 ? (
                  <ReactFlow nodes={nodes} edges={edges} fitView nodesDraggable={false}>
                    <Background />
                    <Controls />
                    <MiniMap />
                  </ReactFlow>
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-slate-500">
                    The validated plan is not available yet.
                  </div>
                )}
              </CardContent>
            </Card>

            {execution ? (
              <Card>
                <CardHeader>
                  <CardTitle>Execution progress</CardTitle>
                </CardHeader>
                <CardContent>
                  <pre className="max-h-64 overflow-auto rounded-md bg-slate-950 p-3 text-xs text-slate-300">
                    {JSON.stringify(execution, null, 2)}
                  </pre>
                </CardContent>
              </Card>
            ) : null}
          </div>

          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Interpretation</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <StatusBadge
                  status={String(
                    (interpretation as { workflowStatus?: string })?.workflowStatus ??
                      "INTERPRETING",
                  )}
                />
                <div className="text-xs text-slate-500">Progress channel: {liveStatus}</div>
                <pre className="max-h-52 overflow-auto text-xs text-slate-300">
                  {JSON.stringify(
                    (interpretation as { intent?: unknown })?.intent ?? interpretation,
                    null,
                    2,
                  )}
                </pre>
              </CardContent>
            </Card>

            {clarifications.length > 0 ? (
              <Card>
                <CardHeader>
                  <CardTitle>Clarification required</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {clarifications.flatMap(
                    (item) =>
                      (item.questionsJson as Array<Record<string, unknown>> | undefined)?.map(
                        (question) => {
                          const id = String(question.id ?? question.questionId ?? "answer");
                          return (
                            <label key={id} className="block text-sm text-slate-300">
                              <span className="mb-1 block">
                                {String(question.prompt ?? question.question ?? id)}
                              </span>
                              <input
                                value={String(clarificationAnswers[id] ?? "")}
                                onChange={(event) =>
                                  setClarificationAnswers((current) => ({
                                    ...current,
                                    [id]: event.target.value,
                                  }))
                                }
                                className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                              />
                            </label>
                          );
                        },
                      ) ?? [],
                  )}
                  <Button
                    disabled={busy}
                    onClick={async () => {
                      if (!workflowId) return;
                      setBusy(true);
                      setError("");
                      try {
                        await submitClarification(workflowId, clarificationAnswers);
                        setClarifications([]);
                        const planned = await planWorkflow(workflowId);
                        setPlan(planned as unknown as Record<string, unknown>);
                      } catch (err) {
                        setError(
                          err instanceof Error ? err.message : "Unable to submit clarification.",
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Submit answers
                  </Button>
                </CardContent>
              </Card>
            ) : null}

            {plan ? (
              <Card>
                <CardHeader>
                  <CardTitle>Plan</CardTitle>
                </CardHeader>
                <CardContent className="text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Planned cost</span>
                    <span className="font-mono text-slate-100">
                      {planRecord?.totalPlannedCost ?? "—"}
                    </span>
                  </div>
                  <Button className="mt-4 w-full" disabled={busy} onClick={() => void execute()}>
                    <Play className="h-4 w-4" />
                    Execute workflow
                  </Button>
                </CardContent>
              </Card>
            ) : null}

            {approval ? (
              <Card>
                <CardHeader>
                  <CardTitle>Approval required</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <div className="text-slate-300">
                    This operation requires your explicit approval. Review the exact server-provided
                    preview before proceeding.
                  </div>
                  <pre className="max-h-48 overflow-auto rounded-md bg-slate-950 p-3 text-xs text-slate-300">
                    {JSON.stringify(
                      (approval as { preview?: unknown }).preview ?? approval,
                      null,
                      2,
                    )}
                  </pre>
                  <Button disabled={busy} onClick={() => void approve()} className="w-full">
                    <ShieldCheck className="h-4 w-4" />
                    Approve exact preview
                  </Button>
                </CardContent>
              </Card>
            ) : null}

            {verification ? (
              <Card>
                <CardHeader>
                  <CardTitle>Independent verification</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-2 text-sm">
                    {(verification as { status?: string }).status === "PASSED" ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    ) : (
                      <AlertCircle className="h-5 w-5 text-amber-400" />
                    )}
                    {String((verification as { status?: string }).status ?? "PENDING")}
                  </div>
                  <pre className="mt-3 max-h-52 overflow-auto text-xs text-slate-300">
                    {JSON.stringify(verification, null, 2)}
                  </pre>
                </CardContent>
              </Card>
            ) : null}
          </div>
        </div>
      ) : null}

      {workflowId ? (
        <Button variant="ghost" onClick={() => navigate(`/app/workflows/${workflowId}`)}>
          Open workflow history detail
        </Button>
      ) : null}
      {user ? (
        <div className="sr-only" aria-live="polite">
          Signed in as {user.role}
        </div>
      ) : null}
    </div>
  );
}
