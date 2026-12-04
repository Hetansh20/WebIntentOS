import crypto from "node:crypto";
import type { WorkflowPlan } from "@intentflow/shared";

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort((a, b) => a.localeCompare(b))) {
    if (obj[key] !== undefined) {
      sorted[key] = canonicalizeValue(obj[key]);
    }
  }
  return sorted;
}

/**
 * Computes deterministic SHA-256 hash bound to security-relevant semantic plan content.
 * Excludes transient elapsed timing metadata.
 */
export function computeCanonicalPlanHash(
  plan: Omit<WorkflowPlan, "planHash" | "validation">,
): string {
  const semanticPayload = canonicalizeValue({
    schemaVersion: plan.schemaVersion,
    workflowId: plan.workflowId,
    objectiveType: plan.objectiveType,
    referenceTimestampIso: plan.referenceTimestampIso,
    registryVersion: plan.registryVersion,
    costModelVersion: plan.costModelVersion,
    goals: plan.goals,
    steps: plan.steps.map((s) => ({
      stepId: s.stepId,
      stepIndex: s.stepIndex,
      actionId: s.actionId,
      actionVersion: s.actionVersion,
      concreteInput: s.concreteInput,
      symbolicBindings: s.symbolicBindings,
      dependsOnStepIndices: s.dependsOnStepIndices,
      scopeId: s.scopeId,
      requiredPermissions: s.requiredPermissions,
      approvalPolicy: s.approvalPolicy,
      requiresFutureApproval: s.requiresFutureApproval,
    })),
    edges: plan.edges,
    totalCost: plan.totalCost,
    approvalRequirements: plan.approvalRequirements,
  });

  return crypto.createHash("sha256").update(JSON.stringify(semanticPayload)).digest("hex");
}
