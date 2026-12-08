import * as React from "react";
import type {
  ClarificationAnswerInput,
  InterpretIntentData,
  PlanWorkflowResponseData,
  WorkflowApprovalDto,
  WorkflowClarificationDto,
  WorkflowDetailDto,
  WorkflowRecoveryResponseDto,
  WorkflowVerificationRunDto,
} from "@intentflow/shared";
import { API_BASE_URL, ApiClientError } from "../../services/api-client";
import { fetchWorkflowDetail } from "../workflows/workflow.api";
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
} from "./intent.api";

export const TERMINAL_WORKFLOW_STATUSES = new Set(["COMPLETED", "FAILED", "BLOCKED", "CANCELLED"]);

const VERIFIABLE_BACKEND_STATUSES = new Set(["VERIFYING", "EXECUTED", "VERIFICATION_FAILED"]);

export type LiveChannelStatus =
  "idle" | "connecting" | "connected" | "reconnecting" | "polling" | "closed";

export interface WorkflowErrorInfo {
  message: string;
  correlationId?: string;
  workflowId?: string | null;
}

export interface WorkflowCoordinatorState {
  objective: string;
  setObjective: React.Dispatch<React.SetStateAction<string>>;
  workflowId: string | null;
  interpretation: InterpretIntentData | null;
  plan: PlanWorkflowResponseData | null;
  detail: WorkflowDetailDto | null;
  approval: WorkflowApprovalDto | null;
  clarification: WorkflowClarificationDto | null;
  verification: WorkflowVerificationRunDto | null;
  verificationFailed: boolean;
  recovery: WorkflowRecoveryResponseDto | null;
  selectedStepId: string | null;
  setSelectedStepId: React.Dispatch<React.SetStateAction<string | null>>;
  liveStatus: LiveChannelStatus;
  error: string;
  errorInfo: WorkflowErrorInfo | null;
  clearError: () => void;
  busy: boolean;
  hasPendingHumanDecision: boolean;
  generationRef: React.MutableRefObject<number>;
  activeExecutionIdRef: React.MutableRefObject<string | null>;
  clearWorkflowState: () => void;
  refreshDetail: (wfId: string, gen: number) => Promise<WorkflowDetailDto | null>;
  triggerVerifyOnce: (
    wfId: string,
    gen: number,
    executionIdOverride?: string | null,
  ) => Promise<void>;
  submit: (
    overrideObjective?: string,
    options?: { confirmReplace?: boolean },
  ) => Promise<string | null>;
  execute: () => Promise<void>;
  handleApprove: () => Promise<void>;
  handleReject: (reason: string) => Promise<void>;
  handleClarifySubmit: (answers: ClarificationAnswerInput[]) => Promise<void>;
  handleRecover: () => Promise<void>;
  globalComposerOpen: boolean;
  openGlobalComposer: () => void;
  closeGlobalComposer: () => void;
}

export function useWorkflowCoordinatorState(initialObjective = ""): WorkflowCoordinatorState {
  const [objective, setObjective] = React.useState(initialObjective);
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
  const [liveStatus, setLiveStatus] = React.useState<LiveChannelStatus>("idle");
  const [error, setError] = React.useState("");
  const [errorInfo, setErrorInfo] = React.useState<WorkflowErrorInfo | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [globalComposerOpen, setGlobalComposerOpen] = React.useState(false);

  const generationRef = React.useRef(0);
  const activeWorkflowIdRef = React.useRef<string | null>(null);
  const activeExecutionIdRef = React.useRef<string | null>(null);
  const detailRef = React.useRef<WorkflowDetailDto | null>(null);
  const submitInFlightRef = React.useRef(false);
  const imperativeInFlightRef = React.useRef(false);
  const sseRevisionRef = React.useRef(0);
  const pendingSseRefreshRef = React.useRef<{ wfId: string; gen: number; rev: number } | null>(
    null,
  );
  const pendingRetryTimerRef = React.useRef<number | null>(null);
  const pendingRetryCountRef = React.useRef(0);
  const executeInFlightRef = React.useRef<string | null>(null);
  const verifyInFlightRef = React.useRef<{ key: string; promise: Promise<void> } | null>(null);
  const verifiedExecutionsRef = React.useRef<Set<string>>(new Set());
  const detailInFlightRef = React.useRef<{
    key: string;
    startRev: number;
    promise: Promise<WorkflowDetailDto | null>;
  } | null>(null);

  const hasPendingHumanDecision = Boolean(
    workflowId &&
    (approval?.status === "PENDING" ||
      detail?.workflow.status === "AWAITING_APPROVAL" ||
      clarification?.status === "OPEN" ||
      clarification?.status === "PARTIALLY_ANSWERED" ||
      detail?.workflow.status === "AWAITING_CLARIFICATION" ||
      detail?.workflow.status === "OUTCOME_UNKNOWN" ||
      detail?.workflow.status === "RECOVERING"),
  );
  const hasPendingHumanDecisionRef = React.useRef(hasPendingHumanDecision);
  React.useEffect(() => {
    hasPendingHumanDecisionRef.current = hasPendingHumanDecision;
  }, [hasPendingHumanDecision]);

  const refreshDetailRef = React.useRef<
    ((wfId: string, gen: number) => Promise<WorkflowDetailDto | null>) | null
  >(null);

  React.useEffect(() => {
    return () => {
      generationRef.current += 1;
      activeWorkflowIdRef.current = null;
      activeExecutionIdRef.current = null;
      detailRef.current = null;
      submitInFlightRef.current = false;
      imperativeInFlightRef.current = false;
      pendingSseRefreshRef.current = null;
      if (pendingRetryTimerRef.current !== null) {
        window.clearTimeout(pendingRetryTimerRef.current);
        pendingRetryTimerRef.current = null;
      }
    };
  }, []);

  const clearWorkflowState = React.useCallback(() => {
    generationRef.current += 1;
    activeWorkflowIdRef.current = null;
    activeExecutionIdRef.current = null;
    detailRef.current = null;
    submitInFlightRef.current = false;
    imperativeInFlightRef.current = false;
    pendingSseRefreshRef.current = null;
    pendingRetryCountRef.current = 0;
    if (pendingRetryTimerRef.current !== null) {
      window.clearTimeout(pendingRetryTimerRef.current);
      pendingRetryTimerRef.current = null;
    }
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
    setBusy(false);
    setError("");
    setErrorInfo(null);
  }, []);

  const clearError = React.useCallback(() => {
    setError("");
    setErrorInfo(null);
  }, []);

  const refreshDetail = React.useCallback(async (wfId: string, gen: number) => {
    const key = `${wfId}:${gen}`;
    if (detailInFlightRef.current?.key === key) {
      if (sseRevisionRef.current > detailInFlightRef.current.startRev) {
        pendingSseRefreshRef.current = { wfId, gen, rev: sseRevisionRef.current };
      }
      return detailInFlightRef.current.promise;
    }
    const requestStartRev = sseRevisionRef.current;
    const promise = (async () => {
      let needsFollowUp = false;
      try {
        const nextDetail = await fetchWorkflowDetail(wfId);
        if (generationRef.current !== gen || activeWorkflowIdRef.current !== wfId) return null;
        pendingRetryCountRef.current = 0;
        if (pendingRetryTimerRef.current !== null) {
          window.clearTimeout(pendingRetryTimerRef.current);
          pendingRetryTimerRef.current = null;
        }
        if (
          pendingSseRefreshRef.current?.wfId === wfId &&
          pendingSseRefreshRef.current?.gen === gen
        ) {
          if (pendingSseRefreshRef.current.rev <= requestStartRev) {
            pendingSseRefreshRef.current = null;
          } else {
            needsFollowUp = true;
          }
        }
        detailRef.current = nextDetail;
        if (nextDetail.workflow.executionId) {
          activeExecutionIdRef.current = nextDetail.workflow.executionId;
        }
        setDetail(nextDetail);
        return nextDetail;
      } catch {
        if (
          generationRef.current === gen &&
          activeWorkflowIdRef.current === wfId &&
          pendingSseRefreshRef.current?.wfId === wfId &&
          pendingSseRefreshRef.current?.gen === gen &&
          !imperativeInFlightRef.current &&
          pendingRetryCountRef.current < 3
        ) {
          pendingRetryCountRef.current += 1;
          const retryDelayMs = 400 * pendingRetryCountRef.current;
          if (pendingRetryTimerRef.current !== null) {
            window.clearTimeout(pendingRetryTimerRef.current);
          }
          pendingRetryTimerRef.current = window.setTimeout(() => {
            pendingRetryTimerRef.current = null;
            if (
              generationRef.current === gen &&
              activeWorkflowIdRef.current === wfId &&
              pendingSseRefreshRef.current?.wfId === wfId &&
              pendingSseRefreshRef.current?.gen === gen &&
              !imperativeInFlightRef.current
            ) {
              void refreshDetailRef.current?.(wfId, gen);
            }
          }, retryDelayMs);
        }
        return null;
      } finally {
        if (detailInFlightRef.current?.key === key) {
          detailInFlightRef.current = null;
        }
        if (
          needsFollowUp &&
          !imperativeInFlightRef.current &&
          generationRef.current === gen &&
          activeWorkflowIdRef.current === wfId
        ) {
          void refreshDetailRef.current?.(wfId, gen);
        }
      }
    })();
    detailInFlightRef.current = { key, startRev: requestStartRev, promise };
    return promise;
  }, []);

  React.useEffect(() => {
    refreshDetailRef.current = refreshDetail;
  }, [refreshDetail]);

  const flushPendingSseRefresh = React.useCallback(
    (wfId: string | null, gen: number) => {
      if (!wfId) return;
      if (
        generationRef.current === gen &&
        activeWorkflowIdRef.current === wfId &&
        pendingSseRefreshRef.current?.wfId === wfId &&
        pendingSseRefreshRef.current?.gen === gen
      ) {
        void refreshDetail(wfId, gen);
      }
    },
    [refreshDetail],
  );

  const triggerVerifyOnce = React.useCallback(
    async (wfId: string, gen: number, executionIdOverride?: string | null) => {
      if (generationRef.current !== gen || activeWorkflowIdRef.current !== wfId) return;
      const targetExecId =
        executionIdOverride ??
        activeExecutionIdRef.current ??
        detailRef.current?.workflow.executionId ??
        null;

      if (detailRef.current && detailRef.current.workflow.id === wfId) {
        const backendStatus = detailRef.current.workflow.status;
        if (backendStatus === "COMPLETED") return;
        if (
          TERMINAL_WORKFLOW_STATUSES.has(backendStatus) ||
          (backendStatus !== "VALIDATING" &&
            backendStatus !== "EXECUTING" &&
            !VERIFIABLE_BACKEND_STATUSES.has(backendStatus))
        ) {
          return;
        }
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
          // IF-102A: Only mark execution verified when semantic verification actually PASSED.
          if (verified.status === "PASSED") {
            verifiedExecutionsRef.current.add(key);
          }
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

  const submit = React.useCallback(
    async (
      overrideObjective?: string,
      options?: { confirmReplace?: boolean },
    ): Promise<string | null> => {
      const targetObjective = (overrideObjective ?? objective).trim();
      if (targetObjective.length < 3) {
        setError("Enter a more descriptive business objective.");
        return null;
      }
      if (submitInFlightRef.current || imperativeInFlightRef.current) {
        return null;
      }
      if (hasPendingHumanDecisionRef.current && !options?.confirmReplace) {
        setError(
          "An active workflow is awaiting your approval, clarification, or recovery decision. Resolve it or confirm replacement.",
        );
        return null;
      }
      submitInFlightRef.current = true;
      if (overrideObjective !== undefined) {
        setObjective(overrideObjective);
      }
      clearWorkflowState();
      const gen = generationRef.current;
      let createdWfId: string | null = null;
      imperativeInFlightRef.current = true;
      setBusy(true);
      try {
        const result = await submitIntent(targetObjective);
        if (generationRef.current !== gen) return null;
        createdWfId = result.workflowId;
        activeWorkflowIdRef.current = result.workflowId;
        setWorkflowId(result.workflowId);
        setLiveStatus("connecting");
        setInterpretation(result);

        if (result.workflowStatus === "AWAITING_CLARIFICATION") {
          const list = await fetchClarificationsTyped(result.workflowId);
          if (generationRef.current !== gen || activeWorkflowIdRef.current !== result.workflowId) {
            return createdWfId;
          }
          const open = list.find((c) => c.status === "OPEN" || c.status === "PARTIALLY_ANSWERED");
          setClarification(open ?? list[0] ?? null);
          await refreshDetail(result.workflowId, gen);
        } else if (result.planningReady) {
          const planned = await planWorkflow(result.workflowId);
          if (generationRef.current !== gen || activeWorkflowIdRef.current !== result.workflowId) {
            return createdWfId;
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
        return createdWfId;
      } catch (err) {
        if (generationRef.current !== gen) return null;
        const message = err instanceof Error ? err.message : "Unable to submit the objective.";
        const correlationId = err instanceof ApiClientError ? err.correlationId : undefined;
        const failedWorkflowId =
          createdWfId ??
          (err instanceof ApiClientError && typeof err.details?.workflowId === "string"
            ? err.details.workflowId
            : null);
        setError(message);
        setErrorInfo({
          message,
          ...(correlationId ? { correlationId } : {}),
          ...(failedWorkflowId ? { workflowId: failedWorkflowId } : {}),
        });
        if (createdWfId && activeWorkflowIdRef.current === createdWfId) {
          await refreshDetail(createdWfId, gen);
        }
        return createdWfId;
      } finally {
        submitInFlightRef.current = false;
        if (generationRef.current === gen) {
          imperativeInFlightRef.current = false;
          setBusy(false);
          flushPendingSseRefresh(createdWfId, gen);
        }
      }
    },
    [clearWorkflowState, flushPendingSseRefresh, objective, refreshDetail, runExecutionAndFollowup],
  );

  const execute = React.useCallback(async () => {
    const targetWfId = activeWorkflowIdRef.current ?? workflowId;
    if (!targetWfId) return;
    const gen = generationRef.current;
    imperativeInFlightRef.current = true;
    setBusy(true);
    setError("");
    try {
      await runExecutionAndFollowup(targetWfId, gen);
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to execute the workflow.");
      await refreshDetail(targetWfId, gen);
    } finally {
      if (generationRef.current === gen) {
        imperativeInFlightRef.current = false;
        setBusy(false);
        flushPendingSseRefresh(targetWfId, gen);
      }
    }
  }, [flushPendingSseRefresh, refreshDetail, runExecutionAndFollowup, workflowId]);

  const handleApprove = React.useCallback(async () => {
    const targetWfId = activeWorkflowIdRef.current ?? workflowId;
    if (!targetWfId || !approval) return;
    const gen = generationRef.current;
    imperativeInFlightRef.current = true;
    setBusy(true);
    setError("");
    try {
      const decision = await approveWorkflow(targetWfId, approval);
      if (generationRef.current !== gen || activeWorkflowIdRef.current !== targetWfId) return;
      setApproval(decision.approval);
      await refreshDetail(targetWfId, gen);
      if (decision.continuedExecution?.executionId) {
        activeExecutionIdRef.current = decision.continuedExecution.executionId;
      }
      if (decision.continuedExecution?.readyForVerification) {
        await triggerVerifyOnce(targetWfId, gen, decision.continuedExecution.executionId);
      }
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to approve the operation.");
    } finally {
      if (generationRef.current === gen) {
        imperativeInFlightRef.current = false;
        setBusy(false);
        flushPendingSseRefresh(targetWfId, gen);
      }
    }
  }, [approval, flushPendingSseRefresh, refreshDetail, triggerVerifyOnce, workflowId]);

  const handleReject = React.useCallback(
    async (reason: string) => {
      const targetWfId = activeWorkflowIdRef.current ?? workflowId;
      if (!targetWfId || !approval) return;
      const gen = generationRef.current;
      imperativeInFlightRef.current = true;
      setBusy(true);
      setError("");
      try {
        const decision = await rejectWorkflow(targetWfId, { ...approval, decisionComment: reason });
        if (generationRef.current !== gen || activeWorkflowIdRef.current !== targetWfId) return;
        setApproval(decision.approval);
        await refreshDetail(targetWfId, gen);
      } catch (err) {
        if (generationRef.current !== gen) return;
        setError(err instanceof Error ? err.message : "Unable to reject the operation.");
      } finally {
        if (generationRef.current === gen) {
          imperativeInFlightRef.current = false;
          setBusy(false);
          flushPendingSseRefresh(targetWfId, gen);
        }
      }
    },
    [approval, flushPendingSseRefresh, refreshDetail, workflowId],
  );

  const handleClarifySubmit = React.useCallback(
    async (answers: ClarificationAnswerInput[]) => {
      const targetWfId = activeWorkflowIdRef.current ?? workflowId;
      if (!targetWfId || !clarification) return;
      const gen = generationRef.current;
      imperativeInFlightRef.current = true;
      setBusy(true);
      setError("");
      try {
        const res = await submitClarification(targetWfId, {
          clarificationId: clarification.id,
          expectedRevision: clarification.revision,
          answers,
          replanOnResolve: true,
        });
        if (generationRef.current !== gen || activeWorkflowIdRef.current !== targetWfId) return;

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
              workflowId: targetWfId,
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
            const planned = await planWorkflow(targetWfId);
            if (generationRef.current !== gen || activeWorkflowIdRef.current !== targetWfId) return;
            setPlan(planned);
            readyToExecute = planned.planningOutcome === "PLANNED";
          }
          if (readyToExecute) {
            await runExecutionAndFollowup(targetWfId, gen);
          } else {
            await refreshDetail(targetWfId, gen);
          }
        } else {
          await refreshDetail(targetWfId, gen);
        }
      } catch (err) {
        if (generationRef.current !== gen) return;
        setError(err instanceof Error ? err.message : "Unable to submit clarification.");
        const list = await fetchClarificationsTyped(targetWfId).catch(() => []);
        if (
          generationRef.current === gen &&
          activeWorkflowIdRef.current === targetWfId &&
          list.length > 0
        ) {
          setClarification(
            list.find((c) => c.status === "OPEN" || c.status === "PARTIALLY_ANSWERED") ?? null,
          );
        }
      } finally {
        if (generationRef.current === gen) {
          imperativeInFlightRef.current = false;
          setBusy(false);
          flushPendingSseRefresh(targetWfId, gen);
        }
      }
    },
    [clarification, flushPendingSseRefresh, refreshDetail, runExecutionAndFollowup, workflowId],
  );

  const handleRecover = React.useCallback(async () => {
    const targetWfId = activeWorkflowIdRef.current ?? workflowId;
    if (!targetWfId) return;
    const gen = generationRef.current;
    imperativeInFlightRef.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await recoverWorkflow(targetWfId);
      if (generationRef.current !== gen || activeWorkflowIdRef.current !== targetWfId) return;
      setRecovery(res);
      await refreshDetail(targetWfId, gen);
      if (res.workflowStatus === "VERIFYING") {
        await triggerVerifyOnce(targetWfId, gen);
      }
    } catch (err) {
      if (generationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "Unable to recover workflow.");
    } finally {
      if (generationRef.current === gen) {
        imperativeInFlightRef.current = false;
        setBusy(false);
        flushPendingSseRefresh(targetWfId, gen);
      }
    }
  }, [flushPendingSseRefresh, refreshDetail, triggerVerifyOnce, workflowId]);

  // SSE + Bounded Fallback Polling (IF-081, IF-103A)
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
          if (next && TERMINAL_WORKFLOW_STATUSES.has(next.workflow.status)) {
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

    const handleSseRefresh = () => {
      if (disposed || generationRef.current !== gen) return;
      sseRevisionRef.current += 1;
      const rev = sseRevisionRef.current;
      if (imperativeInFlightRef.current) {
        pendingSseRefreshRef.current = { wfId: workflowId, gen, rev };
        return;
      }
      pendingSseRefreshRef.current = { wfId: workflowId, gen, rev };
      void refreshDetail(workflowId, gen);
    };

    eventSource.addEventListener("workflow.snapshot", handleSseRefresh);
    eventSource.addEventListener("workflow.state_changed", handleSseRefresh);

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
      sseRevisionRef.current += 1;
      const rev = sseRevisionRef.current;
      if (imperativeInFlightRef.current) {
        pendingSseRefreshRef.current = { wfId: workflowId, gen, rev };
        return;
      }
      if (!(
        detailRef.current?.workflow.id === workflowId &&
        TERMINAL_WORKFLOW_STATUSES.has(detailRef.current.workflow.status)
      )) {
        pendingSseRefreshRef.current = { wfId: workflowId, gen, rev };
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

  const openGlobalComposer = React.useCallback(() => setGlobalComposerOpen(true), []);
  const closeGlobalComposer = React.useCallback(() => setGlobalComposerOpen(false), []);

  return {
    objective,
    setObjective,
    workflowId,
    interpretation,
    plan,
    detail,
    approval,
    clarification,
    verification,
    verificationFailed,
    recovery,
    selectedStepId,
    setSelectedStepId,
    liveStatus,
    error,
    errorInfo,
    clearError,
    busy,
    hasPendingHumanDecision,
    generationRef,
    activeExecutionIdRef,
    clearWorkflowState,
    refreshDetail,
    triggerVerifyOnce,
    submit,
    execute,
    handleApprove,
    handleReject,
    handleClarifySubmit,
    handleRecover,
    globalComposerOpen,
    openGlobalComposer,
    closeGlobalComposer,
  };
}

export const WorkflowCoordinatorContext = React.createContext<WorkflowCoordinatorState | null>(
  null,
);

export function useOptionalWorkflowCoordinator(): WorkflowCoordinatorState | null {
  return React.useContext(WorkflowCoordinatorContext);
}
