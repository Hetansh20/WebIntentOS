import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { computeApprovalPayloadHash } from "./approval-payload-hash.js";
import { assertValidApprovalTransition } from "./approval-state-machine.js";

export async function runApprovalVerification(): Promise<Record<string, unknown>> {
  assertValidApprovalTransition("PENDING", "APPROVED");
  assertValidApprovalTransition("APPROVED", "CONSUMED");
  assertValidApprovalTransition("PENDING", "REJECTED");

  let rejectedBlocked = false;
  try {
    assertValidApprovalTransition("REJECTED", "APPROVED");
  } catch {
    rejectedBlocked = true;
  }
  let consumedBlocked = false;
  try {
    assertValidApprovalTransition("CONSUMED", "APPROVED");
  } catch {
    consumedBlocked = true;
  }
  if (!rejectedBlocked || !consumedBlocked) {
    throw new Error("Terminal approval states must reject transitions to APPROVED.");
  }

  const h1 = computeApprovalPayloadHash({
    workflowId: randomUUID(),
    executionId: randomUUID(),
    logicalStepId: "step-02",
    planHash: "0123456789abcdef0123456789abcdef",
    planVersion: 1,
    actionId: "products.update_price",
    actionVersion: 1,
    confirmationId: randomUUID(),
    confirmationPayloadHash: "abcdef0123456789abcdef0123456789",
  });
  if (h1.length !== 64) {
    throw new Error("Approval payload hash must be 64-char SHA-256 hex.");
  }

  return {
    verified: true,
    mode: "OFFLINE_APPROVAL_STATE_MACHINE_AND_HASHING",
    terminalTransitionsBlocked: true,
    payloadHashLength: h1.length,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runApprovalVerification()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
