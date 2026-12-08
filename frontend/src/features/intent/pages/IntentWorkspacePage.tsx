import * as React from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { PermissionCode } from "@intentflow/shared";
import { AlertCircle, CheckCircle2, Play, RotateCcw, Send } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { PageHeader } from "../../../components/business/PageHeader";
import { StatusBadge } from "../../../components/business/StatusBadge";
import { useAuth } from "../../auth/useAuth";
import { ApprovalPanel } from "../components/ApprovalPanel";
import { ClarificationPanel } from "../components/ClarificationPanel";
import { ResultRenderer, type StepResultEntry } from "../components/ResultRenderer";
import { type GraphStepInfo } from "../components/WorkflowGraphPanel";
import { ExplainableOptimizationPanel } from "../components/ExplainableOptimizationPanel";
import { SavedObjectivesPanel } from "../components/SavedObjectivesPanel";
import { COMMAND_SUGGESTIONS, DEMO_SCENARIOS } from "../data/demo-scenarios";
import {
  useOptionalWorkflowCoordinator,
  useWorkflowCoordinatorState,
  type WorkflowCoordinatorState,
} from "../useWorkflowCoordinator";

const LazyWorkflowGraphPanel = React.lazy(() =>
  import("../components/WorkflowGraphPanel").then((m) => ({ default: m.WorkflowGraphPanel })),
);

const WORKFLOW_STAGE_LABELS = [
  "Understanding",
  "Preparing",
  "Executing",
  "Verifying",
  "Done",
] as const;

function resolveWorkflowStageIndex(status: string): {
  index: number;
  tone: "normal" | "paused" | "failed" | "done";
} {
  switch (status) {
    case "COMPLETED":
      return { index: 4, tone: "done" };
    case "VERIFYING":
      return { index: 3, tone: "normal" };
    case "VERIFICATION_FAILED":
      return { index: 3, tone: "failed" };
    case "EXECUTING":
    case "EXECUTED":
    case "APPROVED":
      return { index: 2, tone: "normal" };
    case "PLANNED":
      return { index: 1, tone: "normal" };
    case "AWAITING_APPROVAL":
      return { index: 1, tone: "paused" };
    case "NEEDS_CLARIFICATION":
      return { index: 0, tone: "paused" };
    case "FAILED":
    case "BLOCKED":
    case "REJECTED":
    case "CANCELLED":
      return { index: 2, tone: "failed" };
    default:
      return { index: 0, tone: "normal" };
  }
}

export function IntentWorkspacePage() {
  const { user } = useAuth();
  const shared = useOptionalWorkflowCoordinator();
  if (shared) {
    return <IntentWorkspaceView key={user?.id ?? "anon"} coordinator={shared} />;
  }
  return <IntentWorkspaceStandalone key={user?.id ?? "anon"} />;
}

function IntentWorkspaceStandalone() {
  const [searchParams] = useSearchParams();
  const coordinator = useWorkflowCoordinatorState(searchParams.get("objective") ?? "");
  return <IntentWorkspaceView coordinator={coordinator} />;
}

function IntentWorkspaceView({ coordinator }: { coordinator: WorkflowCoordinatorState }) {
  const { user, hasAllPermissions } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const {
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
    busy,
    generationRef,
    activeExecutionIdRef,
    refreshDetail,
    triggerVerifyOnce,
    submit,
    execute,
    handleApprove,
    handleReject,
    handleClarifySubmit,
    handleRecover,
  } = coordinator;

  const queryObjective = searchParams.get("objective");
  React.useEffect(() => {
    if (queryObjective && !workflowId && objective === "") {
      setObjective(queryObjective);
    }
  }, [queryObjective, workflowId, objective, setObjective]);

  const checkPermissions = React.useCallback(
    (perms: readonly PermissionCode[]) =>
      typeof hasAllPermissions === "function"
        ? hasAllPermissions(perms)
        : perms.every((p) => user?.permissions?.includes(p) ?? false),
    [hasAllPermissions, user],
  );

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

  const hasResultOutput = React.useMemo(
    () => resultEntries.some((entry) => entry.output !== null),
    [resultEntries],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Intent Workspace"
        description="Submit an objective to plan, approve, execute, and verify authorized actions."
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
              {objective.length > 1500
                ? `${objective.length}/2000 · Enter to submit, Shift+Enter for new line`
                : "Enter to submit, Shift+Enter for new line"}
            </span>
            <Button disabled={busy || objective.trim().length < 3} onClick={() => void submit()}>
              <Send className="h-4 w-4" aria-hidden="true" />
              Submit intent
            </Button>
          </div>
          <details className="mt-2.5">
            <summary className="cursor-pointer select-none text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              Quick examples
            </summary>
            <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Context-sensitive suggestions">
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
          </details>
          {error ? (
            <div
              role="alert"
              className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--danger)]/40 bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--danger)]"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
                {errorInfo?.correlationId ? (
                  <div className="font-mono text-xs text-[var(--text-secondary)]">
                    Correlation ID: {errorInfo.correlationId}
                  </div>
                ) : null}
              </div>
              {errorInfo?.workflowId ? (
                <Link
                  to={`/app/workflows/${errorInfo.workflowId}`}
                  className="rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                >
                  View failed workflow
                </Link>
              ) : null}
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
        <div className="space-y-4">
          {(() => {
            const stage = resolveWorkflowStageIndex(currentStatus);
            return (
              <nav
                aria-label="Workflow progress"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5"
              >
                <ol className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                  {WORKFLOW_STAGE_LABELS.map((label, idx) => {
                    const isDone = stage.tone === "done" || idx < stage.index;
                    const isActive = idx === stage.index && stage.tone !== "done";
                    const dotClass = isDone
                      ? "bg-[var(--success)] text-white"
                      : isActive && stage.tone === "failed"
                        ? "bg-[var(--danger)] text-white"
                        : isActive && stage.tone === "paused"
                          ? "bg-[var(--warning)] text-white"
                          : isActive
                            ? "bg-[var(--primary)] text-white"
                            : "border border-[var(--border-strong)] text-[var(--text-muted)]";
                    const textClass =
                      isDone || isActive
                        ? "font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-muted)]";
                    return (
                      <li key={label} className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold ${dotClass}`}
                        >
                          {isDone ? "✓" : idx + 1}
                        </span>
                        <span className={textClass}>{label}</span>
                      </li>
                    );
                  })}
                </ol>
                <StatusBadge status={currentStatus} />
              </nav>
            );
          })()}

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
              {hasResultOutput ? <ResultRenderer steps={resultEntries} /> : null}
            </div>

            <div className="space-y-4">
              {clarification ? (
                <ClarificationPanel
                  clarification={clarification}
                  busy={busy}
                  onSubmit={(answers) => void handleClarifySubmit(answers)}
                />
              ) : null}

              {approval ? (
                <ApprovalPanel
                  approval={approval}
                  busy={busy}
                  onApprove={() => void handleApprove()}
                  onReject={(reason) => void handleReject(reason)}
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
                      status={
                        verification?.status ?? (verificationFailed ? "FAILED" : currentStatus)
                      }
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

              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle>Interpretation</CardTitle>
                  {workflowId ? (
                    <button
                      type="button"
                      onClick={() => void refreshDetail(workflowId, generationRef.current)}
                      className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer"
                    >
                      Refresh
                    </button>
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-2 text-xs text-[var(--text-secondary)]">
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
                    <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                      Progress channel: {liveStatus}
                    </div>
                    <pre className="mt-1 max-h-48 overflow-auto rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-2 font-mono text-[11px] text-[var(--text-primary)]">
                      {JSON.stringify(interpretation?.intent ?? interpretation, null, 2)}
                    </pre>
                  </details>
                </CardContent>
              </Card>

              {detail?.optimizationExplanation ? (
                <ExplainableOptimizationPanel explanation={detail.optimizationExplanation} />
              ) : null}
            </div>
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
