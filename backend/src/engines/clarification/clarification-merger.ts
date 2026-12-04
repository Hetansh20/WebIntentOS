import crypto from "node:crypto";
import {
  CLARIFICATION_ERROR_CODES,
  normalizedIntentSchema,
  type ClarificationAnswerInput,
  type ClarificationQuestion,
  type NormalizedIntent,
} from "@intentflow/shared";
import { ClarificationError } from "./clarification.errors.js";

export interface ClarificationMergeResult {
  readonly mergedAnswers: ClarificationAnswerInput[];
  readonly remainingQuestions: ClarificationQuestion[];
  readonly isResolved: boolean;
  readonly resolvedIntent: NormalizedIntent | null;
  readonly partialIntentJson: Record<string, unknown>;
}

export function mergeClarificationAnswers(params: {
  partialIntentRaw: Record<string, unknown>;
  questions: readonly ClarificationQuestion[];
  previousAnswers: readonly ClarificationAnswerInput[];
  newAnswers: readonly ClarificationAnswerInput[];
  referenceTimestampIso: string;
}): ClarificationMergeResult {
  const questionById = new Map(params.questions.map((q) => [q.id, q]));
  const answerByQuestionId = new Map<string, ClarificationAnswerInput>(
    params.previousAnswers.map((a) => [a.questionId, a]),
  );

  for (const ans of params.newAnswers) {
    const q = questionById.get(ans.questionId);
    if (!q || q.field !== ans.field) {
      throw new ClarificationError(
        400,
        CLARIFICATION_ERROR_CODES.CLARIFICATION_ANSWER_INVALID,
        `Unknown or mismatched clarification question '${ans.questionId}' (${ans.field}).`,
      );
    }

    if (q.kind === "ENTITY_SELECTION") {
      const selectedIds = [
        ...(ans.productId ? [ans.productId] : []),
        ...(ans.productIds ?? []),
        ...(ans.supplierId ? [ans.supplierId] : []),
        ...(ans.supplierIds ?? []),
        ...(ans.reportId ? [ans.reportId] : []),
      ];
      if (selectedIds.length === 0) {
        throw new ClarificationError(
          400,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ANSWER_INVALID,
          `Question '${q.id}' requires a valid entity selection.`,
        );
      }
      if (q.options && q.options.length > 0) {
        const allowedOptionIds = new Set(q.options.map((o) => o.id));
        for (const id of selectedIds) {
          if (!allowedOptionIds.has(id)) {
            throw new ClarificationError(
              400,
              CLARIFICATION_ERROR_CODES.CLARIFICATION_ANSWER_INVALID,
              `Selected entity '${id}' is not among the authorized clarification options.`,
            );
          }
        }
      }
    }

    if (ans.field === "normalizedPriceAdjustment") {
      if (!ans.operation) {
        throw new ClarificationError(
          400,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ANSWER_INVALID,
          "Price adjustment clarification requires an operation.",
        );
      }
      if (
        (ans.operation === "PERCENTAGE_INCREASE" || ans.operation === "PERCENTAGE_DECREASE") &&
        (ans.percentage === undefined || ans.percentage <= 0 || ans.percentage > 100)
      ) {
        throw new ClarificationError(
          400,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ANSWER_INVALID,
          "Percentage adjustment must be between 0 and 100.",
        );
      }
      if (ans.operation === "SET_EXACT_PRICE" && !ans.targetPriceInr) {
        throw new ClarificationError(
          400,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ANSWER_INVALID,
          "Exact price adjustment requires targetPriceInr.",
        );
      }
    }

    if (ans.field === "normalizedStockTarget") {
      if (
        ans.threshold === undefined ||
        ans.targetStock === undefined ||
        ans.targetStock <= ans.threshold
      ) {
        throw new ClarificationError(
          400,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ANSWER_INVALID,
          "Stock target clarification requires targetStock > threshold.",
        );
      }
    }

    answerByQuestionId.set(ans.questionId, ans);
  }

  const mergedAnswers = [...answerByQuestionId.values()];
  const remainingQuestions = params.questions.filter((q) => !answerByQuestionId.has(q.id));

  // Build updated intent preserving existing constraints & referenceTimestampIso (IF-025)
  const draft: Record<string, unknown> = {
    ...params.partialIntentRaw,
    referenceTimestampIso:
      typeof params.partialIntentRaw.referenceTimestampIso === "string"
        ? params.partialIntentRaw.referenceTimestampIso
        : params.referenceTimestampIso,
  };

  const existingEntities = (
    draft.resolvedEntities && typeof draft.resolvedEntities === "object"
      ? { ...(draft.resolvedEntities as Record<string, unknown>) }
      : { productIds: [], supplierIds: [] }
  ) as { productIds: string[]; supplierIds: string[]; reportId?: string; categoryId?: string };

  for (const ans of mergedAnswers) {
    if (ans.productId) {
      existingEntities.productIds = [ans.productId];
    } else if (ans.productIds && ans.productIds.length > 0) {
      existingEntities.productIds = [...ans.productIds];
    }
    if (ans.supplierId) {
      existingEntities.supplierIds = [ans.supplierId];
    } else if (ans.supplierIds && ans.supplierIds.length > 0) {
      existingEntities.supplierIds = [...ans.supplierIds];
    }
    if (ans.reportId) {
      existingEntities.reportId = ans.reportId;
    }
    if (ans.operation) {
      draft.normalizedPriceAdjustment = {
        operation: ans.operation,
        ...(ans.percentage !== undefined ? { percentage: ans.percentage } : {}),
        ...(ans.targetPriceInr !== undefined ? { targetPriceInr: ans.targetPriceInr } : {}),
      };
    }
    if (ans.threshold !== undefined && ans.targetStock !== undefined) {
      draft.normalizedStockTarget = {
        threshold: ans.threshold,
        targetStock: ans.targetStock,
        activeOnly: true,
      };
    }
    if (ans.from && ans.to) {
      draft.resolvedDateRange = {
        fromUtcIso: ans.from,
        toExclusiveUtcIso: ans.to,
        toExclusive: true,
        sourceKind: "EXPLICIT_CLARIFICATION",
      };
    }
  }
  draft.resolvedEntities = existingEntities;

  if (remainingQuestions.length > 0) {
    return {
      mergedAnswers,
      remainingQuestions,
      isResolved: false,
      resolvedIntent: null,
      partialIntentJson: draft,
    };
  }

  // Recompute canonicalScopeFingerprint from resolved intent
  draft.canonicalScopeFingerprint = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        objectiveType: draft.objectiveType,
        resolvedEntities: draft.resolvedEntities,
        normalizedPriceAdjustment: draft.normalizedPriceAdjustment ?? null,
        normalizedStockTarget: draft.normalizedStockTarget ?? null,
        resolvedDateRange: draft.resolvedDateRange ?? null,
        normalizedFilters: draft.normalizedFilters ?? {},
      }),
    )
    .digest("hex")
    .slice(0, 32);

  const parsed = normalizedIntentSchema.safeParse(draft);
  if (!parsed.success) {
    throw new ClarificationError(
      422,
      CLARIFICATION_ERROR_CODES.CLARIFICATION_INCOMPLETE,
      `Merged clarification intent is incomplete: ${parsed.error.issues[0]?.message ?? "invalid"}`,
    );
  }

  return {
    mergedAnswers,
    remainingQuestions: [],
    isResolved: true,
    resolvedIntent: parsed.data,
    partialIntentJson: parsed.data as unknown as Record<string, unknown>,
  };
}
