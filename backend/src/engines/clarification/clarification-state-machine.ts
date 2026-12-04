import { CLARIFICATION_ERROR_CODES, type ClarificationStatusDto } from "@intentflow/shared";
import { ClarificationError } from "./clarification.errors.js";

const ALLOWED_CLARIFICATION_TRANSITIONS: Record<
  ClarificationStatusDto,
  readonly ClarificationStatusDto[]
> = {
  OPEN: ["PARTIALLY_ANSWERED", "RESOLVED", "EXPIRED", "CANCELLED", "INVALIDATED"],
  PARTIALLY_ANSWERED: ["PARTIALLY_ANSWERED", "RESOLVED", "EXPIRED", "CANCELLED", "INVALIDATED"],
  RESOLVED: [],
  EXPIRED: [],
  CANCELLED: [],
  INVALIDATED: [],
};

export function assertValidClarificationTransition(
  from: ClarificationStatusDto,
  to: ClarificationStatusDto,
): void {
  if (!ALLOWED_CLARIFICATION_TRANSITIONS[from].includes(to)) {
    throw new ClarificationError(
      409,
      from === "RESOLVED"
        ? CLARIFICATION_ERROR_CODES.CLARIFICATION_ALREADY_RESOLVED
        : CLARIFICATION_ERROR_CODES.CLARIFICATION_VERSION_CONFLICT,
      `Illegal clarification state transition '${from}' -> '${to}'.`,
    );
  }
}
