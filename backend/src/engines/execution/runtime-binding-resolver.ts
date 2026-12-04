import {
  EXECUTION_ERROR_CODES,
  trustedRuntimeOutputEnvelopeSchema,
  type PlanStep,
  type TrustedRuntimeOutputEnvelope,
} from "@intentflow/shared";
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

export interface RuntimeBindingContext {
  readonly workflowId: string;
  readonly executionId: string;
  readonly planHash: string;
  readonly planVersion: number;
  readonly trustedOutputs: ReadonlyMap<string, TrustedRuntimeOutputEnvelope>;
  readonly stepStatuses: ReadonlyMap<string, string>;
}

export function resolveStepRuntimeInput(params: {
  step: PlanStep;
  context: RuntimeBindingContext;
  registry: ActionRegistry;
}): Record<string, unknown> {
  const { step, context, registry } = params;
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

    // 1. Verify producing step succeeded
    const sourceStatus = context.stepStatuses.get(binding.sourceStepId);
    const envelopeRaw = context.trustedOutputs.get(binding.sourceStepId);
    if (!envelopeRaw || (sourceStatus && sourceStatus !== "SUCCEEDED")) {
      throw new ExecutionError({
        statusCode: 409,
        code: EXECUTION_ERROR_CODES.EXECUTION_PROVENANCE_INVALID,
        message: `Required upstream step '${binding.sourceStepId}' has not succeeded with a trusted output envelope for '${step.stepId}.${binding.targetInput}'.`,
        classification: "CONFLICT",
        outcome: "NOT_EXECUTED",
      });
    }

    const parsedEnvelope = trustedRuntimeOutputEnvelopeSchema.safeParse(envelopeRaw);
    if (!parsedEnvelope.success) {
      throw new ExecutionError({
        statusCode: 500,
        code: EXECUTION_ERROR_CODES.EXECUTION_PROVENANCE_INVALID,
        message: `Upstream step '${binding.sourceStepId}' output envelope failed provenance schema validation.`,
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }
    const envelope = parsedEnvelope.data;

    // 2. Verify actual workflow, execution, plan, step, and action identity
    if (
      envelope.workflowId !== context.workflowId ||
      envelope.executionId !== context.executionId ||
      envelope.planHash !== context.planHash ||
      envelope.planVersion !== context.planVersion ||
      envelope.logicalStepId !== binding.sourceStepId ||
      envelope.actionId !== binding.sourceActionId
    ) {
      throw new ExecutionError({
        statusCode: 409,
        code: EXECUTION_ERROR_CODES.EXECUTION_PROVENANCE_INVALID,
        message: `Upstream output provenance mismatch on '${binding.sourceStepId}' (cross-workflow, cross-execution, or stale plan output rejected).`,
        classification: "CONFLICT",
        outcome: "NOT_EXECUTED",
      });
    }

    // 3. Validate source action output schema against ActionRegistry
    try {
      registry.validateOutput(envelope.actionId, envelope.validatedOutput);
    } catch {
      throw new ExecutionError({
        statusCode: 500,
        code: EXECUTION_ERROR_CODES.EXECUTION_PROVENANCE_INVALID,
        message: `Upstream output from '${envelope.actionId}' failed ActionRegistry output schema validation.`,
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

    // 4. Verify actual source output port and own property
    const sourceMeta = registry.getPublicMetadata(envelope.actionId);
    if (sourceMeta.version !== envelope.actionVersion) {
      throw new ExecutionError({
        statusCode: 409,
        code: EXECUTION_ERROR_CODES.EXECUTION_REGISTRY_DRIFT,
        message: `Upstream action '${envelope.actionId}' version '${envelope.actionVersion}' mismatches registry '${sourceMeta.version}'.`,
        classification: "CONFLICT",
        outcome: "NOT_EXECUTED",
      });
    }

    if (!Object.prototype.hasOwnProperty.call(envelope.validatedOutput, binding.sourceOutput)) {
      throw new ExecutionError({
        statusCode: 500,
        code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
        message: `Upstream step '${binding.sourceStepId}' output does not contain '${binding.sourceOutput}'.`,
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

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

    // 5. Verify target port compatibility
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

    // 6. Verify canonical scope, cardinality, and completeness from producing step envelope
    if (envelope.scopeId !== step.scopeId || envelope.scopeId !== binding.scopeId) {
      throw new ExecutionError({
        statusCode: 409,
        code: EXECUTION_ERROR_CODES.EXECUTION_PROVENANCE_INVALID,
        message: `Canonical scope mismatch between producing step '${envelope.scopeId}' and consuming step '${step.scopeId}'.`,
        classification: "CONFLICT",
        outcome: "NOT_EXECUTED",
      });
    }

    const boundValue = envelope.validatedOutput[binding.sourceOutput];
    if (boundValue === undefined || boundValue === null) {
      throw new ExecutionError({
        statusCode: 422,
        code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
        message: `Resolved binding '${binding.sourceStepId}.${binding.sourceOutput}' was null/undefined.`,
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

    if (
      envelope.completeness === "INCOMPLETE_OR_UNKNOWN" &&
      (step.sideEffect === "BUSINESS_MUTATION" ||
        targetPort.type === "CONFIRMATION_ID" ||
        (targetPort.type === "PRODUCT_ID_LIST" &&
          targetPort.minItems !== undefined &&
          targetPort.minItems >= 2))
    ) {
      throw new ExecutionError({
        statusCode: 422,
        code: EXECUTION_ERROR_CODES.EXECUTION_PROVENANCE_INVALID,
        message: `Unverified output completeness '${envelope.completeness}' cannot satisfy '${step.actionId}.${binding.targetInput}'.`,
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

    if (Array.isArray(boundValue)) {
      if (targetPort.minItems !== undefined && boundValue.length < targetPort.minItems) {
        throw new ExecutionError({
          statusCode: 422,
          code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
          message: `Bound list for '${binding.targetInput}' violates minItems (${boundValue.length} < ${targetPort.minItems}).`,
          classification: "PERMANENT",
          outcome: "NOT_EXECUTED",
        });
      }
      if (targetPort.maxItems !== undefined && boundValue.length > targetPort.maxItems) {
        throw new ExecutionError({
          statusCode: 422,
          code: EXECUTION_ERROR_CODES.EXECUTION_BINDING_FAILED,
          message: `Bound list for '${binding.targetInput}' violates maxItems (${boundValue.length} > ${targetPort.maxItems}).`,
          classification: "PERMANENT",
          outcome: "NOT_EXECUTED",
        });
      }
      if (
        envelope.completeness === "BOUNDED_PAGE" &&
        (step.sideEffect === "BUSINESS_MUTATION" ||
          (targetPort.minItems !== undefined && targetPort.minItems >= 2))
      ) {
        throw new ExecutionError({
          statusCode: 422,
          code: EXECUTION_ERROR_CODES.EXECUTION_PROVENANCE_INVALID,
          message: `Cannot bind BOUNDED_PAGE output into '${step.stepId}' (${step.actionId}).`,
          classification: "PERMANENT",
          outcome: "NOT_EXECUTED",
        });
      }
    }

    // 7. Resolve only the authoritative binding
    let finalBoundValue = boundValue;
    if (
      targetPort.type === "CONFIRMATION_ID" &&
      boundValue !== null &&
      typeof boundValue === "object" &&
      !Array.isArray(boundValue) &&
      typeof (boundValue as Record<string, unknown>).confirmationId === "string"
    ) {
      finalBoundValue = (boundValue as Record<string, unknown>).confirmationId as string;
    }
    resolved[binding.targetInput] = finalBoundValue;
  }

  // 8. Validate the complete resulting action input
  const plainInput = { ...resolved };
  registry.validateInput(step.actionId, plainInput);
  return plainInput;
}
