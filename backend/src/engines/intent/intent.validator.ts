import crypto from "node:crypto";
import {
  INTENT_ERROR_CODES,
  normalizedIntentSchema,
  type ClarificationQuestion,
  type IntentInterpretationStatus,
  type NormalizedIntent,
  type ProviderIntentOutput,
  type ResolvedDateInterval,
} from "@intentflow/shared";
import type { BusinessAuthorizationContext } from "../../business/authorization-context.js";
import { buildCanonicalScope } from "../action-registry/action-scope.js";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import {
  buildAmbiguousOperationClarification,
  buildEntitySelectionClarification,
  buildMissingParameterClarification,
} from "./clarification.service.js";
import { IntentEntityResolver } from "./entity-resolver.js";
import { describeObjectives, incompatibleScope } from "./objective-contracts.js";
import { evaluateIntentPermissions } from "./intent-policy.js";
import { IntentEngineError } from "./intent.errors.js";
import {
  normalizeDateRangeWithClock,
  normalizeInrMoneyExpression,
  normalizePercentageValue,
} from "./intent.normalizer.js";
import type { CapturedReferenceInstant } from "./reference-clock.js";

export interface IntentValidationOutcome {
  interpretationStatus: IntentInterpretationStatus;
  intent: NormalizedIntent | null;
  clarifications: ClarificationQuestion[];
  unsupportedReason?: string | null;
  suggestedAlternative?: string | null;
}

export async function validateAndNormalizeIntent(params: {
  providerOutput: ProviderIntentOutput;
  referenceInstant: CapturedReferenceInstant;
  actor: AuthenticatedUser;
  businessCtx: BusinessAuthorizationContext;
  workflowId: string;
  registry: ActionRegistry;
  permissionEngine: PermissionEngine;
  entityResolver: IntentEntityResolver;
  promptVersion: string;
  providerId: string;
  modelId: string;
}): Promise<IntentValidationOutcome> {
  const { providerOutput, referenceInstant } = params;
  const p = providerOutput.parameters;

  // 1. Explicit unsupported objective or unsupported report format (e.g. PDF)
  if (providerOutput.objectiveType === "UNSUPPORTED") {
    return {
      interpretationStatus: "UNSUPPORTED",
      intent: null,
      clarifications: [],
      unsupportedReason:
        providerOutput.unsupportedReason ??
        "This request falls outside IntentFlow's supported business capabilities.",
      suggestedAlternative: providerOutput.suggestedAlternative ?? null,
    };
  }

  if (p.reportFormat === "PDF" || p.reportFormat === "JSON") {
    return {
      interpretationStatus: "UNSUPPORTED",
      intent: null,
      clarifications: [],
      unsupportedReason: `Report format '${p.reportFormat}' is not supported. Only CSV reports are supported.`,
      suggestedAlternative: "Generate a CSV report instead.",
    };
  }

  // 2. Permission check BEFORE resolving restricted entities so unauthorized actors never leak records
  const policy = evaluateIntentPermissions({
    registry: params.registry,
    permissionEngine: params.permissionEngine,
    actor: params.actor,
    objectiveType: providerOutput.objectiveType,
    subObjectives: providerOutput.subObjectives,
    requestedOutputs: providerOutput.requestedOutputs,
    parameters: p,
  });

  if (
    providerOutput.objectiveType !== "AMBIGUOUS" &&
    policy.candidateActionIds.length > 0 &&
    !policy.allowed
  ) {
    return {
      interpretationStatus: "PERMISSION_DENIED",
      intent: null,
      clarifications: [],
      unsupportedReason: `Actor lacks required permission(s): ${policy.missingPermissions.join(", ")}.`,
    };
  }

  const clarifications: ClarificationQuestion[] = [];
  const { goals, generates, exportsArtifact, source } = describeObjectives(providerOutput);
  function ask(field: string, message: string) {
    clarifications.push(buildMissingParameterClarification({ id: field, field, message }));
  }
  const denied: IntentValidationOutcome = {
    interpretationStatus: "PERMISSION_DENIED",
    intent: null,
    clarifications: [],
    unsupportedReason: "Access to the referenced records is denied.",
  };
  if (providerOutput.objectiveType !== "AMBIGUOUS") {
    const conflict = incompatibleScope(providerOutput);
    if (conflict)
      return {
        interpretationStatus: "NEEDS_CLARIFICATION",
        intent: null,
        clarifications: [
          { id: "scope", field: "scope", kind: "UNSUPPORTED_COMBINATION", message: conflict },
        ],
      };
  } else {
    return {
      interpretationStatus: "NEEDS_CLARIFICATION",
      intent: null,
      clarifications: [
        buildAmbiguousOperationClarification({
          id: "objective",
          field: "objective",
          message: "Please clarify the requested operation.",
        }),
      ],
    };
  }
  if (exportsArtifact && !generates && !p.reportId)
    ask("reportId", "Specify the existing report ID.");
  if (p.stockFilter && p.stockFilter.threshold == null)
    ask("threshold", "Specify the available-stock threshold.");
  if (
    p.stockFilter?.threshold != null &&
    (!Number.isInteger(p.stockFilter.threshold) ||
      p.stockFilter.threshold < 0 ||
      p.stockFilter.threshold > 100000)
  ) {
    throw new IntentEngineError({
      statusCode: 400,
      code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
      message: "Threshold must be a whole number between 0 and 100000.",
      classification: "VALIDATION",
    });
  }

  // 3. Monetary normalization
  let normalizedMoneyFilter: NormalizedIntent["normalizedMoneyFilter"] = null;
  if (p.amountFilter) {
    if (p.amountFilter.operator === "BETWEEN") {
      if (!p.amountFilter.minAmountRaw || !p.amountFilter.maxAmountRaw) {
        clarifications.push(
          buildMissingParameterClarification({
            id: "amount-range",
            field: "amountFilter",
            message: "Please provide both minimum and maximum INR amounts for the range.",
          }),
        );
      } else {
        const minRes = normalizeInrMoneyExpression(
          p.amountFilter.minAmountRaw,
          p.amountFilter.currency,
        );
        const maxRes = normalizeInrMoneyExpression(
          p.amountFilter.maxAmountRaw,
          p.amountFilter.currency,
        );
        if (!minRes.ok) {
          if (minRes.clarification) clarifications.push(minRes.clarification);
          else {
            throw new IntentEngineError({
              statusCode: 400,
              code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
              message: minRes.errorMessage,
              classification: "VALIDATION",
            });
          }
        } else if (!maxRes.ok) {
          if (maxRes.clarification) clarifications.push(maxRes.clarification);
          else {
            throw new IntentEngineError({
              statusCode: 400,
              code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
              message: maxRes.errorMessage,
              classification: "VALIDATION",
            });
          }
        } else if (minRes.paise > maxRes.paise) {
          throw new IntentEngineError({
            statusCode: 400,
            code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
            message: "Minimum monetary amount cannot exceed maximum monetary amount.",
            classification: "VALIDATION",
          });
        } else {
          normalizedMoneyFilter = {
            operator: "BETWEEN",
            minAmountInr: minRes.inrString,
            maxAmountInr: maxRes.inrString,
            currency: "INR",
          };
        }
      }
    } else if (p.amountFilter.amountRaw) {
      const amtRes = normalizeInrMoneyExpression(p.amountFilter.amountRaw, p.amountFilter.currency);
      if (!amtRes.ok) {
        if (amtRes.clarification) {
          clarifications.push(amtRes.clarification);
        } else {
          throw new IntentEngineError({
            statusCode: 400,
            code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
            message: amtRes.errorMessage,
            classification: "VALIDATION",
          });
        }
      } else {
        normalizedMoneyFilter = {
          operator: p.amountFilter.operator,
          amountInr: amtRes.inrString,
          currency: "INR",
        };
      }
    } else {
      ask("amountFilter", "Specify an INR comparison amount.");
    }
  }

  // 4. Date normalization using the SINGLE captured reference instant (IF-025)
  let resolvedDateRange: ResolvedDateInterval | null = null;
  if (p.dateRange) {
    const dateRes = normalizeDateRangeWithClock(p.dateRange, referenceInstant.instant, "dateRange");
    if (!dateRes.ok) {
      if (dateRes.clarification) clarifications.push(dateRes.clarification);
      else {
        throw new IntentEngineError({
          statusCode: 400,
          code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
          message: dateRes.errorMessage,
          classification: "VALIDATION",
        });
      }
    } else {
      resolvedDateRange = dateRes.interval;
    }
  }

  let resolvedComparisonPeriodA: ResolvedDateInterval | null = null;
  let resolvedComparisonPeriodB: ResolvedDateInterval | null = null;
  if (goals.has("SALES_COMPARISON")) {
    if (!p.comparisonPeriodA || !p.comparisonPeriodB) {
      clarifications.push(
        buildMissingParameterClarification({
          id: "comparison-periods",
          field: "comparisonPeriods",
          message:
            "Please specify both time periods to compare (e.g., October 2026 vs November 2026).",
        }),
      );
    } else {
      const resA = normalizeDateRangeWithClock(
        p.comparisonPeriodA,
        referenceInstant.instant,
        "comparisonPeriodA",
      );
      const resB = normalizeDateRangeWithClock(
        p.comparisonPeriodB,
        referenceInstant.instant,
        "comparisonPeriodB",
      );
      if (!resA.ok) {
        if (resA.clarification) clarifications.push(resA.clarification);
        else {
          throw new IntentEngineError({
            statusCode: 400,
            code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
            message: resA.errorMessage,
            classification: "VALIDATION",
          });
        }
      } else {
        resolvedComparisonPeriodA = resA.interval;
      }
      if (!resB.ok) {
        if (resB.clarification) clarifications.push(resB.clarification);
        else {
          throw new IntentEngineError({
            statusCode: 400,
            code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
            message: resB.errorMessage,
            classification: "VALIDATION",
          });
        }
      } else {
        resolvedComparisonPeriodB = resB.interval;
      }
    }
  }

  // 5. Price adjustment normalization & validation
  let normalizedPriceAdjustment: NormalizedIntent["normalizedPriceAdjustment"] = null;
  if (providerOutput.objectiveType === "PRODUCT_PRICE_UPDATE") {
    if (
      !p.priceAdjustment ||
      p.priceAdjustment.operation === "UNSPECIFIED" ||
      !p.priceAdjustment.valueRaw
    ) {
      clarifications.push(
        buildMissingParameterClarification({
          id: "price-adjustment",
          field: "priceAdjustment",
          message: "What new INR price or percentage adjustment should be applied?",
        }),
      );
    } else if (p.priceAdjustment.operation === "EXPLICIT_PRICE") {
      const priceRes = normalizeInrMoneyExpression(
        p.priceAdjustment.valueRaw,
        "INR",
        "catalogPrice",
      );
      if (!priceRes.ok) {
        throw new IntentEngineError({
          statusCode: 400,
          code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
          message: priceRes.errorMessage,
          classification: "VALIDATION",
        });
      }
      normalizedPriceAdjustment = {
        operation: "EXPLICIT_PRICE",
        targetPriceInr: priceRes.inrString,
      };
    } else {
      normalizedPriceAdjustment = {
        operation: p.priceAdjustment.operation,
        percentage: normalizePercentageValue(p.priceAdjustment.valueRaw),
      };
    }
  }

  // 6. Stock & replenishment validation
  let normalizedStockTarget: NormalizedIntent["normalizedStockTarget"] = null;
  if (
    goals.has("INVENTORY_REPLENISHMENT") ||
    goals.has("PURCHASE_ORDER_DRAFT") ||
    source === "INVENTORY_REPLENISHMENT"
  ) {
    const threshold = p.stockFilter?.threshold ?? 10;
    const targetStock =
      p.stockFilter?.targetStock ??
      (source === "INVENTORY_REPLENISHMENT" &&
      !goals.has("INVENTORY_REPLENISHMENT") &&
      !goals.has("PURCHASE_ORDER_DRAFT")
        ? 50
        : null);
    if (!Number.isInteger(threshold) || threshold < 0) {
      throw new IntentEngineError({
        statusCode: 400,
        code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
        message: "Inventory stock threshold must be a non-negative integer.",
        classification: "VALIDATION",
      });
    }
    if (targetStock === null) {
      clarifications.push(
        buildMissingParameterClarification({
          id: "stock-target",
          field: "targetStock",
          message: "What target available stock quantity should products be restocked to?",
        }),
      );
    } else if (
      !Number.isInteger(targetStock) ||
      targetStock <= 0 ||
      targetStock > 100000 ||
      targetStock < threshold
    ) {
      throw new IntentEngineError({
        statusCode: 400,
        code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
        message:
          "Target stock must be a positive whole number at least as large as the threshold and at most 100000.",
        classification: "VALIDATION",
      });
    } else {
      normalizedStockTarget = {
        threshold,
        targetStock,
        activeOnly: p.isActive ?? true,
      };
    }
  }

  // 7. Report generation required parameters
  if (generates) {
    if (!source || source === "UNSPECIFIED") {
      clarifications.push(
        buildMissingParameterClarification({
          id: "report-type",
          field: "reportType",
          message:
            "Which report would you like to generate (Failed Payments, Inventory Replenishment, or Sales Summary)?",
        }),
      );
    }
  }

  // 8. Local authorized entity resolution
  const resolvedEntities: NormalizedIntent["resolvedEntities"] = {
    productIds: [],
    supplierIds: [],
  };

  if (p.categoryNameOrSlug) {
    const catRes = await params.entityResolver.resolveCategory(
      params.businessCtx,
      p.categoryNameOrSlug,
    );
    if (catRes.status === "EXACT_MATCH" || catRes.status === "UNIQUE_MATCH") {
      resolvedEntities.categoryId = catRes.categoryId;
      resolvedEntities.categorySlug = catRes.categorySlug;
    } else if (catRes.status === "FORBIDDEN") return denied;
    else {
      clarifications.push(
        buildMissingParameterClarification({
          id: "category-not-found",
          field: "categorySlug",
          message: `Specify a unique existing category for this filter.`,
        }),
      );
    }
  }

  const needsSpecificProductIdentity =
    providerOutput.objectiveType === "PRODUCT_PRICE_UPDATE" &&
    (Boolean(p.productSkus?.length) || Boolean(p.productNames?.length) || Boolean(p.searchQuery));

  if (
    needsSpecificProductIdentity ||
    providerOutput.objectiveType === "PRODUCT_COMPARISON" ||
    Boolean(p.productSkus?.length) ||
    Boolean(p.productNames?.length)
  ) {
    const prodRes = await params.entityResolver.resolveProductsByQuery(params.businessCtx, {
      skus: p.productSkus,
      names: p.productNames,
      searchQuery: p.searchQuery,
      isActive: p.isActive,
    });
    if (prodRes.status === "EXACT_MATCH" || prodRes.status === "UNIQUE_MATCH") {
      resolvedEntities.productIds = [...new Set(prodRes.productIds)];
    } else if (prodRes.status === "MULTIPLE_MATCHES") {
      clarifications.push(
        buildEntitySelectionClarification({
          id: "product-selection",
          field: "productIds",
          message:
            "Multiple products matched your description. Please select the exact product(s):",
          options: prodRes.candidates,
        }),
      );
    } else if (prodRes.status === "FORBIDDEN") return denied;
    else {
      clarifications.push(
        buildMissingParameterClarification({
          id: "product-not-found",
          field: "productIds",
          message: "No matching active products were found. Please check the product name or SKU.",
        }),
      );
    }
  } else if (providerOutput.objectiveType === "PRODUCT_PRICE_UPDATE" && !p.categoryNameOrSlug) {
    clarifications.push(
      buildMissingParameterClarification({
        id: "product-scope",
        field: "selection",
        message: "Which product(s) or category should the price update apply to?",
      }),
    );
  }

  if (
    goals.has("PRODUCT_COMPARISON") &&
    !clarifications.some((q) => q.field === "productIds") &&
    (resolvedEntities.productIds.length < 2 || resolvedEntities.productIds.length > 10)
  )
    ask("productIds", "Choose two to ten distinct products to compare.");
  if (
    goals.has("SUPPLIER_RESOLUTION") &&
    !goals.has("INVENTORY_REPLENISHMENT") &&
    !goals.has("PURCHASE_ORDER_DRAFT") &&
    !p.categoryNameOrSlug &&
    !resolvedEntities.productIds.length &&
    !p.supplierNameOrCode
  )
    ask("selection", "Specify a product, supplier or category to resolve.");
  if (p.supplierNameOrCode) {
    const supRes = await params.entityResolver.resolveSuppliers(
      params.businessCtx,
      p.supplierNameOrCode,
    );
    if (supRes.status === "EXACT_MATCH" || supRes.status === "UNIQUE_MATCH") {
      resolvedEntities.supplierIds = supRes.supplierIds;
    } else if (supRes.status === "MULTIPLE_MATCHES") {
      clarifications.push(
        buildEntitySelectionClarification({
          id: "supplier-selection",
          field: "supplierIds",
          message: "Multiple suppliers matched. Please select the intended supplier:",
          options: supRes.candidates,
        }),
      );
    } else if (supRes.status === "FORBIDDEN") return denied;
    else ask("supplierIds", "Specify a unique existing supplier for this filter.");
  }

  if (exportsArtifact && p.reportId) {
    const repRes = await params.entityResolver.resolveReportReference(
      params.businessCtx,
      p.reportId,
    );
    if (repRes.status === "FORBIDDEN") {
      return {
        interpretationStatus: "PERMISSION_DENIED",
        intent: null,
        clarifications: [],
        unsupportedReason: "You do not have permission to access the referenced report.",
      };
    }
    if (repRes.status === "EXACT_MATCH") {
      resolvedEntities.reportId = repRes.reportId;
      policy.requiredPermissions = [
        ...new Set([...policy.requiredPermissions, ...(repRes.requiredPermissions ?? [])]),
      ];
    } else {
      clarifications.push(
        buildMissingParameterClarification({
          id: "report-id",
          field: "reportId",
          message: "The referenced report could not be found. Please provide a valid report ID.",
        }),
      );
    }
  }

  // Incorporate provider-detected ambiguities when no specific structured clarification was added yet
  if (providerOutput.ambiguities.length > 0 && clarifications.length === 0) {
    clarifications.push(
      buildAmbiguousOperationClarification({
        id: "ambiguous-operation",
        field: "objective",
        message:
          providerOutput.ambiguities[0] ??
          "Your request is ambiguous. Please clarify the exact target or operation.",
      }),
    );
  }

  if (clarifications.length > 0) {
    return {
      interpretationStatus: "NEEDS_CLARIFICATION",
      intent: null,
      clarifications,
    };
  }

  // 9. Construct canonical normalized filters & scope fingerprint using PERSISTED absolute intervals (IF-025)
  const normalizedFilters: Record<string, unknown> = {
    ...(p.searchQuery ? { q: p.searchQuery.trim() } : {}),
    ...(resolvedEntities.categorySlug ? { categorySlug: resolvedEntities.categorySlug } : {}),
    ...(resolvedEntities.categoryId ? { categoryId: resolvedEntities.categoryId } : {}),
    ...(p.isPremium !== null && p.isPremium !== undefined ? { isPremium: p.isPremium } : {}),
    ...(p.isActive !== null && p.isActive !== undefined ? { isActive: p.isActive } : {}),
    ...(p.status ? { status: p.status.trim().toUpperCase() } : {}),
    ...(p.method ? { method: p.method.trim().toUpperCase() } : {}),
    ...(p.failureCode ? { failureCode: p.failureCode.trim().toUpperCase() } : {}),
    ...(p.topLimit ? { topLimit: p.topLimit } : {}),
    ...(generates ? { reportType: source, reportFormat: "CSV" } : {}),
    ...(exportsArtifact && generates ? { reportReference: "GENERATED_ARTIFACT" } : {}),
    ...(resolvedEntities.reportId ? { reportId: resolvedEntities.reportId } : {}),
    ...(p.stockFilter
      ? { stockFilter: { operator: p.stockFilter.operator, threshold: p.stockFilter.threshold } }
      : {}),
    ...(p.groupBySupplier != null ? { groupBySupplier: p.groupBySupplier } : {}),

    ...(normalizedMoneyFilter ? { moneyFilter: normalizedMoneyFilter } : {}),
    ...(resolvedDateRange ? { dateRange: resolvedDateRange } : {}),
    ...(resolvedComparisonPeriodA ? { periodA: resolvedComparisonPeriodA } : {}),
    ...(resolvedComparisonPeriodB ? { periodB: resolvedComparisonPeriodB } : {}),
    ...(normalizedPriceAdjustment ? { priceAdjustment: normalizedPriceAdjustment } : {}),
    ...(normalizedStockTarget ? { stockTarget: normalizedStockTarget } : {}),
    ...(resolvedEntities.productIds.length > 0 ? { productIds: resolvedEntities.productIds } : {}),
    ...(resolvedEntities.supplierIds.length > 0
      ? { supplierIds: resolvedEntities.supplierIds }
      : {}),
  };

  const { fingerprint } = buildCanonicalScope(providerOutput.objectiveType, {
    referenceTimestampIso: referenceInstant.iso,
    businessTimezone: referenceInstant.timezone,
    entity: providerOutput.entity,
    subObjectives: providerOutput.subObjectives,
    requestedOutputs: providerOutput.requestedOutputs,
    ...normalizedFilters,
  });

  const normalizedIntent = normalizedIntentSchema.parse({
    schemaVersion: "1.0",
    interpretationId: crypto.randomUUID(),
    workflowId: params.workflowId,
    referenceTimestampIso: referenceInstant.iso,
    businessTimezone: referenceInstant.timezone,
    objectiveType: providerOutput.objectiveType,
    entity: providerOutput.entity,
    subObjectives: providerOutput.subObjectives,
    resolvedDateRange,
    resolvedComparisonPeriodA,
    resolvedComparisonPeriodB,
    normalizedMoneyFilter,
    normalizedPriceAdjustment,
    normalizedStockTarget,
    normalizedFilters,
    resolvedEntities,
    canonicalScopeFingerprint: fingerprint,
    requestedOutputs: providerOutput.requestedOutputs,
    requiredPermissions: policy.requiredPermissions,
    requiresHumanApproval: policy.requiresHumanApproval,
    autonomousExecutionBlockedByPhase: policy.autonomousExecutionBlockedByPhase,
    candidateActionIds: policy.candidateActionIds,
    promptVersion: params.promptVersion,
    providerId: params.providerId,
    modelId: params.modelId,
  });

  return {
    interpretationStatus: "READY_FOR_PLANNING",
    intent: normalizedIntent,
    clarifications: [],
  };
}
