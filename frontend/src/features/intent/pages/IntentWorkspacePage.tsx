import * as React from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { PermissionCode } from "@intentflow/shared";
import {
  AlertCircle,
  ArrowUpRight,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Button } from "../../../components/ui/button";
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

const IDLE_SUGGESTIONS: ReadonlyArray<{
  id: string;
  label: string;
  objective: string;
  requiredPermissions: readonly PermissionCode[];
}> = [
  {
    id: "sales-perf",
    label: "Compare sales performance",
    objective:
      "Compare November 2026 sales with October 2026 and show the five best-selling products.",
    requiredPermissions: ["workflows:create", "sales:read"],
  },
  {
    id: "failed-payments",
    label: "Investigate failed payments",
    objective:
      "Find failed payments above ₹5,000 from the last seven days and generate a CSV report.",
    requiredPermissions: ["workflows:create", "payments:read", "reports:generate"],
  },
  {
    id: "low-stock",
    label: "Review low-stock inventory",
    objective: "Find low-stock products below 10 units and prepare draft purchase orders.",
    requiredPermissions: ["workflows:create", "inventory:read", "purchase_orders:create"],
  },
  {
    id: "update-price",
    label: "Update product pricing",
    objective: "Increase the price of SKU-SKN-001 and SKU-HR-001 by 5%.",
    requiredPermissions: ["workflows:create", "products:update_price"],
  },
];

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
    return <IntentWorkspaceView coordinator={shared} user={user} />;
  }
  return <StandaloneIntentWorkspace user={user} />;
}

function StandaloneIntentWorkspace({
  user,
}: {
  user: { role: string; permissions: PermissionCode[] } | null;
}) {
  const coordinator = useWorkflowCoordinatorState();
  return <IntentWorkspaceView coordinator={coordinator} user={user} />;
}

function IntentWorkspaceView({
  coordinator,
  user,
}: {
  coordinator: WorkflowCoordinatorState;
  user: { role: string; permissions: PermissionCode[] } | null;
}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    objective,
    setObjective,
    workflowId,
    detail,
    interpretation,
    plan,
    approval,
    clarification,
    verification,
    verificationFailed,
    recovery,
    busy,
    error,
    errorInfo,
    liveStatus,
    generationRef,
    activeExecutionIdRef,
    submit,
    execute,
    handleApprove,
    handleReject,
    handleClarifySubmit,
    handleRecover,
    refreshDetail,
    triggerVerifyOnce,
    clearWorkflowState,
  } = coordinator;

  const [selectedStepId, setSelectedStepId] = React.useState<string | null>(null);
  const [showSaved, setShowSaved] = React.useState(false);
  const [showGuide, setShowGuide] = React.useState(false);

  const checkPermissions = (required: readonly PermissionCode[]): boolean => {
    if (!user) return false;
    return required.every((perm) => user.permissions.includes(perm));
  };

  React.useEffect(() => {
    const queryWorkflowId = searchParams.get("workflowId");
    if (queryWorkflowId && queryWorkflowId !== workflowId) {
      void refreshDetail(queryWorkflowId, generationRef.current);
      return;
    }
    const prefill = searchParams.get("objective");
    if (prefill) {
      setObjective(prefill);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, setObjective, workflowId, refreshDetail, generationRef]);

  const currentStatus = detail?.workflow.status ?? (workflowId ? "INTERPRETED" : "IDLE");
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

  const visibleIdleSuggestions = IDLE_SUGGESTIONS.filter((s) =>
    checkPermissions(s.requiredPermissions),
  );
  const fallbackSuggestions =
    visibleIdleSuggestions.length > 0
      ? visibleIdleSuggestions
      : COMMAND_SUGGESTIONS.filter((s) => checkPermissions(s.requiredPermissions)).slice(0, 4);

  if (!workflowId) {
    return (
      <div className="flex min-h-[calc(100vh-9rem)] flex-col items-center justify-center py-6">
        <div className="w-full max-w-[780px] space-y-6">
          <div className="space-y-2.5 text-center">
            <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--primary)]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </div>
            <h1 className="text-[32px] leading-[1.18] font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              What can we accomplish today?
            </h1>
            <p className="mx-auto max-w-xl text-[14px] leading-[1.55] text-[var(--text-secondary)]">
              Describe a business objective to analyze operations, prepare drafts, or update records
              with verified execution.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-sm transition-colors focus-within:border-[var(--primary)]">
            <textarea
              id="intent-objective"
              aria-label="Natural-language objective"
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (!e.shiftKey || e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  if (!busy && objective.trim().length >= 3) {
                    void submit();
                  }
                }
              }}
              rows={3}
              maxLength={2000}
              placeholder="Ask IntentFlow to compare sales, investigate failed payments, or prepare replenishment orders..."
              className="w-full resize-none bg-transparent px-4 pt-4 pb-2 text-[15px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/70 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5">
                {checkPermissions(["workflows:create"]) ? (
                  <button
                    type="button"
                    onClick={() => setShowSaved((prev) => !prev)}
                    aria-expanded={showSaved}
                    className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                    Saved
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setShowGuide((prev) => !prev)}
                  aria-expanded={showGuide}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Capabilities
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>

              <div className="flex items-center gap-3">
                <span className="hidden text-xs text-[var(--text-muted)] tabular-nums sm:inline">
                  {objective.length > 1500
                    ? `${objective.length}/2000 · Enter to submit`
                    : "Enter to submit"}
                </span>
                <Button
                  size="sm"
                  disabled={busy || objective.trim().length < 3}
                  onClick={() => void submit()}
                  className="h-8 gap-1.5 px-3.5 text-xs"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  Submit intent
                </Button>
              </div>
            </div>
          </div>

          {error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger)]"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 font-medium">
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
                  className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                >
                  View failed workflow
                </Link>
              ) : null}
            </div>
          ) : null}

          {fallbackSuggestions.length > 0 ? (
            <div
              className="flex flex-wrap items-center justify-center gap-2"
              aria-label="Context-sensitive suggestions"
            >
              {fallbackSuggestions.map((sug) => (
                <button
                  key={sug.id}
                  type="button"
                  onClick={() => setObjective(sug.objective)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {sug.label}
                  <ArrowUpRight className="h-3 w-3 text-[var(--text-muted)]" aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : null}

          {showSaved && checkPermissions(["workflows:create"]) ? (
            <div className="pt-2">
              <SavedObjectivesPanel
                currentObjective={objective}
                onRunObjective={(obj) => void submit(obj)}
              />
            </div>
          ) : null}

          {showGuide ? (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Authorized Workflow Capabilities
                </h2>
                <span className="text-xs text-[var(--text-muted)]">
                  Click any example to load it into the composer
                </span>
              </div>
              <div className="divide-y divide-[var(--border)]">
                {DEMO_SCENARIOS.filter((s) => checkPermissions(s.requiredPermissions)).map(
                  (scenario) => (
                    <button
                      key={scenario.id}
                      type="button"
                      onClick={() => {
                        setObjective(scenario.objective);
                        setShowGuide(false);
                      }}
                      className="flex w-full items-center justify-between gap-4 py-2.5 text-left transition-colors hover:bg-[var(--surface-subtle)]/60 px-2 rounded cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[var(--text-primary)]">
                          {scenario.title}
                        </div>
                        <div className="truncate text-xs text-[var(--text-secondary)]">
                          {scenario.expectedOutcome}
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px] font-medium text-[var(--text-muted)]">
                        {scenario.requiresApproval
                          ? "Approval required"
                          : scenario.requiresClarification
                            ? "Guided input"
                            : "Read-only"}
                      </span>
                    </button>
                  ),
                )}
              </div>
            </div>
          ) : null}

          {user ? (
            <div className="sr-only" aria-live="polite">
              Signed in as {user.role}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const stage = resolveWorkflowStageIndex(currentStatus);

  return (
    <div className="mx-auto max-w-[1040px] space-y-6">
      <div className="border-b border-[var(--border)] pb-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="text-xs font-medium text-[var(--text-muted)]">Active objective</div>
            <h1 className="text-[22px] leading-[1.3] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              {detail?.workflow.rawObjective ?? objective}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge status={currentStatus} />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                clearWorkflowState();
                setObjective("");
                setSearchParams({}, { replace: true });
              }}
            >
              New objective
            </Button>
          </div>
        </div>

        <nav aria-label="Workflow progress" className="flex flex-wrap items-center gap-x-5 gap-y-2">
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
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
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
        </nav>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger)]"
        >
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 font-medium">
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
              className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              View failed workflow
            </Link>
          ) : null}
        </div>
      ) : null}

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
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
          <div className="space-y-0.5">
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Execution plan ready
            </div>
            <div className="text-xs text-[var(--text-secondary)]">
              {planSteps.length} authorized step(s) · Planned cost{" "}
              <span className="font-mono tabular-nums">{plan.plan?.totalCost ?? "—"}</span>
            </div>
          </div>
          <Button disabled={busy} onClick={() => void execute()}>
            <Play className="h-4 w-4" aria-hidden="true" />
            Execute workflow
          </Button>
        </div>
      ) : null}

      {currentStatus === "FAILED" || currentStatus === "BLOCKED" || recovery ? (
        <div
          data-testid="recovery-panel"
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <RotateCcw className="h-4 w-4 text-[var(--warning)]" aria-hidden="true" />
              Recovery
            </div>
            <StatusBadge status={currentStatus} />
          </div>
          {recovery ? (
            <div className="flex flex-wrap gap-6 text-xs text-[var(--text-secondary)]">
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
            <p className="text-xs text-[var(--text-secondary)]">
              Workflow paused or failed. Inspect recovery eligibility before retrying.
            </p>
          )}
          <div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void handleRecover()}
            >
              Run safe recovery check
            </Button>
          </div>
        </div>
      ) : null}

      {hasResultOutput ? <ResultRenderer steps={resultEntries} /> : null}

      {verification ||
      verificationFailed ||
      currentStatus === "VERIFYING" ||
      currentStatus === "VERIFICATION_FAILED" ? (
        <section
          data-testid="verification-panel"
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Independent verification
            </h2>
            <StatusBadge
              status={verification?.status ?? (verificationFailed ? "FAILED" : currentStatus)}
            />
          </div>
          {verification ? (
            <>
              <div className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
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
              <details className="text-xs text-[var(--text-secondary)]">
                <summary className="cursor-pointer select-none hover:text-[var(--text-primary)]">
                  Verification details
                </summary>
                <pre className="mt-2 max-h-48 overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono text-[11px] text-[var(--text-primary)]">
                  {JSON.stringify(verification, null, 2)}
                </pre>
              </details>
            </>
          ) : (
            <p className="text-xs text-[var(--text-secondary)]">
              {verificationFailed
                ? "Verification did not complete. Retry verification if the workflow is in a verifiable state."
                : "Verification pending."}
            </p>
          )}
          {workflowId &&
          currentStatus !== "COMPLETED" &&
          verification?.status !== "PASSED" &&
          (currentStatus === "VERIFYING" ||
            currentStatus === "EXECUTED" ||
            currentStatus === "VERIFICATION_FAILED") ? (
            <div>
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
              >
                Retry verification
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}

      <React.Suspense
        fallback={
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] py-8 text-center text-xs text-[var(--text-secondary)]">
            Loading workflow graph…
          </div>
        }
      >
        <LazyWorkflowGraphPanel
          steps={graphSteps}
          selectedStepId={selectedStepId}
          onSelectStep={setSelectedStepId}
        />
      </React.Suspense>

      <details className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 text-xs text-[var(--text-secondary)]">
        <summary className="flex cursor-pointer items-center justify-between font-medium text-[var(--text-primary)] select-none">
          <span>Technical & interpretation details</span>
          <span className="text-[11px] font-normal text-[var(--text-muted)]">
            Channel: {liveStatus}
          </span>
        </summary>
        <div className="mt-4 space-y-4 border-t border-[var(--border)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {interpretation?.intent ? (
              <div className="flex flex-wrap gap-6">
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
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => void refreshDetail(workflowId, generationRef.current)}
              className="font-medium text-[var(--primary)] hover:underline cursor-pointer"
            >
              Refresh
            </button>
          </div>
          <pre className="max-h-48 overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono text-[11px] text-[var(--text-primary)]">
            {JSON.stringify(interpretation?.intent ?? interpretation, null, 2)}
          </pre>
          {detail?.optimizationExplanation ? (
            <ExplainableOptimizationPanel explanation={detail.optimizationExplanation} />
          ) : null}
        </div>
      </details>

      <div className="flex items-center justify-between border-t border-[var(--border)] pt-3">
        <Button variant="ghost" size="sm" onClick={() => navigate(`/app/workflows/${workflowId}`)}>
          Open workflow history detail
        </Button>
      </div>

      {user ? (
        <div className="sr-only" aria-live="polite">
          Signed in as {user.role}
        </div>
      ) : null}
    </div>
  );
}
