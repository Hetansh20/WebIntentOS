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
import { PageHeader } from "../../../components/business/PageHeader";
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
import { type GraphStepInfo } from "../components/WorkflowGraphPanel";
import { ExplainableOptimizationPanel } from "../components/ExplainableOptimizationPanel";
import { SavedObjectivesPanel } from "../components/SavedObjectivesPanel";
import { COMMAND_SUGGESTIONS, DEMO_SCENARIOS } from "../data/demo-scenarios";

const LazyWorkflowGraphPanel = React.lazy(() =>
  import("../components/WorkflowGraphPanel").then((m) => ({ default: m.WorkflowGraphPanel })),
);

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
  const [verificationFailed, setVerificationFailed] = React.useState(false);
  const [recovery, setRecovery] = React.useState<WorkflowRecoveryResponseDto | null>(null);
  const [selectedStepId, setSelectedStepId] = React.useState<string | null>(null);
  const [liveStatus, setLiveStatus] = React.useState<
    "idle" | "connecting" | "connected" | "reconnecting" | "polling" | "closed"
  >("idle");
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const generationRef = React.useRef(0);
  const activeWorkflowIdRef = React.useRef<string | null>(null);
  const activeExecutionIdRef = React.useRef<string | null>(null);
  const detailRef = React.useRef<WorkflowDetailDto | null>(null);
  const imperativeInFlightRef = React.useRef(false);
  const executeInFlightRef = React.useRef<string | null>(null);
  const verifyInFlightRef = React.useRef<{ key: string; promise: Promise<void> } | null>(null);
  const verifiedExecutionsRef = React.useRef<Set<string>>(new Set());
  const detailInFlightRef = React.useRef<{
    key: string;
    promise: Promise<WorkflowDetailDto | null>;
  } | null>(null);

  React.useEffect(() => {
    return () => {
      generationRef.current += 1;
      activeWorkflowIdRef.current = null;
      activeExecutionIdRef.current = null;
      detailRef.current = null;
    };
  }, []);

  const clearWorkflowState = React.useCallback(() => {
    generationRef.current += 1;
    activeWorkflowIdRef.current = null;
    activeExecutionIdRef.current = null;
    detailRef.current = null;
    imperativeInFlightRef.current = false;
    executeInFlightRef.current = null;
    verifyInFlightRef.current = null;
    verifiedExecutionsRef.current.clear();
    detailInFlightRef.current = null;
    setWorkflowId(null);
    setInterpretation(null);
    setPlan(null);
    setDetail(null);
    setApproval(null);
    setClarification(null);
    setVerification(null);
    setVerificationFailed(false);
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
        if (generationRef.current !== gen || activeWorkflowIdRef.current !== wfId) return null;
        detailRef.current = nextDetail;
        if (nextDetail.workflow.executionId) {
          activeExecutionIdRef.current = nextDetail.workflow.executionId;
        }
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
    async (wfId: string, gen: number, executionIdOverride?: string | null) => {
      if (generationRef.current !== gen || activeWorkflowIdRef.current !== wfId) return;
      const targetExecId =
        executionIdOverride ??
        activeExecutionIdRef.current ??
        detailRef.current?.workflow.executionId ??
        null;

      if (detailRef.current && detailRef.current.workflow.id === wfId) {
        if (detailRef.current.workflow.status === "COMPLETED") return;
        if (
          targetExecId &&
          detailRef.current.workflow.executionId &&
          detailRef.current.workflow.executionId !== targetExecId
        ) {
          return;
        }
      }

      const key = `${wfId}:${targetExecId ?? "latest"}:${gen}`;
      if (verifiedExecutionsRef.current.has(key)) return;
      if (verifyInFlightRef.current?.key === key) {
        return verifyInFlightRef.current.promise;
      }

      const promise = (async () => {
        setVerificationFailed(false);
        try {
          const verified = await verifyWorkflow(
            wfId,
            targetExecId ? { executionId: targetExecId } : undefined,
          );
          if (generationRef.current !== gen || activeWorkflowIdRef.current !== wfId) return;
          verifiedExecutionsRef.current.add(key);
          setVerification(verified);
          setVerificationFailed(verified.status !== "PASSED");
          await refreshDetail(wfId, gen);
        } catch (err) {
          if (generationRef.current !== gen || activeWorkflowIdRef.current !== wfId) return;
          setVerificationFailed(true);
          setError(err instanceof Error ? err.message : "Unable to verify workflow.");
          await refreshDetail(wfId, gen);
        } finally {
          if (verifyInFlightRef.current?.key === key) {
            verifyInFlightRef.current = null;
          }
        }
      })();
      verifyInFlightRef.current = { key, promise };
      return promise;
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
        if (generationRef.current !== gen || activeWorkflowIdRef.current !== wfId) return;
        if (result.executionId) {
          activeExecutionIdRef.current = result.executionId;
        }
        if (result.requiresApproval) {
          const [approvals] = await Promise.all([fetchApprovals(wfId), refreshDetail(wfId, gen)]);
          if (generationRef.current !== gen || activeWorkflowIdRef.current !== wfId) return;
          setApproval(approvals.find((item) => item.status === "PENDING") ?? approvals[0] ?? null);
        } else if (result.readyForVerification) {
          await triggerVerifyOnce(wfId, gen, result.executionId);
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
    let createdWfId: string | null = null;
    imperativeInFlightRef.current = true;
    setBusy(true);
    try {
      const result = await submitIntent(targetObjective);
      if (generationRef.current !== gen) return;
      createdWfId = result.workflowId;
      activeWorkflowIdRef.current = result.workflowId;
      setWorkflowId(result.workflowId);
      setLiveStatus("connecting");
      setInterpretation(result);

      if (result.workflowStatus === "AWAITING_CLARIFICATION") {
        const list = await fetchClarificationsTyped(result.workflowId);
        if (generationRef.current !== gen || activeWorkflowIdRef.current !== result.workflowId) {
          return;
        }
        const open = list.find((c) => c.status === "OPEN" || c.status === "PARTIALLY_ANSWERED");
        setClarification(open ?? list[0] ?? null);
        await refreshDetail(result.workflowId, gen);
      } else if (result.planningReady) {
        const planned = await planWorkflow(result.workflowId);
        if (generationRef.current !== gen || activeWorkflowIdRef.current !== result.workflowId) {
          return;
        }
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
      if (createdWfId && activeWorkflowIdRef.current === createdWfId) {
        await refreshDetail(createdWfId, gen);
      }
    } finally {
      if (generationRef.current === gen) {
        imperativeInFlightRef.current = false;
        setBusy(false);
      }
    }
  };

  const execute = async () => {
    if (!workflowId) return;
    const gen = generationRef.current;
    imperativeInFlightRef.current = true;
    setBusy(true);
    setError("");
    try {
      await runExecutionAndFollowup(workflowId, gen);
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to execute the workflow.");
      await refreshDetail(workflowId, gen);
    } finally {
      if (generationRef.current === gen) {
        imperativeInFlightRef.current = false;
        setBusy(false);
      }
    }
  };

  const handleApprove = async () => {
    if (!workflowId || !approval) return;
    const gen = generationRef.current;
    imperativeInFlightRef.current = true;
    setBusy(true);
    setError("");
    try {
      const decision = await approveWorkflow(workflowId, approval);
      if (generationRef.current !== gen) return;
      setApproval(decision.approval);
      await refreshDetail(workflowId, gen);
      if (decision.continuedExecution?.executionId) {
        activeExecutionIdRef.current = decision.continuedExecution.executionId;
      }
      if (decision.continuedExecution?.readyForVerification) {
        await triggerVerifyOnce(workflowId, gen, decision.continuedExecution.executionId);
      }
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to approve the operation.");
    } finally {
      if (generationRef.current === gen) {
        imperativeInFlightRef.current = false;
        setBusy(false);
      }
    }
  };

  const handleReject = async (reason: string) => {
    if (!workflowId || !approval) return;
    const gen = generationRef.current;
    imperativeInFlightRef.current = true;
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
      if (generationRef.current === gen) {
        imperativeInFlightRef.current = false;
        setBusy(false);
      }
    }
  };

  const handleClarifySubmit = async (answers: ClarificationAnswerInput[]) => {
    if (!workflowId || !clarification) return;
    const gen = generationRef.current;
    imperativeInFlightRef.current = true;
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
      if (generationRef.current === gen) {
        imperativeInFlightRef.current = false;
        setBusy(false);
      }
    }
  };

  const handleRecover = async () => {
    if (!workflowId) return;
    const gen = generationRef.current;
    imperativeInFlightRef.current = true;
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
      if (generationRef.current === gen) {
        imperativeInFlightRef.current = false;
        setBusy(false);
      }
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
      if (disposed || generationRef.current !== gen || imperativeInFlightRef.current) return;
      void refreshDetail(workflowId, gen);
    });

    eventSource.addEventListener("workflow.state_changed", () => {
      if (disposed || generationRef.current !== gen || imperativeInFlightRef.current) return;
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
      if (
        !imperativeInFlightRef.current &&
        !(
          detailRef.current?.workflow.id === workflowId &&
          TERMINAL_STATUSES.has(detailRef.current.workflow.status)
        )
      ) {
        void refreshDetail(workflowId, gen);
      }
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

  const detailSteps = React.useMemo(
    () => (detail?.steps ?? []) as Array<Record<string, unknown>>,
    [detail?.steps],
  );
  const planSteps = React.useMemo(() => plan?.plan?.steps ?? [], [plan?.plan?.steps]);
  const workflowVerificationStatus = detail?.workflow.verificationStatus ?? null;
  const graphSteps: GraphStepInfo[] = React.useMemo(
    () =>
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
              verificationStatus: verification?.status ?? workflowVerificationStatus,
            };
          })
        : [],
    [planSteps, detailSteps, verification?.status, workflowVerificationStatus],
  );

  const resultEntries: StepResultEntry[] = React.useMemo(
    () =>
      detailSteps.map((ds) => ({
        logicalStepId: String(ds.logicalStepId ?? ds.id),
        actionId: String(ds.actionId),
        actionMode: String(
          ((ds.inputJson as Record<string, unknown> | undefined)?.mode ?? "") || "",
        ),
        status: String(ds.status ?? "PENDING"),
        output: (ds.outputJson as Record<string, unknown> | null) ?? null,
      })),
    [detailSteps],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Intent Workspace"
        description="Describe a business objective. IntentFlow plans authorized actions, pauses for human approval on mutations, and independently verifies the outcome."
      />

      <Card>
        <CardContent className="pt-5">
          <label
            htmlFor="intent-objective"
            className="mb-2 block text-sm font-medium text-[var(--text-primary)]"
          >
            What would you like to accomplish?
          </label>
          <textarea
            id="intent-objective"
            aria-label="Natural-language objective"
            value={objective}
            onChange={(event) => setObjective(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (!event.shiftKey || event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                if (!busy && objective.trim().length >= 3) {
                  void submit();
                }
              }
            }}
            maxLength={2000}
            rows={3}
            className="w-full resize-y rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
            placeholder="Describe a business objective, for example: Find low-stock products and prepare purchase-order drafts."
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--text-muted)] tabular-nums">
              {objective.length}/2000 · Enter to submit, Shift+Enter for new line
            </span>
            <Button disabled={objective.trim().length < 3} onClick={() => void submit()}>
              <Send className="h-4 w-4" aria-hidden="true" />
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
                  className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {sug.label}
                </button>
              ),
            )}
          </div>
          {error ? (
            <div role="alert" className="mt-3 flex items-center gap-2 text-sm text-[var(--danger)]">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {!workflowId ? (
        <div className="space-y-5">
          <div>
            <h2 className="mb-2.5 text-sm font-semibold text-[var(--text-primary)]">
              Supported Workflows
            </h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {DEMO_SCENARIOS.filter((s) => checkPermissions(s.requiredPermissions)).map(
                (scenario) => (
                  <button
                    key={scenario.id}
                    type="button"
                    onClick={() => setObjective(scenario.objective)}
                    className="rounded-md border border-[var(--border)] bg-[var(--surface)] p-4 text-left text-sm text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)] cursor-pointer"
                  >
                    <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--primary)]">
                      <span className="font-mono font-semibold">{scenario.code}</span>
                      <span className="text-[var(--text-muted)]">{scenario.category}</span>
                    </div>
                    <div className="font-medium text-[var(--text-primary)]">{scenario.title}</div>
                    <div className="mt-1 text-xs text-[var(--text-secondary)]">
                      {scenario.expectedOutcome}
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {scenario.requiresApproval ? (
                        <span className="rounded border border-[var(--warning)]/30 bg-[var(--warning-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--warning)]">
                          Human Approval
                        </span>
                      ) : null}
                      {scenario.requiresClarification ? (
                        <span className="rounded border border-[var(--primary)]/30 bg-[var(--selected)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--primary)]">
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
            <React.Suspense
              fallback={
                <Card>
                  <CardContent className="py-8 text-center text-xs text-[var(--text-secondary)]">
                    Loading workflow graph…
                  </CardContent>
                </Card>
              }
            >
              <LazyWorkflowGraphPanel
                steps={graphSteps}
                selectedStepId={selectedStepId}
                onSelectStep={setSelectedStepId}
              />
            </React.Suspense>
            <ResultRenderer steps={resultEntries} />
          </div>

          <div className="space-y-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <CardTitle>Interpretation</CardTitle>
                <StatusBadge status={currentStatus} />
              </CardHeader>
              <CardContent className="space-y-2 text-xs text-[var(--text-secondary)]">
                <div className="flex items-center justify-between text-[var(--text-secondary)]">
                  <span>Progress channel: {liveStatus}</span>
                  {workflowId ? (
                    <button
                      type="button"
                      onClick={() => void refreshDetail(workflowId, generationRef.current)}
                      className="font-medium text-[var(--primary)] hover:underline cursor-pointer"
                    >
                      Refresh
                    </button>
                  ) : null}
                </div>
                {interpretation?.intent ? (
                  <div className="space-y-1 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                    <div>
                      <span className="text-[var(--text-muted)]">Objective type: </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {interpretation.intent.objectiveType}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)]">Requested outputs: </span>
                      <span className="text-[var(--text-primary)]">
                        {interpretation.intent.requestedOutputs.join(", ") || "—"}
                      </span>
                    </div>
                  </div>
                ) : null}
                <details className="text-[var(--text-secondary)]">
                  <summary className="cursor-pointer">Technical details</summary>
                  <pre className="mt-1 max-h-48 overflow-auto rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-2 font-mono text-[11px] text-[var(--text-primary)]">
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
                    <span className="text-[var(--text-secondary)]">Planned cost</span>
                    <span className="font-mono tabular-nums text-[var(--text-primary)]">
                      {plan.plan?.totalCost ?? "—"}
                    </span>
                  </div>
                  <Button className="w-full" disabled={busy} onClick={() => void execute()}>
                    <Play className="h-4 w-4" aria-hidden="true" />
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
                    <RotateCcw className="h-4 w-4 text-[var(--warning)]" aria-hidden="true" />
                    Recovery
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs text-[var(--text-secondary)]">
                  {recovery ? (
                    <div className="space-y-1">
                      <div>
                        <span className="text-[var(--text-muted)]">Decision: </span>
                        <span className="font-medium text-[var(--text-primary)]">
                          {recovery.latestDecision ?? "—"}
                        </span>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)]">Reconciliation: </span>
                        <span className="text-[var(--text-primary)]">
                          {recovery.reconciliationStatus ?? "—"}
                        </span>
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

            {verification ||
            verificationFailed ||
            currentStatus === "VERIFYING" ||
            currentStatus === "VERIFICATION_FAILED" ? (
              <Card data-testid="verification-panel">
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle>Independent verification</CardTitle>
                  <StatusBadge
                    status={verification?.status ?? (verificationFailed ? "FAILED" : currentStatus)}
                  />
                </CardHeader>
                <CardContent className="space-y-2 text-xs text-[var(--text-secondary)]">
                  {verification ? (
                    <>
                      <div className="flex items-center gap-2 text-[var(--text-primary)]">
                        {verification.status === "PASSED" ? (
                          <CheckCircle2
                            className="h-4 w-4 shrink-0 text-[var(--success)]"
                            aria-hidden="true"
                          />
                        ) : (
                          <AlertCircle
                            className="h-4 w-4 shrink-0 text-[var(--warning)]"
                            aria-hidden="true"
                          />
                        )}
                        <span>{verification.summary}</span>
                      </div>
                      <details className="text-[var(--text-secondary)]">
                        <summary className="cursor-pointer">Verification details</summary>
                        <pre className="mt-1 max-h-44 overflow-auto rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-2 font-mono text-[11px] text-[var(--text-primary)]">
                          {JSON.stringify(verification, null, 2)}
                        </pre>
                      </details>
                    </>
                  ) : (
                    <div className="text-[var(--text-secondary)]">
                      {verificationFailed
                        ? "Verification did not complete. Retry verification if the workflow is in a verifiable state."
                        : "Verification pending."}
                    </div>
                  )}
                  {workflowId &&
                  currentStatus !== "COMPLETED" &&
                  verification?.status !== "PASSED" &&
                  (currentStatus === "VERIFYING" ||
                    currentStatus === "EXECUTED" ||
                    currentStatus === "VERIFICATION_FAILED") ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void triggerVerifyOnce(
                          workflowId,
                          generationRef.current,
                          activeExecutionIdRef.current,
                        )
                      }
                      className="w-full"
                    >
                      Retry verification
                    </Button>
                  ) : null}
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
