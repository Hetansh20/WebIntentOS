import * as React from "react";
import { useNavigate } from "react-router-dom";
import { AlertCircle, ArrowRight, Bookmark, Send } from "lucide-react";
import {
  createApiSuccessSchema,
  savedObjectivesListDataSchema,
  type PermissionCode,
} from "@intentflow/shared";
import { useQuery } from "@tanstack/react-query";
import { Alert, AlertDescription, AlertTitle } from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { Dialog } from "../../../components/ui/dialog";
import { API_BASE_URL, requestAndValidate } from "../../../services/api-client";
import { useAuth } from "../../auth/useAuth";
import { COMMAND_SUGGESTIONS } from "../data/demo-scenarios";
import { useOptionalWorkflowCoordinator } from "../useWorkflowCoordinator";

const savedObjectivesResponseSchema = createApiSuccessSchema(savedObjectivesListDataSchema);

export function GlobalIntentComposerModal() {
  const coordinator = useOptionalWorkflowCoordinator();
  const navigate = useNavigate();
  const { user, hasAllPermissions } = useAuth();
  const [draft, setDraft] = React.useState("");
  const [localError, setLocalError] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [confirmReplaceActive, setConfirmReplaceActive] = React.useState(false);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  const open = coordinator?.globalComposerOpen ?? false;

  const checkPermissions = React.useCallback(
    (perms: readonly PermissionCode[]) =>
      typeof hasAllPermissions === "function"
        ? hasAllPermissions(perms)
        : perms.every((p) => user?.permissions?.includes(p) ?? false),
    [hasAllPermissions, user],
  );

  const canCreateWorkflow = checkPermissions(["workflows:create"]);
  const savedQuery = useQuery({
    queryKey: ["saved-objectives", "global", user?.id ?? "anon"],
    queryFn: async () => {
      const res = await requestAndValidate(
        `${API_BASE_URL}/saved-objectives?limit=5`,
        savedObjectivesResponseSchema,
      );
      return res.data.data.items;
    },
    enabled: open && Boolean(user) && canCreateWorkflow,
    staleTime: 30_000,
  });

  React.useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => textareaRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [open]);

  if (!coordinator || !canCreateWorkflow) {
    return null;
  }

  const hasActiveAttentionWorkflow = Boolean(
    coordinator.workflowId && (coordinator.busy || coordinator.hasPendingHumanDecision),
  );

  const handleClose = () => {
    if (submitting) return;
    setLocalError("");
    setConfirmReplaceActive(false);
    coordinator.closeGlobalComposer();
  };

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (trimmed.length < 3) {
      setLocalError("Enter a more descriptive business objective.");
      return;
    }
    if (hasActiveAttentionWorkflow && !confirmReplaceActive) {
      setConfirmReplaceActive(true);
      return;
    }
    if (submitting || coordinator.busy) return;
    setLocalError("");
    coordinator.clearError();
    setSubmitting(true);
    try {
      const createdId = await coordinator.submit(trimmed, {
        confirmReplace: confirmReplaceActive,
      });
      if (createdId) {
        setDraft("");
        setConfirmReplaceActive(false);
        coordinator.closeGlobalComposer();
        navigate("/app/intent");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const suggestions = COMMAND_SUGGESTIONS.filter((s) => checkPermissions(s.requiredPermissions));
  const savedItems = savedQuery.data ?? [];

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Run a business objective"
      description="Describe an operational goal in plain language. IntentFlow plans authorized steps and requires approval before mutations."
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4 p-5" data-testid="global-intent-composer">
        {hasActiveAttentionWorkflow ? (
          <Alert variant="warning">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="flex-1 space-y-2">
              <AlertTitle>Active workflow requires attention</AlertTitle>
              <AlertDescription>
                {coordinator.approval?.status === "PENDING"
                  ? "An active workflow is awaiting your human approval decision."
                  : coordinator.clarification
                    ? "An active workflow is awaiting clarification."
                    : "A workflow is currently running."}
              </AlertDescription>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    coordinator.closeGlobalComposer();
                    navigate("/app/intent");
                  }}
                >
                  Return to active workflow
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                {confirmReplaceActive ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={submitting}
                    onClick={() => void handleSubmit()}
                  >
                    Start new objective anyway
                  </Button>
                ) : null}
              </div>
            </div>
          </Alert>
        ) : null}

        <div className="space-y-2">
          <label
            htmlFor="global-intent-objective"
            className="block text-sm font-medium text-[var(--text-primary)]"
          >
            Business objective
          </label>
          <textarea
            ref={textareaRef}
            id="global-intent-objective"
            aria-label="Global business objective"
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
            rows={3}
            maxLength={2000}
            placeholder="Example: Compare November 2026 sales with October 2026 and show the top five products."
            className="w-full resize-y rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span className="tabular-nums">
              {draft.length > 1500
                ? `${draft.length}/2000 · Enter to submit, Shift+Enter for new line`
                : "Enter to submit, Shift+Enter for new line"}
            </span>
          </div>
          {localError || coordinator.errorInfo ? (
            <div
              role="alert"
              data-testid="global-composer-error"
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
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const wfId = coordinator.errorInfo?.workflowId;
                      coordinator.closeGlobalComposer();
                      if (wfId) navigate(`/app/workflows/${wfId}`);
                    }}
                  >
                    View failed workflow
                  </Button>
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
          <details className="space-y-1.5">
            <summary className="cursor-pointer select-none text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              Examples ({suggestions.length})
            </summary>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {suggestions.map((sug) => (
                <button
                  key={sug.id}
                  type="button"
                  onClick={() => {
                    setDraft(sug.objective);
                    setLocalError("");
                    textareaRef.current?.focus();
                  }}
                  className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {sug.label}
                </button>
              ))}
            </div>
          </details>
        ) : null}

        {savedItems.length > 0 ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
              <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
              Saved objectives
            </div>
            <div className="flex flex-wrap gap-1.5">
              {savedItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setDraft(item.objectiveText);
                    setLocalError("");
                    textareaRef.current?.focus();
                  }}
                  className="rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
                >
                  {item.name}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
          <Button type="button" variant="outline" onClick={handleClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={submitting || draft.trim().length < 3}
            onClick={() => void handleSubmit()}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            {submitting ? "Running..." : "Run intent"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
