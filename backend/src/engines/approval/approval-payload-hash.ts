import crypto from "node:crypto";
import { APPROVAL_ERROR_CODES } from "@intentflow/shared";
import { ApprovalError } from "./approval.errors.js";

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function canonicalizeSafe(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeSafe);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      if (DANGEROUS_KEYS.has(key)) {
        throw new ApprovalError(
          400,
          APPROVAL_ERROR_CODES.APPROVAL_PAYLOAD_MISMATCH,
          `Unsafe key '${key}' rejected in approval payload hashing.`,
        );
      }
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = canonicalizeSafe(v);
      }
    }
    return out;
  }
  return value;
}

export function computeApprovalPayloadHash(params: {
  workflowId: string;
  executionId: string;
  logicalStepId: string;
  planHash: string;
  planVersion: number;
  actionId: string;
  actionVersion: number;
  confirmationId: string;
  confirmationPayloadHash: string;
}): string {
  const canonical = JSON.stringify(canonicalizeSafe(params));
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}
