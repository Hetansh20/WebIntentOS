import type { ClarificationOption, ClarificationQuestion } from "@intentflow/shared";

export function buildEntitySelectionClarification(params: {
  id: string;
  field: string;
  message: string;
  options: ClarificationOption[];
}): ClarificationQuestion {
  return {
    id: params.id,
    kind: "ENTITY_SELECTION",
    field: params.field,
    message: params.message,
    options: params.options.slice(0, 10),
  };
}

export function buildMissingParameterClarification(params: {
  id: string;
  field: string;
  message: string;
  options?: ClarificationOption[];
}): ClarificationQuestion {
  return {
    id: params.id,
    kind: "MISSING_PARAMETER",
    field: params.field,
    message: params.message,
    ...(params.options ? { options: params.options.slice(0, 10) } : {}),
  };
}

export function buildAmbiguousOperationClarification(params: {
  id: string;
  field: string;
  message: string;
  options?: ClarificationOption[];
}): ClarificationQuestion {
  return {
    id: params.id,
    kind: "AMBIGUOUS_OPERATION",
    field: params.field,
    message: params.message,
    ...(params.options ? { options: params.options.slice(0, 10) } : {}),
  };
}
