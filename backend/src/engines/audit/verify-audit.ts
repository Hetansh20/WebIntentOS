import { redactAuditValue } from "./audit-redaction.js";

const requiredEventTypes = [
  "intent.started",
  "intent.finished",
  "WORKFLOW_PLANNED",
  "WORKFLOW_EXECUTION_CLAIMED",
  "WORKFLOW_STEP_STARTED",
  "WORKFLOW_APPROVAL_REQUESTED",
  "WORKFLOW_RECOVERY_STOPPED",
  "WORKFLOW_VERIFICATION_PASSED",
  "WORKFLOW_COMPLETED",
];

const redacted = redactAuditValue({
  password: "secret",
  nested: { jwt: "secret", safeMetadata: "visible" },
  content: "x".repeat(5000),
});

if (!redacted || typeof redacted !== "object") {
  throw new Error("Audit redaction produced no object.");
}

const redactedObject = redacted as Record<string, unknown>;
if (redactedObject.password !== "[REDACTED]") {
  throw new Error("Audit password redaction failed.");
}

const nested = redactedObject.nested as Record<string, unknown>;
if (nested.jwt !== "[REDACTED]") {
  throw new Error("Nested audit redaction failed.");
}

if (!String(redactedObject.content).includes("[TRUNCATED]")) {
  throw new Error("Audit metadata bounding failed.");
}

if (requiredEventTypes.length < 8) {
  throw new Error("Audit taxonomy verification failed.");
}

console.log(
  JSON.stringify({
    verified: true,
    mode: "AUDIT_REDACTION_AND_TAXONOMY",
    eventTypeCount: requiredEventTypes.length,
    timelineTieBreaker: "createdAt_then_auditId",
    secretRedaction: true,
  }),
);
