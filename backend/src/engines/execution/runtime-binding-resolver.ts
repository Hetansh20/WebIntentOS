import { EXECUTION_ERROR_CODES, type PlanStep } from "@intentflow/shared";
import { arePortTypesCompatible } from "../action-registry/action-bindings.js";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import { ExecutionError } from "./execution.errors.js";

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function assertSafeKey(key: string, label: string): void {
  if (!key || DANGEROUS_KEYS.has(key) || key.includes(".")) {
    throw new ExecutionError({
      statusCode: 400,
      code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
      message: `Unsafe ${label} key '${key}' rejected during runtime binding.`,
      classification: "PERMANENT",
      outcome: "NOT_EXECUTED",
    });
  }
}

export function resolveStepRuntimeInput(params: {
  step: PlanStep;
  completedStepOutputs: ReadonlyMap<string, Record<string, unknown>>;
  registry: ActionRegistry;
}): Record<string, unknown> {
  const { step, completedStepOutputs, registry } = params;
  const resolved: Record<string, unknown> = Object.create(null) as Record<string, unknown>;

  for (const [k, v] of Object.entries(step.concreteInput)) {
    assertSafeKey(k, "concreteInput");
    resolved[k] = v;
  }

  const targetMeta = registry.getPublicMetadata(step.actionId);

  for (const binding of step.symbolicBindings) {
    assertSafeKey(binding.targetInput, "targetInput");
    assertSafeKey(binding.sourceOutput, "sourceOutput");

    if (Object.prototype.hasOwnProperty.call(resolved, binding.targetInput)) {
      throw new ExecutionError({
        statusCode: 400,
        code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
        message: `Conflicting concrete and symbolic binding for '${binding.targetInput}' on step '${step.stepId}'.`,
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

    const sourceOutputObj = completedStepOutputs.get(binding.sourceStepId);
    if (!sourceOutputObj) {
      throw new ExecutionError({
        statusCode: 409,
        code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
        message: `Required upstream step '${binding.sourceStepId}' output is not available for '${step.stepId}.${binding.targetInput}'.`,
        classification: "CONFLICT",
        outcome: "NOT_EXECUTED",
      });
    }

    if (!Object.prototype.hasOwnProperty.call(sourceOutputObj, binding.sourceOutput)) {
      throw new ExecutionError({
        statusCode: 500,
        code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
        message: `Upstream step '${binding.sourceStepId}' output does not contain '${binding.sourceOutput}'.`,
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

    const sourceMeta = registry.getPublicMetadata(binding.sourceActionId);
    const sourcePort = sourceMeta.outputPorts.find((p) => p.key === binding.sourceOutput);
    const targetPort = targetMeta.inputPorts.find((p) => p.key === binding.targetInput);
    if (!sourcePort || !targetPort) {
      throw new ExecutionError({
        statusCode: 400,
        code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
        message: `Missing action port metadata for binding '${binding.sourceStepId}.${binding.sourceOutput}' -> '${step.stepId}.${binding.targetInput}'.`,
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

    const compatible =
      arePortTypesCompatible(sourcePort.type, targetPort.type) ||
      (targetPort.type === "CONFIRMATION_ID" && sourcePort.type === "MUTATION_PREVIEW_RESULT");
    if (!compatible || targetPort.type !== binding.portType) {
      throw new ExecutionError({
        statusCode: 400,
        code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
        message: `Incompatible runtime binding port '${sourcePort.type}' -> '${targetPort.type}'.`,
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

    const boundValue = sourceOutputObj[binding.sourceOutput];
    if (boundValue === undefined || boundValue === null) {
      throw new ExecutionError({
        statusCode: 422,
        code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
        message: `Resolved binding '${binding.sourceStepId}.${binding.sourceOutput}' was null/undefined.`,
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

    resolved[binding.targetInput] = boundValue;
  }

  // Convert null-prototype object to plain object and validate against ActionRegistry Zod schema
  const plainInput = { ...resolved };
  registry.validateInput(step.actionId, plainInput);
  return plainInput;
}
