import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type {
  ClarificationAnswerInput,
  InterpretIntentData,
  PermissionCode,
  PlanWorkflowResponseData,
  WorkflowApprovalDto,
  WorkflowClarificationDto,
  WorkflowDetailDto,
  WorkflowRecoveryResponseDto,
  WorkflowVerificationRunDto,
} from "@intentflow/shared";
import { AlertCircle, CheckCircle2, Play, RotateCcw, Send } from "lucide-react";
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
  fetchClarificationsTyped,
  planWorkflow,
  recoverWorkflow,
  rejectWorkflow,
  submitClarification,
  submitIntent,
  verifyWorkflow,
} from "../intent.api";
import { ApprovalPanel } from "../components/ApprovalPanel";
import { ClarificationPanel } from "../components/ClarificationPanel";
import { ResultRenderer, type StepResultEntry } from "../components/ResultRenderer";
import { WorkflowGraphPanel, type GraphStepInfo } from "../components/WorkflowGraphPanel";
import { ExplainableOptimizationPanel } from "../components/ExplainableOptimizationPanel";
import { SavedObjectivesPanel } from "../components/SavedObjectivesPanel";
import { COMMAND_SUGGESTIONS, DEMO_SCENARIOS } from "../data/demo-scenarios";

const TERMINAL_STATUSES = new Set(["COMPLETED", "FAILED", "BLOCKED", "CANCELLED"]);

export function IntentWorkspacePage() {
  const { user } = useAuth();
  return <IntentWorkspaceContent key={user?.id ?? "anon"} />;
}

function IntentWorkspaceContent() {
  const { user, hasAllPermissions } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const checkPermissions = React.useCallback(
    (perms: readonly PermissionCode[]) =>
      typeof hasAllPermissions === "function"
        ? hasAllPermissions(perms)
        : perms.every((p) => user?.permissions?.includes(p) ?? false),
    [hasAllPermissions, user],
  );

  const [objective, setObjective] = React.useState(() => searchParams.get("objective") ?? "");
  const [workflowId, setWorkflowId] = React.useState<string | null>(null);
  const [interpretation, setInterpretation] = React.useState<InterpretIntentData | null>(null);
  const [plan, setPlan] = React.useState<PlanWorkflowResponseData | null>(null);
  const [detail, setDetail] = React.useState<WorkflowDetailDto | null>(null);
  const [approval, setApproval] = React.useState<WorkflowApprovalDto | null>(null);
  const [clarification, setClarification] = React.useState<WorkflowClarificationDto | null>(null);
  const [verification, setVerification] = React.useState<WorkflowVerificationRunDto | null>(null);
  const [recovery, setRecovery] = React.useState<WorkflowRecoveryResponseDto | null>(null);
  const [selectedStepId, setSelectedStepId] = React.useState<string | null>(null);
  const [liveStatus, setLiveStatus] = React.useState<
    "idle" | "connecting" | "connected" | "reconnecting" | "polling" | "closed"
  >("idle");
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const generationRef = React.useRef(0);
  const executeInFlightRef = React.useRef<string | null>(null);
  const verifyInFlightRef = React.useRef<string | null>(null);
  const detailInFlightRef = React.useRef<{
    key: string;
    promise: Promise<WorkflowDetailDto | null>;
  } | null>(null);

  const clearWorkflowState = React.useCallback(() => {
    generationRef.current += 1;
    executeInFlightRef.current = null;
    verifyInFlightRef.current = null;
    detailInFlightRef.current = null;
    setWorkflowId(null);
    setInterpretation(null);
    setPlan(null);
    setDetail(null);
    setApproval(null);
    setClarification(null);
    setVerification(null);
    setRecovery(null);
    setSelectedStepId(null);
    setLiveStatus("idle");
    setError("");
  }, []);

  const refreshDetail = React.useCallback(async (wfId: string, gen: number) => {
    const key = `${wfId}:${gen}`;
    if (detailInFlightRef.current?.key === key) {
      return detailInFlightRef.current.promise;
    }
    const promise = (async () => {
      try {
        const nextDetail = await fetchWorkflowDetail(wfId);
        if (generationRef.current !== gen) return null;
        setDetail(nextDetail);
        return nextDetail;
      } catch {
        return null;
      } finally {
        if (detailInFlightRef.current?.key === key) {
          detailInFlightRef.current = null;
        }
      }
    })();
    detailInFlightRef.current = { key, promise };
    return promise;
  }, []);

  const triggerVerifyOnce = React.useCallback(
    async (wfId: string, gen: number) => {
      if (verifyInFlightRef.current === wfId) return;
      verifyInFlightRef.current = wfId;
      try {
        const verified = await verifyWorkflow(wfId);
        if (generationRef.current !== gen) return;
        setVerification(verified);
        await refreshDetail(wfId, gen);
      } catch (err) {
        if (generationRef.current !== gen) return;
        setError(err instanceof Error ? err.message : "Unable to verify workflow.");
      }
    },
    [refreshDetail],
  );

  const runExecutionAndFollowup = React.useCallback(
    async (wfId: string, gen: number) => {
      const execKey = `${wfId}:${gen}`;
      if (executeInFlightRef.current === execKey) return;
      executeInFlightRef.current = execKey;
      try {
        const result = await executeWorkflow(wfId);
        if (generationRef.current !== gen) return;
        if (result.requiresApproval) {
          const [approvals] = await Promise.all([fetchApprovals(wfId), refreshDetail(wfId, gen)]);
          if (generationRef.current !== gen) return;
          setApproval(approvals.find((item) => item.status === "PENDING") ?? approvals[0] ?? null);
        } else if (result.readyForVerification) {
          await triggerVerifyOnce(wfId, gen);
        } else {
          await refreshDetail(wfId, gen);
        }
      } finally {
        if (executeInFlightRef.current === execKey) {
          executeInFlightRef.current = null;
        }
      }
    },
    [refreshDetail, triggerVerifyOnce],
  );

  const submit = async (overrideObjective?: string) => {
    const targetObjective = (overrideObjective ?? objective).trim();
    if (overrideObjective !== undefined) {
      setObjective(overrideObjective);
    }
    if (targetObjective.length < 3) {
      setError("Enter a more descriptive business objective.");
      return;
    }
    clearWorkflowState();
    const gen = generationRef.current;
    setBusy(true);
    try {
      const result = await submitIntent(targetObjective);
      if (generationRef.current !== gen) return;
      setWorkflowId(result.workflowId);
      setLiveStatus("connecting");
      setInterpretation(result);

      if (result.workflowStatus === "AWAITING_CLARIFICATION") {
        const list = await fetchClarificationsTyped(result.workflowId);
        if (generationRef.current !== gen) return;
        const open = list.find((c) => c.status === "OPEN" || c.status === "PARTIALLY_ANSWERED");
        setClarification(open ?? list[0] ?? null);
        await refreshDetail(result.workflowId, gen);
      } else if (result.planningReady) {
        const planned = await planWorkflow(result.workflowId);
        if (generationRef.current !== gen) return;
        setPlan(planned);
        if (planned.planningOutcome === "PLANNED") {
          await runExecutionAndFollowup(result.workflowId, gen);
        } else {
          await refreshDetail(result.workflowId, gen);
        }
      } else {
        await refreshDetail(result.workflowId, gen);
      }
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to submit the objective.");
      if (workflowId) await refreshDetail(workflowId, gen);
    } finally {
      if (generationRef.current === gen) setBusy(false);
    }
  };

  const execute = async () => {
    if (!workflowId) return;
    const gen = generationRef.current;
    setBusy(true);
    setError("");
    try {
      await runExecutionAndFollowup(workflowId, gen);
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to execute the workflow.");
      await refreshDetail(workflowId, gen);
    } finally {
      if (generationRef.current === gen) setBusy(false);
    }
  };

  const handleApprove = async () => {
    if (!workflowId || !approval) return;
    const gen = generationRef.current;
    setBusy(true);
    setError("");
    try {
      const decision = await approveWorkflow(workflowId, approval);
      if (generationRef.current !== gen) return;
      setApproval(decision.approval);
      await refreshDetail(workflowId, gen);
      if (decision.continuedExecution?.readyForVerification) {
        await triggerVerifyOnce(workflowId, gen);
      }
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to approve the operation.");
    } finally {
      if (generationRef.current === gen) setBusy(false);
    }
  };

  const handleReject = async (reason: string) => {
    if (!workflowId || !approval) return;
    const gen = generationRef.current;
    setBusy(true);
    setError("");
    try {
      const decision = await rejectWorkflow(workflowId, { ...approval, decisionComment: reason });
      if (generationRef.current !== gen) return;
      setApproval(decision.approval);
      await refreshDetail(workflowId, gen);
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to reject the operation.");
    } finally {
      if (generationRef.current === gen) setBusy(false);
    }
  };

  const handleClarifySubmit = async (answers: ClarificationAnswerInput[]) => {
    if (!workflowId || !clarification) return;
    const gen = generationRef.current;
    setBusy(true);
    setError("");
    try {
      const res = await submitClarification(workflowId, {
        clarificationId: clarification.id,
        expectedRevision: clarification.revision,
        answers,
        replanOnResolve: true,
      });
      if (generationRef.current !== gen) return;

      const updatedClar = res.clarification as WorkflowClarificationDto | undefined;
      const planningReady = Boolean(res.planningReady);
      if (
        updatedClar &&
        (updatedClar.status === "OPEN" || updatedClar.status === "PARTIALLY_ANSWERED")
      ) {
        setClarification(updatedClar);
      } else {
        setClarification(null);
      }
      if (planningReady || updatedClar?.status === "RESOLVED") {
        const rawPlan = res.plan as Record<string, unknown> | undefined;
        let readyToExecute = false;
        if (rawPlan && Array.isArray(rawPlan.steps)) {
          setPlan({
            workflowId,
            workflowStatus: String(res.workflowStatus ?? "VALIDATING"),
            planningOutcome: "PLANNED",
            plan: rawPlan as unknown as PlanWorkflowResponseData["plan"],
            planHash: (rawPlan.planHash as string | undefined) ?? null,
            totalPlannedCost: Number(rawPlan.totalCost ?? 0),
            pendingStepCount: rawPlan.steps.length,
            requiresHumanApproval: true,
            autonomousExecutionBlockedByPhase: true,
            diagnostics: null,
          });
          readyToExecute = true;
        } else {
          const planned = await planWorkflow(workflowId);
          if (generationRef.current !== gen) return;
          setPlan(planned);
          readyToExecute = planned.planningOutcome === "PLANNED";
        }
        if (readyToExecute) {
          await runExecutionAndFollowup(workflowId, gen);
        } else {
          await refreshDetail(workflowId, gen);
        }
      } else {
        await refreshDetail(workflowId, gen);
      }
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to submit clarification.");
      const list = await fetchClarificationsTyped(workflowId).catch(() => []);
      if (generationRef.current === gen && list.length > 0) {
        setClarification(
          list.find((c) => c.status === "OPEN" || c.status === "PARTIALLY_ANSWERED") ?? null,
        );
      }
    } finally {
      if (generationRef.current === gen) setBusy(false);
    }
  };

  const handleRecover = async () => {
    if (!workflowId) return;
    const gen = generationRef.current;
    setBusy(true);
    setError("");
    try {
      const res = await recoverWorkflow(workflowId);
      if (generationRef.current !== gen) return;
      setRecovery(res);
      await refreshDetail(workflowId, gen);
      if (res.workflowStatus === "VERIFYING") {
        await triggerVerifyOnce(workflowId, gen);
      }
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to recover workflow.");
    } finally {
      if (generationRef.current === gen) setBusy(false);
    }
  };

  // SSE + Bounded Fallback Polling (IF-081)
  React.useEffect(() => {
    if (!workflowId) return;
    const gen = generationRef.current;
    let disposed = false;
    let pollTimer: number | null = null;

    const stopPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      if (disposed || pollTimer !== null) return;
      setLiveStatus("polling");
      pollTimer = window.setInterval(() => {
        if (disposed || generationRef.current !== gen) {
          stopPolling();
          return;
        }
        void refreshDetail(workflowId, gen).then((next) => {
          if (next && TERMINAL_STATUSES.has(next.workflow.status)) {
            stopPolling();
            setLiveStatus("closed");
          }
        });
      }, 2000);
    };

    const eventSource = new EventSource(`${API_BASE_URL}/workflows/${workflowId}/events`, {
      withCredentials: true,
    });

    eventSource.onopen = () => {
      if (disposed) return;
      stopPolling();
      setLiveStatus("connected");
    };

    eventSource.addEventListener("workflow.snapshot", () => {
      if (disposed || generationRef.current !== gen) return;
      void refreshDetail(workflowId, gen);
    });

    eventSource.addEventListener("workflow.state_changed", () => {
      if (disposed || generationRef.current !== gen) return;
      void refreshDetail(workflowId, gen);
    });

    eventSource.addEventListener("workflow.unauthorized", () => {
      disposed = true;
      stopPolling();
      eventSource.close();
      if (generationRef.current === gen) {
        setLiveStatus("closed");
        setError("Workflow stream authorization ended.");
      }
    });

    eventSource.addEventListener("workflow.terminal", () => {
      if (disposed || generationRef.current !== gen) return;
      stopPolling();
      eventSource.close();
      setLiveStatus("closed");
      void refreshDetail(workflowId, gen);
    });

    eventSource.onerror = () => {
      if (disposed) return;
      setLiveStatus("reconnecting");
      startPolling();
    };

    return () => {
      disposed = true;
      stopPolling();
      eventSource.close();
    };
  }, [workflowId, refreshDetail]);

  const currentStatus =
    detail?.workflow.status ??
    verification?.workflowStatus ??
    plan?.workflowStatus ??
    interpretation?.workflowStatus ??
    "INTERPRETING";

  const detailSteps = (detail?.steps ?? []) as Array<Record<string, unknown>>;
  const planSteps = plan?.plan?.steps ?? [];
  const graphSteps: GraphStepInfo[] =
    planSteps.length > 0
      ? planSteps.map((ps, idx) => {
          const persisted = detailSteps.find((ds) => ds.logicalStepId === ps.stepId);
          return {
            stepId: ps.stepId,
            stepIndex: idx,
            actionId: ps.actionId,
            title: ps.title,
            actionMode: String(ps.concreteInput?.mode ?? ""),
            dependsOnStepIndices: ps.dependsOnStepIndices,
            estimatedCost: ps.cost?.totalCost ?? 0,
            approvalPolicy: ps.approvalPolicy,
            concreteInput: ps.concreteInput,
            status: persisted ? String(persisted.status) : "PLANNED",
            outcome: persisted ? (persisted.lastOutcome as string | null) : null,
            attemptCount: persisted ? Number(persisted.attemptCount ?? 0) : 0,
            durationMs: persisted ? (persisted.durationMs as number | null) : null,
            verificationStatus: verification?.status ?? detail?.workflow.verificationStatus ?? null,
          };
        })
      : [];

  const resultEntries: StepResultEntry[] = detailSteps.map((ds) => ({
    logicalStepId: String(ds.logicalStepId ?? ds.id),
    actionId: String(ds.actionId),
    actionMode: String(((ds.inputJson as Record<string, unknown> | undefined)?.mode ?? "") || ""),
    status: String(ds.status ?? "PENDING"),
    output: (ds.outputJson as Record<string, unknown> | null) ?? null,
  }));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-slate-100">
          What would you like to accomplish?
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">
          Describe your business objective. IntentFlow builds an authorized workflow, executes the
          required actions and independently verifies the result.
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
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-500">{objective.length}/2000</span>
            <Button disabled={objective.trim().length < 3} onClick={() => void submit()}>
              <Send className="h-4 w-4" />
              Submit intent
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Context-sensitive suggestions">
            {COMMAND_SUGGESTIONS.filter((s) => checkPermissions(s.requiredPermissions)).map(
              (sug) => (
                <button
                  key={sug.id}
                  type="button"
                  onClick={() => setObjective(sug.objective)}
                  className="rounded-full border border-slate-700/80 bg-slate-900/70 px-2.5 py-1 text-xs text-slate-300 transition hover:border-indigo-400/60 hover:text-slate-100"
                >
                  {sug.label}
                </button>
              ),
            )}
          </div>
          {error ? (
            <div role="alert" className="mt-3 flex items-center gap-2 text-sm text-red-400">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {!workflowId ? (
        <div className="space-y-5">
          <div>
            <h2 className="mb-2 text-sm font-medium text-slate-300">
              Demo Scenario Launcher (Enforces Standard RBAC &amp; Approval Gates)
            </h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {DEMO_SCENARIOS.filter((s) => checkPermissions(s.requiredPermissions)).map(
                (scenario) => (
                  <button
                    key={scenario.id}
                    type="button"
                    onClick={() => setObjective(scenario.objective)}
                    className="rounded-md border border-slate-800 bg-slate-900/60 p-4 text-left text-sm text-slate-300 transition hover:border-slate-700 hover:bg-slate-900"
                  >
                    <div className="mb-1.5 flex items-center justify-between text-xs text-indigo-400">
                      <span className="font-mono font-semibold">{scenario.code}</span>
                      <span>{scenario.category}</span>
                    </div>
                    <div className="font-medium text-slate-100">{scenario.title}</div>
                    <div className="mt-1 text-xs text-slate-400">{scenario.expectedOutcome}</div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {scenario.requiresApproval ? (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                          Human Approval
                        </span>
                      ) : null}
                      {scenario.requiresClarification ? (
                        <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                          Guided Clarification
                        </span>
                      ) : null}
                    </div>
                  </button>
                ),
              )}
            </div>
          </div>
          {checkPermissions(["workflows:create"]) ? (
            <SavedObjectivesPanel
              currentObjective={objective}
              onRunObjective={(obj) => void submit(obj)}
            />
          ) : null}
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-4">
            <WorkflowGraphPanel
              steps={graphSteps}
              selectedStepId={selectedStepId}
              onSelectStep={setSelectedStepId}
            />
            <ResultRenderer steps={resultEntries} />
          </div>

          <div className="space-y-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <CardTitle>Interpretation</CardTitle>
                <StatusBadge status={currentStatus} />
              </CardHeader>
              <CardContent className="space-y-2 text-xs text-slate-300">
                <div className="flex items-center justify-between text-slate-400">
                  <span>Progress channel: {liveStatus}</span>
                  {workflowId ? (
                    <button
                      type="button"
                      onClick={() => void refreshDetail(workflowId, generationRef.current)}
                      className="text-indigo-400 hover:underline"
                    >
                      Refresh
                    </button>
                  ) : null}
                </div>
                {interpretation?.intent ? (
                  <div className="space-y-1 rounded-md border border-slate-800 bg-slate-950 p-3">
                    <div>
                      <span className="text-slate-500">Objective type: </span>
                      <span className="font-medium text-slate-100">
                        {interpretation.intent.objectiveType}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Requested outputs: </span>
                      {interpretation.intent.requestedOutputs.join(", ") || "—"}
                    </div>
                  </div>
                ) : null}
                <details className="text-slate-400">
                  <summary className="cursor-pointer">Technical details</summary>
                  <pre className="mt-1 max-h-48 overflow-auto rounded bg-slate-950 p-2 text-[11px] text-slate-300">
                    {JSON.stringify(interpretation?.intent ?? interpretation, null, 2)}
                  </pre>
                </details>
              </CardContent>
            </Card>

            {clarification ? (
              <ClarificationPanel
                clarification={clarification}
                busy={busy}
                onSubmit={(answers) => void handleClarifySubmit(answers)}
              />
            ) : null}

            {plan && currentStatus !== "COMPLETED" && !approval && !clarification ? (
              <Card>
                <CardHeader>
                  <CardTitle>Plan</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Planned cost</span>
                    <span className="font-mono text-slate-100">{plan.plan?.totalCost ?? "—"}</span>
                  </div>
                  <Button className="w-full" disabled={busy} onClick={() => void execute()}>
                    <Play className="h-4 w-4" />
                    Execute workflow
                  </Button>
                </CardContent>
              </Card>
            ) : null}

            {approval ? (
              <ApprovalPanel
                approval={approval}
                busy={busy}
                onApprove={() => void handleApprove()}
                onReject={(reason) => void handleReject(reason)}
              />
            ) : null}

            {currentStatus === "FAILED" || currentStatus === "BLOCKED" || recovery ? (
              <Card data-testid="recovery-panel">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <RotateCcw className="h-4 w-4 text-amber-400" />
                    Recovery
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs text-slate-300">
                  {recovery ? (
                    <div className="space-y-1">
                      <div>
                        <span className="text-slate-500">Decision: </span>
                        <span className="font-medium text-slate-100">
                          {recovery.latestDecision ?? "—"}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Reconciliation: </span>
                        {recovery.reconciliationStatus ?? "—"}
                      </div>
                    </div>
                  ) : (
                    <div>
                      Workflow paused or failed. Inspect recovery eligibility before retrying.
                    </div>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleRecover()}
                    className="w-full"
                  >
                    Run safe recovery check
                  </Button>
                </CardContent>
              </Card>
            ) : null}

            {verification ? (
              <Card data-testid="verification-panel">
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle>Independent verification</CardTitle>
                  <StatusBadge status={verification.status} />
                </CardHeader>
                <CardContent className="space-y-2 text-xs text-slate-300">
                  <div className="flex items-center gap-2">
                    {verification.status === "PASSED" ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-amber-400" />
                    )}
                    <span>{verification.summary}</span>
                  </div>
                  <details className="text-slate-400">
                    <summary className="cursor-pointer">Verification details</summary>
                    <pre className="mt-1 max-h-44 overflow-auto rounded bg-slate-950 p-2 text-[11px] text-slate-300">
                      {JSON.stringify(verification, null, 2)}
                    </pre>
                  </details>
                </CardContent>
              </Card>
            ) : null}
            {detail?.optimizationExplanation ? (
              <ExplainableOptimizationPanel explanation={detail.optimizationExplanation} />
            ) : null}
          </div>
        </div>
      )}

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
