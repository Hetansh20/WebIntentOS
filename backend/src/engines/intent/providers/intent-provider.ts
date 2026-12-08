import {
  INTENT_ENTITY_TYPES,
  INTENT_OBJECTIVE_TYPES,
  INTENT_OUTPUT_TYPES,
  type ProviderIntentOutput,
} from "@intentflow/shared";

export type ProviderErrorCategory =
  | "INVALID_API_KEY"
  | "AUTHENTICATION_FAILED"
  | "PERMISSION_DENIED"
  | "INVALID_MODEL"
  | "INVALID_SCHEMA"
  | "INVALID_REQUEST"
  | "RATE_LIMITED"
  | "QUOTA_EXHAUSTED"
  | "PROVIDER_OVERLOAD"
  | "NETWORK_FAILURE"
  | "TIMEOUT"
  | "OUTPUT_INVALID"
  | "SAFETY_BLOCKED"
  | "CONCURRENCY_LIMIT"
  | "UNKNOWN_PROVIDER_FAILURE";

export type RejectedProviderParameter =
  "thinkingConfig" | "responseJsonSchema" | "systemInstruction" | "region" | "unknown";

export type RejectedProviderParameter =
  | "thinkingConfig"
  | "responseJsonSchema"
  | "systemInstruction"
  | "region"
  | "unknown";

export interface ProviderAttemptDiagnostic {
  readonly provider: string;
  readonly requestedModel: string;
  readonly actualModel?: string;
  readonly upstreamStatus?: number;
  readonly errorCategory?: ProviderErrorCategory;
  readonly rejectedParameter?: RejectedProviderParameter;
  readonly retryable?: boolean;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly elapsedMs: number;
  readonly timeoutMs: number;
  readonly correlationId?: string;
  readonly workflowId?: string;
  readonly providerRequestId?: string;
}

export interface IntentProviderRequest {
  readonly systemInstruction: string;
  readonly userObjective: string;
  readonly responseJsonSchema: Record<string, unknown>;
}

export interface IntentProviderOptions {
  readonly timeoutMs: number;
  readonly maxOutputTokens: number;
  readonly maxRetries: number;
  readonly signal?: AbortSignal;
  readonly correlationId?: string;
  readonly workflowId?: string;
  readonly onProviderCall?: () => void;
  readonly onDiagnostic?: (diagnostic: ProviderAttemptDiagnostic) => void;
}

export interface IntentProviderResult {
  readonly providerId: string;
  readonly modelId: string;
  readonly actualModelId?: string;
  readonly attemptCount?: number;
  readonly providerRequestId?: string;
  readonly rawText: string;
  readonly parsed: ProviderIntentOutput;
  readonly finishReason?: string;
  readonly latencyMs: number;
  readonly tokenUsage?: {
    readonly promptTokens?: number;
    readonly outputTokens?: number;
    readonly totalTokens?: number;
  };
}

export interface IntentProvider {
  readonly providerId: string;
  readonly modelId: string;
  interpret(
    request: IntentProviderRequest,
    options: IntentProviderOptions,
  ): Promise<IntentProviderResult>;
}

const DATE_RANGE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind"],
  properties: {
    kind: {
      type: "string",
      enum: [
        "RELATIVE_DAYS",
        "TODAY",
        "YESTERDAY",
        "THIS_WEEK",
        "LAST_WEEK",
        "THIS_MONTH",
        "LAST_MONTH",
        "YEAR_MONTH",
        "EXPLICIT_RANGE",
        "UNSPECIFIED",
      ],
    },
    days: { type: ["integer", "null"] },
    year: { type: ["integer", "null"] },
    month: { type: ["integer", "null"] },
    from: { type: ["string", "null"] },
    to: { type: ["string", "null"] },
    rawExpression: { type: ["string", "null"] },
  },
};

export const PROVIDER_OUTPUT_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: [
    "schemaVersion",
    "objectiveType",
    "entity",
    "subObjectives",
    "parameters",
    "requestedOutputs",
    "missingParameters",
    "ambiguities",
  ],
  properties: {
    schemaVersion: { type: "string", enum: ["1.0"] },
    objectiveType: { type: "string", enum: [...INTENT_OBJECTIVE_TYPES] },
    entity: { type: "string", enum: [...INTENT_ENTITY_TYPES] },
    subObjectives: {
      type: "array",
      items: { type: "string", enum: [...INTENT_OBJECTIVE_TYPES] },
    },
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        searchQuery: { type: ["string", "null"] },
        productSkus: { type: ["array", "null"], items: { type: "string" } },
        productNames: { type: ["array", "null"], items: { type: "string" } },
        categoryNameOrSlug: { type: ["string", "null"] },
        supplierNameOrCode: { type: ["string", "null"] },
        isPremium: { type: ["boolean", "null"] },
        isActive: { type: ["boolean", "null"] },
        status: { type: ["string", "null"] },
        method: { type: ["string", "null"] },
        failureCode: { type: ["string", "null"] },
        amountFilter: {
          type: ["object", "null"],
          additionalProperties: false,
          required: ["operator"],
          properties: {
            operator: { type: "string", enum: ["GT", "GTE", "LT", "LTE", "EQ", "BETWEEN"] },
            amountRaw: { type: ["string", "null"] },
            minAmountRaw: { type: ["string", "null"] },
            maxAmountRaw: { type: ["string", "null"] },
            currency: { type: ["string", "null"] },
          },
        },
        dateRange: { anyOf: [DATE_RANGE_JSON_SCHEMA, { type: "null" }] },
        comparisonPeriodA: { anyOf: [DATE_RANGE_JSON_SCHEMA, { type: "null" }] },
        comparisonPeriodB: { anyOf: [DATE_RANGE_JSON_SCHEMA, { type: "null" }] },
        priceAdjustment: {
          type: ["object", "null"],
          additionalProperties: false,
          required: ["operation"],
          properties: {
            operation: {
              type: "string",
              enum: ["PERCENTAGE_INCREASE", "PERCENTAGE_DECREASE", "EXPLICIT_PRICE", "UNSPECIFIED"],
            },
            valueRaw: { type: ["string", "null"] },
          },
        },
        stockFilter: {
          type: ["object", "null"],
          additionalProperties: false,
          required: ["operator"],
          properties: {
            operator: { type: "string", enum: ["LT", "LTE", "EQ"] },
            threshold: { type: ["number", "null"] },
            targetStock: { type: ["number", "null"] },
            operation: { type: ["string", "null"], enum: ["TARGET_STOCK", "ADD_STOCK", null] },
          },
        },
        topLimit: { type: ["integer", "null"] },
        reportType: {
          type: ["string", "null"],
          enum: [
            "FAILED_PAYMENTS",
            "INVENTORY_REPLENISHMENT",
            "SALES_SUMMARY",
            "UNSPECIFIED",
            null,
          ],
        },
        reportFormat: {
          type: ["string", "null"],
          enum: ["CSV", "PDF", "JSON", "UNSPECIFIED", null],
        },
        reportId: { type: ["string", "null"] },
        groupBySupplier: { type: ["boolean", "null"] },
      },
    },
    requestedOutputs: {
      type: "array",
      items: { type: "string", enum: [...INTENT_OUTPUT_TYPES] },
    },
    missingParameters: { type: "array", items: { type: "string" } },
    ambiguities: { type: "array", items: { type: "string" } },
    unsupportedReason: { type: ["string", "null"] },
    suggestedAlternative: { type: ["string", "null"] },
  },
};
