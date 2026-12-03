import {
  ACTION_ERROR_CODES,
  actionIdSchema,
  isKnownPermissionCode,
  publicActionMetadataSchema,
} from "@intentflow/shared";
import { ActionRegistryError } from "./action-registry.errors.js";
import type { AnyActionDefinition } from "./action.types.js";

export function validateActionDefinition(definition: AnyActionDefinition): void {
  const parsedId = actionIdSchema.safeParse(definition.id);
  if (!parsedId.success) {
    throw new ActionRegistryError({
      statusCode: 500,
      code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
      message: `Action identifier '${String(definition.id)}' is not in the allowlisted ACTION_IDS vocabulary.`,
      classification: "PERMANENT",
    });
  }

  if (typeof definition.handler !== "function") {
    throw new ActionRegistryError({
      statusCode: 500,
      code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
      message: `Action '${definition.id}' is missing an executable handler function.`,
      classification: "PERMANENT",
    });
  }

  if (!definition.inputSchema || typeof definition.inputSchema.safeParse !== "function") {
    throw new ActionRegistryError({
      statusCode: 500,
      code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
      message: `Action '${definition.id}' is missing a valid Zod inputSchema.`,
      classification: "PERMANENT",
    });
  }

  if (!definition.outputSchema || typeof definition.outputSchema.safeParse !== "function") {
    throw new ActionRegistryError({
      statusCode: 500,
      code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
      message: `Action '${definition.id}' is missing a valid Zod outputSchema.`,
      classification: "PERMANENT",
    });
  }

  for (const perm of definition.requiredPermissions) {
    if (!isKnownPermissionCode(perm)) {
      throw new ActionRegistryError({
        statusCode: 500,
        code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
        message: `Action '${definition.id}' declares unknown permission '${String(perm)}'.`,
        classification: "PERMANENT",
      });
    }
  }

  // Consistency check: BUSINESS_MUTATION actions must require approval and idempotency
  if (definition.sideEffect === "BUSINESS_MUTATION") {
    if (definition.approvalPolicy !== "REQUIRED") {
      throw new ActionRegistryError({
        statusCode: 500,
        code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
        message: `Business mutation action '${definition.id}' must declare approvalPolicy === 'REQUIRED'.`,
        classification: "PERMANENT",
      });
    }
    if (definition.idempotency.policy !== "REQUIRED") {
      throw new ActionRegistryError({
        statusCode: 500,
        code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
        message: `Business mutation action '${definition.id}' must declare idempotency.policy === 'REQUIRED'.`,
        classification: "PERMANENT",
      });
    }
  }

  // Consistency check: non-idempotent mutating/artifact-creating operations must not allow blind automatic retries
  if (
    definition.idempotency.policy === "NOT_REQUIRED" &&
    (definition.sideEffect === "BUSINESS_MUTATION" || definition.sideEffect === "ARTIFACT_CREATION")
  ) {
    if (definition.retryPolicy.retryable) {
      throw new ActionRegistryError({
        statusCode: 500,
        code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
        message: `Non-idempotent non-read-only action '${definition.id}' must not enable automatic retries.`,
        classification: "PERMANENT",
      });
    }
  }

  const metaCheck = publicActionMetadataSchema.safeParse({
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
    cost: definition.cost,
    timeoutMs: definition.timeoutMs,
    retryPolicy: definition.retryPolicy,
    idempotency: definition.idempotency,
    verification: definition.verification,
    businessServiceName: definition.businessServiceName,
  });

  if (!metaCheck.success) {
    throw new ActionRegistryError({
      statusCode: 500,
      code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
      message: `Action '${definition.id}' metadata validation failed: ${metaCheck.error.issues[0]?.message ?? "invalid metadata"}`,
      classification: "PERMANENT",
    });
  }
}
