import { APPROVAL_ERROR_CODES, type ApprovalStatusDto } from "@intentflow/shared";
import { ApprovalError } from "./approval.errors.js";

const ALLOWED_APPROVAL_TRANSITIONS: Record<ApprovalStatusDto, readonly ApprovalStatusDto[]> = {
  PENDING: ["APPROVED", "REJECTED", "EXPIRED", "INVALIDATED"],
  APPROVED: ["CONSUMED", "EXPIRED", "INVALIDATED"],
  REJECTED: [],
  EXPIRED: [],
  CONSUMED: [],
  INVALIDATED: [],
};

export function canTransitionApproval(from: ApprovalStatusDto, to: ApprovalStatusDto): boolean {
  return ALLOWED_APPROVAL_TRANSITIONS[from].includes(to);
}

export function assertValidApprovalTransition(
  from: ApprovalStatusDto,
  to: ApprovalStatusDto,
): void {
  if (!canTransitionApproval(from, to)) {
    throw new ApprovalError(
      409,
      from === "CONSUMED"
        ? APPROVAL_ERROR_CODES.APPROVAL_ALREADY_CONSUMED
        : from === "EXPIRED"
          ? APPROVAL_ERROR_CODES.APPROVAL_EXPIRED
          : from === "REJECTED"
            ? APPROVAL_ERROR_CODES.APPROVAL_REJECTED
            : APPROVAL_ERROR_CODES.APPROVAL_NOT_PENDING,
      `Illegal approval state transition '${from}' -> '${to}'.`,
    );
  }
}
