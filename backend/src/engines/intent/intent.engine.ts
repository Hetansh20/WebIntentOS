import {
  INTENT_ERROR_CODES,
  providerIntentOutputSchema,
  type ClarificationQuestion,
  type IntentInterpretationStatus,
  type IntentProviderMeta,
  type NormalizedIntent,
} from "@intentflow/shared";
import { ActionRegistryError } from "../action-registry/action-registry.errors.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import type { AiEnvConfig } from "../../config/env.js";
import { toBusinessAuthorizationContext } from "../action-registry/action-context.js";
import type {
  ActionExecutionContext,
  ExecutionContextResolver,
} from "../action-registry/action.types.js";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import { IntentEntityResolver } from "./entity-resolver.js";
import { IntentEngineError } from "./intent.errors.js";
import { validateAndNormalizeIntent } from "./intent.validator.js";
import {
  buildIntentSystemInstruction,
  INTENT_PROMPT_VERSION,
} from "./prompts/intent-interpreter.v1.js";
import { PROVIDER_OUTPUT_JSON_SCHEMA, type IntentProvider } from "./providers/intent-provider.js";
import {
  captureReferenceInstant,
  SystemReferenceClock,
  type CapturedReferenceInstant,
  type ReferenceClock,
} from "./reference-clock.js";
import type { BusinessServicesBundle } from "../../modules/business.wiring.js";

export interface InterpretObjectiveResult {
  authorizationActor: AuthenticatedUser;
  interpretationStatus: IntentInterpretationStatus;
  intent: NormalizedIntent | null;
  clarifications: ClarificationQuestion[];
  unsupportedReason?: string | null;
  suggestedAlternative?: string | null;
  referenceInstant: CapturedReferenceInstant;
  providerMeta: IntentProviderMeta;
}

export class IntentEngine {
  private readonly registry: ActionRegistry;
  private readonly permissionEngine: PermissionEngine;
  private readonly executionContextResolver: ExecutionContextResolver;
  private readonly entityResolver: IntentEntityResolver;
  private readonly provider: IntentProvider;
  private readonly aiConfig: AiEnvConfig;
  private readonly clock: ReferenceClock;

  constructor(params: {
    registry: ActionRegistry;
    permissionEngine: PermissionEngine;
    executionContextResolver: ExecutionContextResolver;
    services: BusinessServicesBundle;
    provider: IntentProvider;
    aiConfig: AiEnvConfig;
    clock?: ReferenceClock;
  }) {
    this.registry = params.registry;
    this.permissionEngine = params.permissionEngine;
    this.executionContextResolver = params.executionContextResolver;
    this.entityResolver = new IntentEntityResolver(params.services, params.permissionEngine);
    this.provider = params.provider;
    this.aiConfig = params.aiConfig;
    this.clock = params.clock ?? new SystemReferenceClock();
  }

  async resolveAuthorizedContext(ctx: ActionExecutionContext): Promise<ActionExecutionContext> {
    let trusted: ActionExecutionContext;
    try {
      trusted = await this.executionContextResolver.resolveExecutionContext(ctx);
    } catch (error) {
      throw new IntentEngineError({
        statusCode: error instanceof ActionRegistryError ? error.statusCode : 503,
        code: INTENT_ERROR_CODES.INTENT_PERMISSION_DENIED,
        message: "Current session authorization could not be established.",
        classification: "AUTHORIZATION",
      });
    }
    if (!this.permissionEngine.evaluatePermissions(trusted.actor, ["workflows:create"]).allowed) {
      throw new IntentEngineError({
        statusCode: 403,
        code: INTENT_ERROR_CODES.INTENT_PERMISSION_DENIED,
        message: "Current account lacks permission to interpret objectives.",
        classification: "AUTHORIZATION",
      });
    }
    return trusted;
  }

  async interpretObjective(params: {
    rawObjective: string;
    workflowId: string;
    ctx: ActionExecutionContext;
  }): Promise<InterpretObjectiveResult> {
    const trimmed = params.rawObjective.trim();
    if (trimmed.length < 3 || trimmed.length > this.aiConfig.aiMaxInputChars) {
      throw new IntentEngineError({
        statusCode: 400,
        code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
        message: `Objective length must be between 3 and ${this.aiConfig.aiMaxInputChars} characters.`,
        classification: "VALIDATION",
      });
    }

    const resolvedCtx = await this.resolveAuthorizedContext(params.ctx);

    // 3. Capture SINGLE reference instant for the entire interpretation (IF-025)
    const referenceInstant = captureReferenceInstant(this.clock);

    // 4. Load AI-safe catalogue projection (no handlers, no secrets, no raw business rows)
    const catalogue = this.registry.getAiSafeCatalogueForActor(resolvedCtx.actor, {
      includeUnavailable: true,
    });

    // 5. Build versioned trusted system instruction separately from untrusted user text
    const systemInstruction = buildIntentSystemInstruction({
      referenceTimestampIso: referenceInstant.iso,
      businessTimezone: referenceInstant.timezone,
      catalogue,
    });

    // 6. Invoke AI provider
    const providerResult = await this.provider.interpret(
      {
        systemInstruction,
        userObjective: trimmed,
        responseJsonSchema: PROVIDER_OUTPUT_JSON_SCHEMA,
      },
      {
        timeoutMs: this.aiConfig.aiRequestTimeoutMs,
        maxOutputTokens: this.aiConfig.aiMaxOutputTokens,
        maxRetries: this.aiConfig.aiMaxRetries,
        signal: resolvedCtx.signal,
        correlationId: resolvedCtx.correlationId,
        workflowId: params.workflowId,
      },
    );

    // 7. Deterministic validation, normalization, entity resolution & authorization
    const freshCtx = await this.resolveAuthorizedContext(params.ctx);
    const parsed = providerIntentOutputSchema.safeParse(providerResult.parsed);
    if (!parsed.success) {
      throw new IntentEngineError({
        statusCode: 502,
        code: INTENT_ERROR_CODES.AI_RESPONSE_INVALID,
        message: "Provider response failed the intent schema.",
        classification: "PERMANENT",
      });
    }
    const validation = await validateAndNormalizeIntent({
      providerOutput: parsed.data,
      referenceInstant,
      actor: freshCtx.actor,
      businessCtx: toBusinessAuthorizationContext(freshCtx),
      workflowId: params.workflowId,
      registry: this.registry,
      permissionEngine: this.permissionEngine,
      entityResolver: this.entityResolver,
      promptVersion: INTENT_PROMPT_VERSION,
      providerId: providerResult.providerId,
      modelId: providerResult.modelId,
    });

    return {
      authorizationActor: freshCtx.actor,
      interpretationStatus: validation.interpretationStatus,
      intent: validation.intent,
      clarifications: validation.clarifications,
      unsupportedReason: validation.unsupportedReason,
      suggestedAlternative: validation.suggestedAlternative,
      referenceInstant,
      providerMeta: {
        providerId: providerResult.providerId,
        modelId: providerResult.modelId,
        promptVersion: INTENT_PROMPT_VERSION,
        latencyMs: providerResult.latencyMs,
        ...(providerResult.tokenUsage ? { tokenUsage: providerResult.tokenUsage } : {}),
      },
    };
  }
}
