import {
  aiSafeActionCatalogueEntrySchema,
  publicActionMetadataSchema,
  type ActionAvailabilityState,
  type AiSafeActionCatalogueEntry,
  type PublicActionMetadata,
} from "@intentflow/shared";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import type { AnyActionDefinition } from "./action.types.js";

export function projectPublicMetadata(definition: AnyActionDefinition): PublicActionMetadata {
  return publicActionMetadataSchema.parse({
    id: definition.id,
    version: definition.version,
    title: definition.title,
    description: definition.description,
    category: definition.category,
    requiredPermissions: [...definition.requiredPermissions],
    hasDynamicPermissions: Boolean(definition.dynamicPermissionResolver),
    ...(definition.dynamicPermissionHint
      ? { dynamicPermissionHint: definition.dynamicPermissionHint }
      : {}),
    riskLevel: definition.riskLevel,
    sideEffect: definition.sideEffect,
    approvalPolicy: definition.approvalPolicy,
    preconditions: [...definition.preconditions],
    effects: [...definition.effects],
    inputPorts: [...definition.inputPorts],
    outputPorts: [...definition.outputPorts],
    dependencies: [...definition.dependencies],
    cost: { ...definition.cost },
    timeoutMs: definition.timeoutMs,
    retryPolicy: { ...definition.retryPolicy },
    idempotency: { ...definition.idempotency },
    verification: { ...definition.verification },
    businessServiceName: definition.businessServiceName,
  });
}

export function determineActionAvailabilityForActor(params: {
  definition: AnyActionDefinition;
  actor: AuthenticatedUser;
  permissionEngine: PermissionEngine;
}): ActionAvailabilityState {
  const decision = params.permissionEngine.evaluatePermissions(
    params.actor,
    params.definition.requiredPermissions,
  );
  if (!decision.allowed) {
    return "UNAVAILABLE";
  }
  if (params.definition.approvalPolicy === "REQUIRED") {
    return "APPROVAL_REQUIRED";
  }
  if (params.definition.dynamicPermissionResolver) {
    return "CONDITIONAL_PERMISSION";
  }
  return "AVAILABLE";
}

export function projectAiSafeCatalogueEntry(params: {
  definition: AnyActionDefinition;
  actor: AuthenticatedUser;
  permissionEngine: PermissionEngine;
}): AiSafeActionCatalogueEntry {
  const availability = determineActionAvailabilityForActor(params);
  return aiSafeActionCatalogueEntrySchema.parse({
    id: params.definition.id,
    title: params.definition.title,
    description: params.definition.description,
    category: params.definition.category,
    sideEffect: params.definition.sideEffect,
    riskLevel: params.definition.riskLevel,
    approvalPolicy: params.definition.approvalPolicy,
    availability,
    ...(params.definition.dynamicPermissionHint
      ? { conditionalPermissionNote: params.definition.dynamicPermissionHint }
      : {}),
    requiredInputFields: params.definition.inputPorts.filter((p) => p.required).map((p) => p.key),
    inputPorts: [...params.definition.inputPorts],
    outputPorts: [...params.definition.outputPorts],
    preconditions: [...params.definition.preconditions],
    effects: [...params.definition.effects],
    planningCost: params.definition.cost.totalCost,
  });
}
