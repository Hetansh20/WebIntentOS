import * as React from "react";
import type {
  ClarificationAnswerInput,
  ClarificationQuestion,
  WorkflowClarificationDto,
} from "@intentflow/shared";
import { HelpCircle } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { StatusBadge } from "../../../components/business/StatusBadge";

interface DraftAnswer {
  selectedOptionId?: string;
  operation?: "PERCENTAGE_INCREASE" | "PERCENTAGE_DECREASE" | "SET_EXACT_PRICE";
  percentage?: string;
  targetPriceInr?: string;
  threshold?: string;
  targetStock?: string;
  from?: string;
  to?: string;
}

function buildAnswerPayload(
  q: ClarificationQuestion,
  draft: DraftAnswer | undefined,
): ClarificationAnswerInput | null {
  if (!draft) return null;
  const field = q.field;
  if (q.kind === "ENTITY_SELECTION" && draft.selectedOptionId) {
    if (field.toLowerCase().includes("supplier")) {
      return { questionId: q.id, field, supplierId: draft.selectedOptionId };
    }
    if (field.toLowerCase().includes("report")) {
      return { questionId: q.id, field, reportId: draft.selectedOptionId };
    }
    return { questionId: q.id, field, productId: draft.selectedOptionId };
  }
  if (q.kind === "AMBIGUOUS_DATE" && draft.from && draft.to) {
    return { questionId: q.id, field, from: draft.from, to: draft.to };
  }
  if (
    field === "priceAdjustment" ||
    field === "percentage" ||
    q.id.toLowerCase().includes("price") ||
    q.id.toLowerCase().includes("percent")
  ) {
    const op = draft.operation ?? "PERCENTAGE_INCREASE";
    if (op === "SET_EXACT_PRICE" && draft.targetPriceInr?.trim()) {
      return {
        questionId: q.id,
        field,
        operation: op,
        targetPriceInr: draft.targetPriceInr.trim(),
      };
    }
    const pct = Number(draft.percentage);
    if (Number.isFinite(pct) && pct > 0 && pct <= 100) {
      return {
        questionId: q.id,
        field,
        operation: op === "SET_EXACT_PRICE" ? "PERCENTAGE_INCREASE" : op,
        percentage: pct,
      };
    }
    return null;
  }
  if (draft.threshold !== undefined || draft.targetStock !== undefined) {
    const threshold = draft.threshold ? Number(draft.threshold) : undefined;
    const targetStock = draft.targetStock ? Number(draft.targetStock) : undefined;
    if (
      (threshold !== undefined && Number.isInteger(threshold) && threshold >= 0) ||
      (targetStock !== undefined && Number.isInteger(targetStock) && targetStock >= 1)
    ) {
      return { questionId: q.id, field, threshold, targetStock };
    }
  }
  if (draft.selectedOptionId) {
    return { questionId: q.id, field, productId: draft.selectedOptionId };
  }
  return null;
}

const fieldClassName =
  "w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";

export function ClarificationPanel({
  clarification,
  busy,
  onSubmit,
}: {
  clarification: WorkflowClarificationDto;
  busy: boolean;
  onSubmit: (answers: ClarificationAnswerInput[]) => void;
}) {
  const [drafts, setDrafts] = React.useState<Record<string, DraftAnswer>>({});
  const [validationError, setValidationError] = React.useState("");

  const answeredIds = new Set(clarification.answers.map((a) => a.questionId));
  const remainingQuestions = clarification.questions.filter((q) => !answeredIds.has(q.id));

  const updateDraft = (questionId: string, patch: Partial<DraftAnswer>) => {
    setValidationError("");
    setDrafts((prev) => ({
      ...prev,
      [questionId]: { ...prev[questionId], ...patch },
    }));
  };

  const handleSubmit = () => {
    const built: ClarificationAnswerInput[] = [];
    for (const q of remainingQuestions) {
      const payload = buildAnswerPayload(q, drafts[q.id]);
      if (payload) built.push(payload);
    }
    if (built.length === 0) {
      setValidationError("Please complete at least one clarification question before submitting.");
      return;
    }
    onSubmit(built);
  };

  return (
    <Card data-testid="clarification-panel">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <HelpCircle className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
          Clarification Required
        </CardTitle>
        <StatusBadge status={clarification.status} />
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="text-xs text-[var(--text-secondary)] tabular-nums">
          Revision {clarification.revision} · {remainingQuestions.length} remaining question(s)
        </div>

        {clarification.answers.length > 0 ? (
          <div className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-xs text-[var(--text-secondary)]">
            <div className="font-medium text-[var(--success)]">
              Recorded answers ({clarification.answers.length})
            </div>
            <ul className="mt-1 space-y-1">
              {clarification.answers.map((ans) => (
                <li key={ans.questionId}>
                  <span className="font-medium text-[var(--text-primary)]">{ans.field}:</span>{" "}
                  {ans.productId ??
                    ans.supplierId ??
                    ans.percentage ??
                    ans.targetPriceInr ??
                    "Recorded"}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {remainingQuestions.map((q) => {
          const draft = drafts[q.id] ?? {};
          return (
            <div
              key={q.id}
              className="space-y-2 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3"
            >
              <div className="text-sm font-medium text-[var(--text-primary)]">{q.message}</div>

              {q.options && q.options.length > 0 ? (
                <fieldset className="space-y-1.5">
                  <legend className="sr-only">{q.message}</legend>
                  {q.options.map((opt) => (
                    <label
                      key={opt.id}
                      className={`flex cursor-pointer items-start gap-2 rounded border p-2 text-xs transition-colors ${
                        draft.selectedOptionId === opt.id
                          ? "border-[var(--primary)] bg-[var(--selected)] text-[var(--text-primary)]"
                          : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <input
                        type="radio"
                        name={`clarify-${q.id}`}
                        value={opt.id}
                        checked={draft.selectedOptionId === opt.id}
                        onChange={() => updateDraft(q.id, { selectedOptionId: opt.id })}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-medium">{opt.label}</div>
                        {opt.detail ? (
                          <div className="text-[var(--text-secondary)]">{opt.detail}</div>
                        ) : null}
                      </div>
                    </label>
                  ))}
                </fieldset>
              ) : q.kind === "AMBIGUOUS_DATE" ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    aria-label={`${q.field} from date`}
                    type="date"
                    value={draft.from ?? ""}
                    onChange={(e) => updateDraft(q.id, { from: e.target.value })}
                    className={fieldClassName}
                  />
                  <input
                    aria-label={`${q.field} to date`}
                    type="date"
                    value={draft.to ?? ""}
                    onChange={(e) => updateDraft(q.id, { to: e.target.value })}
                    className={fieldClassName}
                  />
                </div>
              ) : q.field === "stockTarget" || q.field === "threshold" ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    aria-label="Low stock threshold"
                    type="number"
                    min={0}
                    placeholder="Threshold (e.g. 10)"
                    value={draft.threshold ?? ""}
                    onChange={(e) => updateDraft(q.id, { threshold: e.target.value })}
                    className={fieldClassName}
                  />
                  <input
                    aria-label="Target stock level"
                    type="number"
                    min={1}
                    placeholder="Target stock (e.g. 50)"
                    value={draft.targetStock ?? ""}
                    onChange={(e) => updateDraft(q.id, { targetStock: e.target.value })}
                    className={fieldClassName}
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <select
                    aria-label="Price adjustment operation"
                    value={draft.operation ?? "PERCENTAGE_INCREASE"}
                    onChange={(e) =>
                      updateDraft(q.id, {
                        operation: e.target.value as DraftAnswer["operation"],
                      })
                    }
                    className={fieldClassName}
                  >
                    <option value="PERCENTAGE_INCREASE">Percentage increase (%)</option>
                    <option value="PERCENTAGE_DECREASE">Percentage decrease (%)</option>
                    <option value="SET_EXACT_PRICE">Exact INR price</option>
                  </select>
                  {draft.operation === "SET_EXACT_PRICE" ? (
                    <input
                      aria-label="Exact target price in INR"
                      type="text"
                      placeholder="e.g. 1499.00"
                      value={draft.targetPriceInr ?? ""}
                      onChange={(e) => updateDraft(q.id, { targetPriceInr: e.target.value })}
                      className={fieldClassName}
                    />
                  ) : (
                    <input
                      aria-label="Percentage adjustment"
                      type="number"
                      min={0.01}
                      max={100}
                      step="0.01"
                      placeholder="Percentage (e.g. 10)"
                      value={draft.percentage ?? ""}
                      onChange={(e) => updateDraft(q.id, { percentage: e.target.value })}
                      className={fieldClassName}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}

        {validationError ? (
          <div role="alert" className="text-xs text-[var(--danger)]">
            {validationError}
          </div>
        ) : null}

        <Button
          disabled={busy || remainingQuestions.length === 0}
          onClick={handleSubmit}
          className="w-full"
        >
          Submit clarification answers
        </Button>
      </CardContent>
    </Card>
  );
}
