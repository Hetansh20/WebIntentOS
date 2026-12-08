import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import type { PermissionCode } from "@intentflow/shared";
import { AlertCircle, Send } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { useAuth } from "../../auth/useAuth";
import { COMMAND_SUGGESTIONS } from "../data/demo-scenarios";
import { useOptionalWorkflowCoordinator } from "../useWorkflowCoordinator";

export function DashboardObjectiveComposer() {
  const coordinator = useOptionalWorkflowCoordinator();
  const navigate = useNavigate();
  const { user, hasAllPermissions } = useAuth();
  const [draft, setDraft] = React.useState("");
  const [localError, setLocalError] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [confirmReplaceActive, setConfirmReplaceActive] = React.useState(false);

  const checkPermissions = React.useCallback(
    (perms: readonly PermissionCode[]) =>
      typeof hasAllPermissions === "function"
        ? hasAllPermissions(perms)
        : perms.every((p) => user?.permissions?.includes(p) ?? false),
    [hasAllPermissions, user],
  );

  if (!coordinator || !checkPermissions(["workflows:create"])) {
    return null;
  }

  const suggestions = COMMAND_SUGGESTIONS.filter((s) => checkPermissions(s.requiredPermissions));

  const handleSubmit = async (forceReplace = false) => {
    const trimmed = draft.trim();
    if (trimmed.length < 3) {
      setLocalError("Enter a more descriptive business objective.");
      return;
    }
    if (submitting || coordinator.busy) return;
    if (coordinator.hasPendingHumanDecision && !forceReplace && !confirmReplaceActive) {
      setConfirmReplaceActive(true);
      return;
    }
    setLocalError("");
    coordinator.clearError();
    setSubmitting(true);
    try {
      const createdId = await coordinator.submit(trimmed, {
        confirmReplace: forceReplace || confirmReplaceActive,
      });
      if (createdId) {
        setDraft("");
        setConfirmReplaceActive(false);
        navigate("/app/intent");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card data-testid="dashboard-intent-composer">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Run a business objective</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-2">
          <label
            htmlFor="dashboard-intent-objective"
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Describe a business objective to run
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <textarea
              id="dashboard-intent-objective"
              aria-label="Dashboard business objective"
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                if (localError) setLocalError("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (!event.shiftKey || event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void handleSubmit();
                }
              }}
              rows={2}
              maxLength={2000}
              placeholder="Example: Find failed payments above ₹5,000 from the last seven days and generate a CSV report."
              className="min-h-[60px] flex-1 resize-y rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
            />
            <Button
              type="button"
              disabled={submitting || coordinator.busy || draft.trim().length < 3}
              onClick={() => void handleSubmit()}
              className="shrink-0 sm:mt-0.5"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {submitting ? "Running..." : "Run objective"}
            </Button>
          </div>
          {confirmReplaceActive ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--warning)]/40 bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]"
            >
              <span>
                An active workflow awaits your approval, clarification, or recovery decision.
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setConfirmReplaceActive(false);
                    navigate("/app/intent");
                  }}
                >
                  Open active workflow
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleSubmit(true)}
                >
                  Replace and run
                </Button>
              </div>
            </div>
          ) : null}
          {localError || coordinator.errorInfo ? (
            <div
              role="alert"
              data-testid="dashboard-composer-error"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--danger)]/40 bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--danger)]"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{localError || coordinator.errorInfo?.message}</span>
                </div>
                {coordinator.errorInfo?.correlationId ? (
                  <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                    Correlation ID: {coordinator.errorInfo.correlationId}
                  </div>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                {coordinator.errorInfo?.workflowId ? (
                  <Link
                    to={`/app/workflows/${coordinator.errorInfo.workflowId}`}
                    className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    View failed workflow
                  </Link>
                ) : null}
                {draft.trim().length >= 3 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={submitting || coordinator.busy}
                    onClick={() => void handleSubmit()}
                  >
                    Retry
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {suggestions.length > 0 ? (
          <details className="pt-0.5">
            <summary className="cursor-pointer select-none text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              Examples ({suggestions.length})
            </summary>
            <div
              className="mt-2 flex flex-wrap items-center gap-1.5"
              aria-label="Example objectives"
            >
              {suggestions.map((sug) => (
                <button
                  key={sug.id}
                  type="button"
                  onClick={() => {
                    setDraft(sug.objective);
                    setLocalError("");
                  }}
                  className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {sug.label}
                </button>
              ))}
            </div>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}
