import crypto from "node:crypto";
import { PLAN_ERROR_CODES, type WorkflowPlan } from "@intentflow/shared";
import { PlannerError } from "./planner.errors.js";

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function canonicalizeValue(value: unknown, depth = 0): unknown {
  if (depth > 20) {
    throw new PlannerError({
      statusCode: 400,
      code: PLAN_ERROR_CODES.PLAN_VALIDATION_FAILED,
      message: "Plan payload exceeded maximum nesting depth during canonicalization.",
      classification: "VALIDATION",
    });
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item, depth + 1));
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort((a, b) => a.localeCompare(b))) {
    if (DANGEROUS_KEYS.has(key)) {
      throw new PlannerError({
        statusCode: 400,
        code: PLAN_ERROR_CODES.PLAN_VALIDATION_FAILED,
        message: `Forbidden key '${key}' rejected during plan canonicalization.`,
        classification: "VALIDATION",
      });
    }
    if (obj[key] !== undefined) {
      sorted[key] = canonicalizeValue(obj[key], depth + 1);
    }
  }
  return sorted;
}

/**
 * Computes deterministic SHA-256 hash bound to all security-relevant semantic plan content.
 * Excludes transient optimization elapsed timing metadata.
 */
export function computeCanonicalPlanHash(
  plan: Omit<WorkflowPlan, "planHash" | "validation">,
): string {
  const semanticPayload = canonicalizeValue({
    schemaVersion: plan.schemaVersion,
    workflowId: plan.workflowId,
    ownerUserId: plan.ownerUserId,
    intentFingerprint: plan.intentFingerprint,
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
      sideEffect: s.sideEffect,
      riskLevel: s.riskLevel,
      approvalPolicy: s.approvalPolicy,
      requiresFutureApproval: s.requiresFutureApproval,
      verificationStrategy: s.verificationStrategy,
      cost: s.cost,
      expectedEffects: s.expectedEffects,
    })),
    edges: plan.edges,
    totalCost: plan.totalCost,
    approvalRequirements: plan.approvalRequirements,
    executionConstraints: plan.executionConstraints,
  });

  return crypto.createHash("sha256").update(JSON.stringify(semanticPayload)).digest("hex");
}
