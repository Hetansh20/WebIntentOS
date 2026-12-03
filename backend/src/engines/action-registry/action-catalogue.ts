import {
  aiSafeActionCatalogueEntrySchema,
  publicActionMetadataSchema,
  type ActionAvailabilityState,
  type ActionExecutionReadiness,
  type AiSafeActionCatalogueEntry,
  type PublicActionMetadata,
} from "@intentflow/shared";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import type { AnyActionDefinition } from "./action.types.js";

function deepClonePlain<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClonePlain(item)) as unknown as T;
  }
  const cloned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    cloned[k] = deepClonePlain(v);
  }
  return cloned as T;
}

export function projectPublicMetadata(definition: AnyActionDefinition): PublicActionMetadata {
  return publicActionMetadataSchema.parse({
    id: definition.id,
    version: definition.version,
    title: definition.title,
    description: definition.description,
    category: definition.category,
    requiredPermissions: [...definition.requiredPermissions],
    hasDynamicPermissions: Boolean(definition.dynamicPermissionResolver),
    requiresOwnershipCheck: definition.id === "reports.export",
    ...(definition.dynamicPermissionHint
      ? { dynamicPermissionHint: definition.dynamicPermissionHint }
      : {}),
    riskLevel: definition.riskLevel,
    sideEffect: definition.sideEffect,
    approvalPolicy: definition.approvalPolicy,
    preconditions: deepClonePlain(definition.preconditions),
    effects: deepClonePlain(definition.effects),
    inputPorts: deepClonePlain(definition.inputPorts),
    outputPorts: deepClonePlain(definition.outputPorts),
    dependencies: deepClonePlain(definition.dependencies),
    cost: deepClonePlain(definition.cost),
    timeoutMs: definition.timeoutMs,
    retryPolicy: deepClonePlain(definition.retryPolicy),
    idempotency: deepClonePlain(definition.idempotency),
    verification: deepClonePlain(definition.verification),
    businessServiceName: definition.businessServiceName,
  });
}

export function determineActionReadinessForActor(params: {
  definition: AnyActionDefinition;
  actor: AuthenticatedUser;
  permissionEngine: PermissionEngine;
}): { availability: ActionAvailabilityState; executionReadiness: ActionExecutionReadiness } {
  const decision = params.permissionEngine.evaluatePermissions(
    params.actor,
    params.definition.requiredPermissions,
  );
  const staticallyPermitted = decision.allowed;
  const requiresDynamicPermissionCheck = Boolean(params.definition.dynamicPermissionResolver);
  const requiresResourceOwnershipCheck = params.definition.id === "reports.export";
  const requiresHumanApproval = params.definition.approvalPolicy === "REQUIRED";
  const autonomousMutationBlockedByPhase =
    params.definition.approvalPolicy === "REQUIRED" &&
    params.definition.sideEffect === "BUSINESS_MUTATION";

  if (!staticallyPermitted) {
    return {
      availability: "UNAVAILABLE",
      executionReadiness: {
        staticallyPermitted: false,
        requiresDynamicPermissionCheck,
        requiresResourceOwnershipCheck,
        requiresHumanApproval,
        autonomousMutationBlockedByPhase,
        blockedReason: `Missing static permission(s): ${decision.missingPermissions.join(", ")}`,
      },
    };
  }

  if (autonomousMutationBlockedByPhase) {
    return {
      availability: "APPROVAL_AND_PHASE_BLOCKED",
      executionReadiness: {
        staticallyPermitted: true,
        requiresDynamicPermissionCheck,
        requiresResourceOwnershipCheck,
        requiresHumanApproval: true,
        autonomousMutationBlockedByPhase: true,
        blockedReason:
          "PREPARE preview is permitted, but autonomous EXECUTE is blocked until Phase 10 WorkflowApproval engine is implemented.",
      },
    };
  }

  if (requiresOwnershipCheck(params.definition) || requiresDynamicPermissionCheck) {
    return {
      availability: requiresResourceOwnershipCheck
        ? "OWNERSHIP_OR_DYNAMIC_CHECK_REQUIRED"
        : "CONDITIONAL_PERMISSION",
      executionReadiness: {
        staticallyPermitted: true,
        requiresDynamicPermissionCheck,
        requiresResourceOwnershipCheck,
        requiresHumanApproval,
        autonomousMutationBlockedByPhase: false,
      },
    };
  }

  return {
    availability: "AVAILABLE",
    executionReadiness: {
      staticallyPermitted: true,
      requiresDynamicPermissionCheck: false,
      requiresResourceOwnershipCheck: false,
      requiresHumanApproval: false,
      autonomousMutationBlockedByPhase: false,
    },
  };
}

function requiresOwnershipCheck(definition: AnyActionDefinition): boolean {
  return definition.id === "reports.export";
}

export function determineActionAvailabilityForActor(params: {
  definition: AnyActionDefinition;
  actor: AuthenticatedUser;
  permissionEngine: PermissionEngine;
}): ActionAvailabilityState {
  return determineActionReadinessForActor(params).availability;
}

export function projectAiSafeCatalogueEntry(params: {
  definition: AnyActionDefinition;
  actor: AuthenticatedUser;
  permissionEngine: PermissionEngine;
}): AiSafeActionCatalogueEntry {
  const { availability, executionReadiness } = determineActionReadinessForActor(params);
  return aiSafeActionCatalogueEntrySchema.parse({
    id: params.definition.id,
    title: params.definition.title,
    description: params.definition.description,
    category: params.definition.category,
    sideEffect: params.definition.sideEffect,
    riskLevel: params.definition.riskLevel,
    approvalPolicy: params.definition.approvalPolicy,
    availability,
    executionReadiness,
    ...(params.definition.dynamicPermissionHint
      ? { conditionalPermissionNote: params.definition.dynamicPermissionHint }
      : {}),
    requiredInputFields: params.definition.inputPorts.filter((p) => p.required).map((p) => p.key),
    inputPorts: deepClonePlain(params.definition.inputPorts),
    outputPorts: deepClonePlain(params.definition.outputPorts),
    preconditions: deepClonePlain(params.definition.preconditions),
    effects: deepClonePlain(params.definition.effects),
    planningCost: params.definition.cost.totalCost,
  });
}
