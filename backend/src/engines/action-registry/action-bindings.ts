import {
  ACTION_ERROR_CODES,
  type ActionOutputBinding,
  type ActionPortType,
} from "@intentflow/shared";
import { ActionRegistryError } from "./action-registry.errors.js";
import type { AnyActionDefinition } from "./action.types.js";

const COMPATIBLE_PORT_MATRIX: Record<ActionPortType, ReadonlySet<ActionPortType>> = {
  UUID: new Set(["UUID"]),
  UUID_ARRAY: new Set(["UUID_ARRAY"]),
  STRING: new Set(["STRING", "ENUM"]),
  NUMBER: new Set(["NUMBER"]),
  BOOLEAN: new Set(["BOOLEAN"]),
  ENUM: new Set(["ENUM", "STRING"]),
  DATE_WINDOW: new Set(["DATE_WINDOW"]),
  JSON_FILTER: new Set(["JSON_FILTER"]),
  ARTIFACT_REF: new Set(["ARTIFACT_REF", "UUID"]),
};

export function arePortTypesCompatible(
  sourceType: ActionPortType,
  targetType: ActionPortType,
): boolean {
  return COMPATIBLE_PORT_MATRIX[sourceType]?.has(targetType) ?? false;
}

export function validateActionBinding(params: {
  sourceDefinition: AnyActionDefinition;
  targetDefinition: AnyActionDefinition;
  binding: ActionOutputBinding;
}): void {
  const sourcePort = params.sourceDefinition.outputPorts.find(
    (p) => p.key === params.binding.outputKey,
  );
  if (!sourcePort) {
    throw new ActionRegistryError({
      statusCode: 400,
      code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
      message: `Source action '${params.sourceDefinition.id}' does not expose output port '${params.binding.outputKey}'.`,
      classification: "PERMANENT",
    });
  }

  const targetPort = params.targetDefinition.inputPorts.find(
    (p) => p.key === params.binding.targetInputKey,
  );
  if (!targetPort) {
    throw new ActionRegistryError({
      statusCode: 400,
      code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
      message: `Target action '${params.targetDefinition.id}' does not accept input port '${params.binding.targetInputKey}'.`,
      classification: "PERMANENT",
    });
  }

  if (!arePortTypesCompatible(sourcePort.type, targetPort.type)) {
    throw new ActionRegistryError({
      statusCode: 400,
      code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
      message: `Incompatible binding types: '${params.sourceDefinition.id}.${sourcePort.key}' (${sourcePort.type}) -> '${params.targetDefinition.id}.${targetPort.key}' (${targetPort.type}).`,
      classification: "PERMANENT",
    });
  }
}

export function resolveActionInputBindings(params: {
  targetDefinition: AnyActionDefinition;
  baseInput: Record<string, unknown>;
  bindings: readonly ActionOutputBinding[];
  stepOutputs: ReadonlyMap<
    string,
    { definition: AnyActionDefinition; output: Record<string, unknown> }
  >;
}): Record<string, unknown> {
  const resolved: Record<string, unknown> = { ...params.baseInput };

  for (const binding of params.bindings) {
    const sourceStep = params.stepOutputs.get(binding.sourceStepId);
    if (!sourceStep) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_DEPENDENCY_UNAVAILABLE,
        message: `Binding references missing source step '${binding.sourceStepId}'.`,
        classification: "PERMANENT",
      });
    }

    validateActionBinding({
      sourceDefinition: sourceStep.definition,
      targetDefinition: params.targetDefinition,
      binding,
    });

    if (!(binding.outputKey in sourceStep.output)) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Source step '${binding.sourceStepId}' output is missing field '${binding.outputKey}'.`,
        classification: "PERMANENT",
      });
    }

    const boundValue = sourceStep.output[binding.outputKey];
    const targetPort = params.targetDefinition.inputPorts.find(
      (p) => p.key === binding.targetInputKey,
    );

    if (
      Array.isArray(boundValue) &&
      targetPort?.maxItems !== undefined &&
      boundValue.length > targetPort.maxItems
    ) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Bound list for '${binding.targetInputKey}' exceeds maxItems (${boundValue.length} > ${targetPort.maxItems}).`,
        classification: "PERMANENT",
      });
    }

    if (boundValue === undefined || boundValue === null) {
      if (targetPort?.required) {
        throw new ActionRegistryError({
          statusCode: 400,
          code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
          message: `Required bound input '${binding.targetInputKey}' resolved to empty value.`,
          classification: "PERMANENT",
        });
      }
      continue;
    }

    resolved[binding.targetInputKey] = boundValue;
  }

  return resolved;
}
