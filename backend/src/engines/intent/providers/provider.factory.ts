import { INTENT_ERROR_CODES } from "@intentflow/shared";
import type { AiEnvConfig } from "../../../config/env.js";
import { IntentEngineError } from "../intent.errors.js";
import { GeminiIntentProvider } from "./gemini.provider.js";
import type { IntentProvider } from "./intent-provider.js";

export class DisabledIntentProvider implements IntentProvider {
  public readonly providerId: string;
  public readonly modelId: string;
  private readonly reasonCode:
    typeof INTENT_ERROR_CODES.AI_DISABLED | typeof INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED;
  private readonly reasonMessage: string;

  constructor(params: {
    providerId: string;
    modelId: string;
    reasonCode:
      typeof INTENT_ERROR_CODES.AI_DISABLED | typeof INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED;
    reasonMessage: string;
  }) {
    this.providerId = params.providerId;
    this.modelId = params.modelId;
    this.reasonCode = params.reasonCode;
    this.reasonMessage = params.reasonMessage;
  }

  async interpret(): Promise<never> {
    throw new IntentEngineError({
      statusCode: 503,
      code: this.reasonCode,
      message: this.reasonMessage,
      classification: "CONFIGURATION",
    });
  }
}

export function createIntentProviderFromEnv(config: AiEnvConfig): IntentProvider {
  if (!config.aiEnabled) {
    return new DisabledIntentProvider({
      providerId: config.aiProvider,
      modelId: config.geminiModel,
      reasonCode: INTENT_ERROR_CODES.AI_DISABLED,
      reasonMessage:
        "AI intent interpretation is currently disabled (AI_ENABLED=false). Conventional workflows remain available.",
    });
  }

  if (!config.geminiApiKey) {
    return new DisabledIntentProvider({
      providerId: config.aiProvider,
      modelId: config.geminiModel,
      reasonCode: INTENT_ERROR_CODES.AI_PROVIDER_NOT_CONFIGURED,
      reasonMessage: "GEMINI_API_KEY is not configured on the backend.",
    });
  }

  return new GeminiIntentProvider({
    apiKey: config.geminiApiKey,
    modelId: config.geminiModel,
  });
}
