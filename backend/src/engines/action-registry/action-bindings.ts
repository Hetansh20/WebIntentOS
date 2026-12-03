import {
  ACTION_ERROR_CODES,
  type ActionInputPort,
  type ActionOutputBinding,
  type ActionPortType,
  type PublicActionMetadata,
} from "@intentflow/shared";
import { ActionRegistryError } from "./action-registry.errors.js";

const DANGEROUS_PROPERTY_NAMES = new Set(["__proto__", "constructor", "prototype"]);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const COMPATIBLE_PORT_MATRIX: Record<ActionPortType, ReadonlySet<ActionPortType>> = {
  PRODUCT_ID: new Set(["PRODUCT_ID"]),
  PRODUCT_ID_LIST: new Set(["PRODUCT_ID_LIST"]),
  SUPPLIER_ID: new Set(["SUPPLIER_ID"]),
  SUPPLIER_ID_LIST: new Set(["SUPPLIER_ID_LIST"]),
  CATEGORY_ID: new Set(["CATEGORY_ID"]),
  ORDER_ID: new Set(["ORDER_ID"]),
  ORDER_ID_LIST: new Set(["ORDER_ID_LIST"]),
  PAYMENT_ID: new Set(["PAYMENT_ID"]),
  PAYMENT_ID_LIST: new Set(["PAYMENT_ID_LIST"]),
  CONFIRMATION_ID: new Set(["CONFIRMATION_ID"]),
  REPORT_ID: new Set(["REPORT_ID"]),
  REPORT_ARTIFACT: new Set(["REPORT_ARTIFACT", "REPORT_ID"]),
  PRODUCT_FILTER: new Set(["PRODUCT_FILTER"]),
  INVENTORY_FILTER: new Set(["INVENTORY_FILTER"]),
  SUPPLIER_FILTER: new Set(["SUPPLIER_FILTER"]),
  ORDER_FILTER: new Set(["ORDER_FILTER"]),
  PAYMENT_FILTER: new Set(["PAYMENT_FILTER", "REPORT_FILTER"]),
  REPLENISHMENT_FILTER: new Set(["REPLENISHMENT_FILTER", "REPORT_FILTER"]),
  SALES_FILTER: new Set(["SALES_FILTER", "REPORT_FILTER"]),
  REPORT_FILTER: new Set(["REPORT_FILTER"]),
  PRODUCT_COMPARISON_RESULT: new Set(["PRODUCT_COMPARISON_RESULT"]),
  REPLENISHMENT_RESULT: new Set(["REPLENISHMENT_RESULT"]),
  SUPPLIER_RESOLUTION_RESULT: new Set(["SUPPLIER_RESOLUTION_RESULT"]),
  PAYMENT_ANALYSIS_SUMMARY: new Set(["PAYMENT_ANALYSIS_SUMMARY"]),
  SALES_SUMMARY_RESULT: new Set(["SALES_SUMMARY_RESULT"]),
  SALES_COMPARISON_RESULT: new Set(["SALES_COMPARISON_RESULT"]),
  MUTATION_PREVIEW_RESULT: new Set(["MUTATION_PREVIEW_RESULT"]),
  MUTATION_EXECUTED_RESULT: new Set(["MUTATION_EXECUTED_RESULT"]),
  PRICE_ADJUSTMENT_REQUEST: new Set(["PRICE_ADJUSTMENT_REQUEST"]),
  PURCHASE_ORDER_DRAFT_REQUEST: new Set(["PURCHASE_ORDER_DRAFT_REQUEST"]),
  REPORT_TYPE: new Set(["REPORT_TYPE"]),
  REPORT_FORMAT: new Set(["REPORT_FORMAT"]),
  ACTION_EXECUTION_MODE: new Set(["ACTION_EXECUTION_MODE"]),
  STRING: new Set(["STRING"]),
  NUMBER: new Set(["NUMBER"]),
  BOOLEAN: new Set(["BOOLEAN"]),
  DATE_WINDOW: new Set(["DATE_WINDOW"]),
};

function assertSafePropertyName(name: string, label: string): void {
  if (!name || DANGEROUS_PROPERTY_NAMES.has(name) || name.includes(".")) {
    throw new ActionRegistryError({
      statusCode: 400,
      code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
      message: `Unsafe ${label} property name '${name}' rejected.`,
      classification: "PERMANENT",
    });
  }
}

export function arePortTypesCompatible(
  sourceType: ActionPortType,
  targetType: ActionPortType,
): boolean {
  return COMPATIBLE_PORT_MATRIX[sourceType]?.has(targetType) ?? false;
}

export function validateActionBinding(params: {
  sourceMetadata: PublicActionMetadata;
  targetMetadata: PublicActionMetadata;
  binding: ActionOutputBinding;
}): void {
  assertSafePropertyName(params.binding.outputKey, "outputKey");
  assertSafePropertyName(params.binding.targetInputKey, "targetInputKey");

  const sourcePort = params.sourceMetadata.outputPorts.find(
    (p) => p.key === params.binding.outputKey,
  );
  if (!sourcePort) {
    throw new ActionRegistryError({
      statusCode: 400,
      code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
      message: `Source action '${params.sourceMetadata.id}' does not expose output port '${params.binding.outputKey}'.`,
      classification: "PERMANENT",
    });
  }

  const targetPort = params.targetMetadata.inputPorts.find(
    (p) => p.key === params.binding.targetInputKey,
  );
  if (!targetPort) {
    throw new ActionRegistryError({
      statusCode: 400,
      code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
      message: `Target action '${params.targetMetadata.id}' does not accept input port '${params.binding.targetInputKey}'.`,
      classification: "PERMANENT",
    });
  }

  if (!arePortTypesCompatible(sourcePort.type, targetPort.type)) {
    throw new ActionRegistryError({
      statusCode: 400,
      code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
      message: `Incompatible binding types: '${params.sourceMetadata.id}.${sourcePort.key}' (${sourcePort.type}) -> '${params.targetMetadata.id}.${targetPort.key}' (${targetPort.type}).`,
      classification: "PERMANENT",
    });
  }
}

function validateRuntimePortValue(port: ActionInputPort, value: unknown): void {
  if (port.type.endsWith("_ID_LIST")) {
    if (!Array.isArray(value)) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Bound input '${port.key}' (${port.type}) must be an array.`,
        classification: "PERMANENT",
      });
    }
    if (port.minItems !== undefined && value.length < port.minItems) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Bound list for '${port.key}' has fewer items than minItems (${value.length} < ${port.minItems}).`,
        classification: "PERMANENT",
      });
    }
    if (port.maxItems !== undefined && value.length > port.maxItems) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Bound list for '${port.key}' exceeds maxItems (${value.length} > ${port.maxItems}).`,
        classification: "PERMANENT",
      });
    }
    for (const item of value) {
      if (typeof item !== "string" || !UUID_REGEX.test(item)) {
        throw new ActionRegistryError({
          statusCode: 400,
          code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
          message: `Bound list '${port.key}' contains invalid UUID element.`,
          classification: "PERMANENT",
        });
      }
    }
  } else if (port.type.endsWith("_ID")) {
    if (typeof value !== "string" || !UUID_REGEX.test(value)) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Bound input '${port.key}' (${port.type}) must be a valid UUID.`,
        classification: "PERMANENT",
      });
    }
  } else if (port.type.endsWith("_FILTER") || port.type.endsWith("_REQUEST")) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Bound input '${port.key}' (${port.type}) must be a plain object.`,
        classification: "PERMANENT",
      });
    }
  }

  if (port.enumValues && (typeof value !== "string" || !port.enumValues.includes(value))) {
    throw new ActionRegistryError({
      statusCode: 400,
      code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
      message: `Bound input '${port.key}' value is not in allowed enumValues.`,
      classification: "PERMANENT",
    });
  }
}

export function resolveActionInputBindings(params: {
  targetMetadata: PublicActionMetadata;
  baseInput: Record<string, unknown>;
  bindings: readonly ActionOutputBinding[];
  stepOutputs: ReadonlyMap<
    string,
    { metadata: PublicActionMetadata; output: Record<string, unknown> }
  >;
  validateResolvedTargetInput?: (resolvedInput: Record<string, unknown>) => unknown;
}): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params.baseInput)) {
    assertSafePropertyName(k, "baseInput");
    resolved[k] = v;
  }

  const seenTargetKeys = new Set<string>();

  for (const binding of params.bindings) {
    assertSafePropertyName(binding.outputKey, "outputKey");
    assertSafePropertyName(binding.targetInputKey, "targetInputKey");

    if (seenTargetKeys.has(binding.targetInputKey)) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Duplicate binding targeting input port '${binding.targetInputKey}' rejected.`,
        classification: "PERMANENT",
      });
    }
    seenTargetKeys.add(binding.targetInputKey);

    if (
      Object.prototype.hasOwnProperty.call(params.baseInput, binding.targetInputKey) &&
      params.baseInput[binding.targetInputKey] !== undefined
    ) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Binding for '${binding.targetInputKey}' conflicts with explicitly supplied baseInput value.`,
        classification: "PERMANENT",
      });
    }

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
      sourceMetadata: sourceStep.metadata,
      targetMetadata: params.targetMetadata,
      binding,
    });

    if (!Object.prototype.hasOwnProperty.call(sourceStep.output, binding.outputKey)) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Source step '${binding.sourceStepId}' output is missing own field '${binding.outputKey}'.`,
        classification: "PERMANENT",
      });
    }

    const boundValue = sourceStep.output[binding.outputKey];
    const targetPort = params.targetMetadata.inputPorts.find(
      (p) => p.key === binding.targetInputKey,
    )!;

    if (boundValue === undefined || boundValue === null) {
      if (targetPort.required) {
        throw new ActionRegistryError({
          statusCode: 400,
          code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
          message: `Required bound input '${binding.targetInputKey}' resolved to empty value.`,
          classification: "PERMANENT",
        });
      }
      continue;
    }

    validateRuntimePortValue(targetPort, boundValue);
    resolved[binding.targetInputKey] = boundValue;
  }

  if (params.validateResolvedTargetInput) {
    return params.validateResolvedTargetInput(resolved) as Record<string, unknown>;
  }

  return resolved;
}
