import {
  workflowPlanSchema,
  type NormalizedIntent,
  type PlanValidationResult,
  type ScopedFact,
  type WorkflowPlan,
} from "@intentflow/shared";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { topologicalSortSteps } from "./dependency-graph.js";
import { buildInitialPlanningState } from "./initial-state.builder.js";
import { buildFactKey } from "./state-key.js";
import { validateTotalPlanCost } from "./planning-cost.js";

export function validateWorkflowPlan(params: {
  plan: WorkflowPlan;
  intent: NormalizedIntent;
  actor: AuthenticatedUser;
  registry: ActionRegistry;
  permissionEngine: PermissionEngine;
}): PlanValidationResult {
  const errors: string[] = [];

  // 1. Strict schema validation
  const parsed = workflowPlanSchema.safeParse(params.plan);
  if (!parsed.success) {
    return {
      valid: false,
      structurallyValid: false,
      semanticallyValid: false,
      currentlyAuthorized: false,
      executionBlockedByPhase: true,
      errors: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    };
  }

  const { plan, intent, actor, registry, permissionEngine } = params;

  // 2. Intent compatibility
  if (plan.objectiveType !== intent.objectiveType) {
    errors.push(
      `Plan objectiveType '${plan.objectiveType}' mismatches intent '${intent.objectiveType}'.`,
    );
  }
  if (plan.referenceTimestampIso !== intent.referenceTimestampIso) {
    errors.push("Plan referenceTimestampIso mismatches persisted intent referenceTimestampIso.");
  }

  // 3. Graph & cycle check (Kahn's topological sort)
  const topo = topologicalSortSteps(plan.steps, plan.edges);
  if (!topo.acyclic) {
    errors.push("Workflow plan DAG contains a cycle or duplicate step identifier.");
  }
  const stepMap = new Map(plan.steps.map((s) => [s.stepId, s]));

  // 4. Action registration, versions, permissions, bindings, and cost accuracy
  let currentlyAuthorized = true;
  let computedCost = 0;

  for (let i = 0; i < plan.steps.length; i += 1) {
    const step = plan.steps[i]!;
    if (!registry.has(step.actionId)) {
      errors.push(`Unregistered action '${step.actionId}' at step '${step.stepId}'.`);
      continue;
    }
    const meta = registry.getPublicMetadata(step.actionId);
    if (meta.version !== step.actionVersion) {
      errors.push(
        `Action '${step.actionId}' version mismatch: expected ${meta.version}, got ${step.actionVersion}.`,
      );
    }

    const permEval = permissionEngine.evaluatePermissions(actor, meta.requiredPermissions);
    if (!permEval.allowed) {
      currentlyAuthorized = false;
      errors.push(
        `Actor lacks required permissions [${permEval.missingPermissions.join(", ")}] for '${step.actionId}'.`,
      );
    }

    if (step.symbolicBindings.length === 0) {
      try {
        const dynPerms = registry.resolveRequiredPermissions(step.actionId, step.concreteInput);
        if (dynPerms.length > 0) {
          const dynEval = permissionEngine.evaluatePermissions(actor, dynPerms);
          if (!dynEval.allowed) {
            currentlyAuthorized = false;
            errors.push(
              `Actor lacks dynamic permissions [${dynEval.missingPermissions.join(", ")}] for '${step.actionId}'.`,
            );
          }
        }
      } catch {
        errors.push(`Dynamic permission evaluation failed for '${step.actionId}'.`);
      }
    }

    if (meta.approvalPolicy === "REQUIRED" && !step.requiresFutureApproval) {
      errors.push(
        `Approval-required action '${step.actionId}' is missing requiresFutureApproval=true.`,
      );
    }

    // Validate symbolic bindings
    const seenTargets = new Set<string>();
    for (const binding of step.symbolicBindings) {
      if (seenTargets.has(binding.targetInput)) {
        errors.push(`Duplicate target binding '${binding.targetInput}' on '${step.stepId}'.`);
      }
      seenTargets.add(binding.targetInput);
      if (Object.prototype.hasOwnProperty.call(step.concreteInput, binding.targetInput)) {
        errors.push(
          `Conflicting concrete and symbolic binding '${binding.targetInput}' on '${step.stepId}'.`,
        );
      }
      const sourceStep = stepMap.get(binding.sourceStepId);
      if (!sourceStep) {
        errors.push(`Binding source step '${binding.sourceStepId}' does not exist.`);
      } else if (sourceStep.stepIndex >= step.stepIndex) {
        errors.push(`Binding source '${binding.sourceStepId}' does not precede '${step.stepId}'.`);
      }
    }
  }

  try {
    computedCost = validateTotalPlanCost(plan.steps.map((s) => s.cost));
    if (computedCost !== plan.totalCost) {
      errors.push(
        `Plan totalCost (${plan.totalCost}) does not equal sum of step costs (${computedCost}).`,
      );
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : "Invalid step cost.");
  }

  // 5. Independent symbolic replay for goal coverage
  const simulatedFacts = new Map<string, ScopedFact>(buildInitialPlanningState(intent).facts);
  for (const step of plan.steps) {
    for (const eff of step.expectedEffects) {
      simulatedFacts.set(buildFactKey(eff), eff);
    }
  }
  for (const goal of plan.goals) {
    for (const reqFact of goal.requiredFacts) {
      if (!simulatedFacts.has(buildFactKey(reqFact))) {
        errors.push(
          `Required goal fact '${reqFact.predicate}' for scope '${reqFact.scopeId}' is not satisfied by plan effects.`,
        );
      }
    }
  }

  const structurallyValid = topo.acyclic && errors.length === 0;
  const semanticallyValid = errors.length === 0;

  return {
    valid: structurallyValid && semanticallyValid && currentlyAuthorized,
    structurallyValid,
    semanticallyValid,
    currentlyAuthorized,
    executionBlockedByPhase: true,
    errors,
  };
}
