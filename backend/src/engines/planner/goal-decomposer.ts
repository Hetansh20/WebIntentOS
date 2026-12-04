import {
  PLAN_ERROR_CODES,
  type IntentObjectiveType,
  type IntentOutputType,
  type NormalizedIntent,
  type PlanningGoal,
  type ScopedFact,
} from "@intentflow/shared";
import { buildCanonicalScope } from "../action-registry/action-scope.js";
import { PlannerError } from "./planner.errors.js";

function computeDomainScopeId(domain: string, payload: Record<string, unknown>): string {
  return buildCanonicalScope(domain, payload, { excludePagination: true }).fingerprint;
}

export function buildIntentDomainScopes(intent: NormalizedIntent): {
  productScopeId: string;
  inventoryScopeId: string;
  supplierScopeId: string;
  orderScopeId: string;
  paymentScopeId: string;
  salesScopeId: string;
  salesPeriodAScopeId: string;
  salesPeriodBScopeId: string;
  reportScopeId: string;
} {
  const productScopeId = computeDomainScopeId("products", {
    productIds: intent.resolvedEntities.productIds,
    categoryId: intent.resolvedEntities.categoryId,
    supplierIds: intent.resolvedEntities.supplierIds,
    filters: intent.normalizedFilters,
    priceAdjustment: intent.normalizedPriceAdjustment,
  });
  const inventoryScopeId = computeDomainScopeId("inventory", {
    productIds: intent.resolvedEntities.productIds,
    categoryId: intent.resolvedEntities.categoryId,
    supplierIds: intent.resolvedEntities.supplierIds,
    stockTarget: intent.normalizedStockTarget,
    filters: intent.normalizedFilters,
  });
  const supplierScopeId = computeDomainScopeId("suppliers", {
    supplierIds: intent.resolvedEntities.supplierIds,
    productIds: intent.resolvedEntities.productIds,
    filters: intent.normalizedFilters,
  });
  const orderScopeId = computeDomainScopeId("orders", {
    dateRange: intent.resolvedDateRange,
    moneyFilter: intent.normalizedMoneyFilter,
    filters: intent.normalizedFilters,
  });
  const paymentScopeId = computeDomainScopeId("payments", {
    dateRange: intent.resolvedDateRange,
    moneyFilter: intent.normalizedMoneyFilter,
    filters: intent.normalizedFilters,
  });
  const salesScopeId = computeDomainScopeId("sales", {
    dateRange: intent.resolvedDateRange,
    filters: intent.normalizedFilters,
  });
  const salesPeriodAScopeId = computeDomainScopeId("sales.periodA", {
    dateRange: intent.resolvedComparisonPeriodA ?? intent.resolvedDateRange,
    filters: intent.normalizedFilters,
  });
  const salesPeriodBScopeId = computeDomainScopeId("sales.periodB", {
    dateRange: intent.resolvedComparisonPeriodB ?? intent.resolvedDateRange,
    filters: intent.normalizedFilters,
  });
  const reportScopeId = computeDomainScopeId("reports", {
    objectiveType: intent.objectiveType,
    reportId: intent.resolvedEntities.reportId,
    dateRange: intent.resolvedDateRange,
    moneyFilter: intent.normalizedMoneyFilter,
    stockTarget: intent.normalizedStockTarget,
    filters: intent.normalizedFilters,
  });

  return {
    productScopeId,
    inventoryScopeId,
    supplierScopeId,
    orderScopeId,
    paymentScopeId,
    salesScopeId,
    salesPeriodAScopeId,
    salesPeriodBScopeId,
    reportScopeId,
  };
}

function addFact(facts: Map<string, ScopedFact>, fact: ScopedFact): void {
  const key = `${fact.predicate}|${fact.domain}|${fact.scopeId}|${fact.completeness}`;
  if (!facts.has(key)) {
    facts.set(key, fact);
  }
}

export function decomposeIntentToGoals(intent: NormalizedIntent): PlanningGoal[] {
  const scopes = buildIntentDomainScopes(intent);
  const allObjectives = new Set<IntentObjectiveType>([
    intent.objectiveType,
    ...intent.subObjectives,
  ]);
  const outputs = new Set<IntentOutputType>(intent.requestedOutputs);
  const goals: PlanningGoal[] = [];

  if (allObjectives.has("UNSUPPORTED")) {
    throw new PlannerError({
      statusCode: 422,
      code: PLAN_ERROR_CODES.PLAN_UNSUPPORTED_GOAL,
      message: "Unsupported objective cannot be decomposed into a workflow plan.",
      classification: "VALIDATION",
    });
  }

  for (const obj of allObjectives) {
    const factMap = new Map<string, ScopedFact>();
    switch (obj) {
      case "PRODUCT_SEARCH":
        addFact(factMap, {
          predicate: "PRODUCTS_RESOLVED",
          domain: "PRODUCTS",
          scopeId: scopes.productScopeId,
          completeness: "BOUNDED_PAGE",
          qualifiers: {},
        });
        break;
      case "PRODUCT_COMPARISON":
        addFact(factMap, {
          predicate: "PRODUCTS_RESOLVED",
          domain: "PRODUCTS",
          scopeId: scopes.productScopeId,
          completeness: "COMPLETE_SELECTION",
          qualifiers: { comparison: "true" },
        });
        break;
      case "PRODUCT_PRICE_UPDATE":
        addFact(factMap, {
          predicate: "PRICE_PREVIEW_AVAILABLE",
          domain: "PRODUCTS",
          scopeId: scopes.productScopeId,
          completeness: "VALIDATED_FILTER_SCOPE",
          qualifiers: {},
        });
        addFact(factMap, {
          predicate: "PRODUCT_PRICES_UPDATED",
          domain: "PRODUCTS",
          scopeId: scopes.productScopeId,
          completeness: "VALIDATED_FILTER_SCOPE",
          qualifiers: {},
        });
        break;
      case "INVENTORY_SEARCH":
        addFact(factMap, {
          predicate: "INVENTORY_MATCHES_AVAILABLE",
          domain: "INVENTORY",
          scopeId: scopes.inventoryScopeId,
          completeness: "BOUNDED_PAGE",
          qualifiers: {},
        });
        break;
      case "INVENTORY_REPLENISHMENT":
        addFact(factMap, {
          predicate: "REPLENISHMENT_CALCULATED",
          domain: "INVENTORY",
          scopeId: scopes.inventoryScopeId,
          completeness: "COMPLETE_SELECTION",
          qualifiers: {},
        });
        break;
      case "SUPPLIER_RESOLUTION":
        addFact(factMap, {
          predicate: "SUPPLIERS_RESOLVED",
          domain: "SUPPLIERS",
          scopeId: scopes.supplierScopeId,
          completeness: "COMPLETE_SELECTION",
          qualifiers: {},
        });
        break;
      case "PURCHASE_ORDER_DRAFT":
        addFact(factMap, {
          predicate: "REPLENISHMENT_CALCULATED",
          domain: "INVENTORY",
          scopeId: scopes.inventoryScopeId,
          completeness: "COMPLETE_SELECTION",
          qualifiers: {},
        });
        addFact(factMap, {
          predicate: "PURCHASE_ORDER_PREVIEW_AVAILABLE",
          domain: "PURCHASE_ORDERS",
          scopeId: scopes.inventoryScopeId,
          completeness: "COMPLETE_SELECTION",
          qualifiers: {},
        });
        addFact(factMap, {
          predicate: "PURCHASE_ORDER_DRAFTS_CREATED",
          domain: "PURCHASE_ORDERS",
          scopeId: scopes.inventoryScopeId,
          completeness: "COMPLETE_SELECTION",
          qualifiers: {},
        });
        break;
      case "ORDER_SEARCH":
        addFact(factMap, {
          predicate: "ORDER_MATCHES_AVAILABLE",
          domain: "ORDERS",
          scopeId: scopes.orderScopeId,
          completeness: "BOUNDED_PAGE",
          qualifiers: {},
        });
        break;
      case "PAYMENT_SEARCH":
        addFact(factMap, {
          predicate: "PAYMENT_MATCHES_AVAILABLE",
          domain: "PAYMENTS",
          scopeId: scopes.paymentScopeId,
          completeness: "BOUNDED_PAGE",
          qualifiers: {},
        });
        break;
      case "PAYMENT_INVESTIGATION":
        addFact(factMap, {
          predicate: "PAYMENT_FAILURES_ANALYZED",
          domain: "PAYMENTS",
          scopeId: scopes.paymentScopeId,
          completeness: "AGGREGATE_COMPLETE",
          qualifiers: {},
        });
        if (outputs.has("MATCHING_RECORDS")) {
          addFact(factMap, {
            predicate: "PAYMENT_MATCHES_AVAILABLE",
            domain: "PAYMENTS",
            scopeId: scopes.paymentScopeId,
            completeness: "BOUNDED_PAGE",
            qualifiers: {},
          });
        }
        break;
      case "SALES_SUMMARY":
        addFact(factMap, {
          predicate: "SALES_SUMMARY_AVAILABLE",
          domain: "SALES",
          scopeId: scopes.salesScopeId,
          completeness: "AGGREGATE_COMPLETE",
          qualifiers: {},
        });
        break;
      case "SALES_COMPARISON":
        addFact(factMap, {
          predicate: "SALES_COMPARISON_AVAILABLE",
          domain: "SALES",
          scopeId: scopes.salesScopeId,
          completeness: "AGGREGATE_COMPLETE",
          qualifiers: {},
        });
        if (outputs.has("TOP_PRODUCTS") && intent.resolvedComparisonPeriodB) {
          addFact(factMap, {
            predicate: "SALES_SUMMARY_AVAILABLE",
            domain: "SALES",
            scopeId: scopes.salesPeriodBScopeId,
            completeness: "AGGREGATE_COMPLETE",
            qualifiers: { period: "B" },
          });
        }
        break;
      case "REPORT_GENERATION":
        addFact(factMap, {
          predicate: "REPORT_GENERATED",
          domain: "REPORTS",
          scopeId: scopes.reportScopeId,
          completeness: "AGGREGATE_COMPLETE",
          qualifiers: {},
        });
        break;
      case "REPORT_EXPORT":
        addFact(factMap, {
          predicate: "REPORT_ARTIFACT_AVAILABLE",
          domain: "REPORTS",
          scopeId: scopes.reportScopeId,
          completeness: "COMPLETE_SELECTION",
          qualifiers: {},
        });
        break;
      case "MULTI_OBJECTIVE":
        // Compound subObjectives carry the concrete domain goals
        continue;
      case "AMBIGUOUS":
      default:
        throw new PlannerError({
          statusCode: 422,
          code: PLAN_ERROR_CODES.PLAN_UNSUPPORTED_GOAL,
          message: `Objective type '${obj}' cannot be planned.`,
          classification: "VALIDATION",
        });
    }

    if (factMap.size > 0) {
      goals.push({
        goalId: `goal-${obj.toLowerCase()}`,
        objectiveType: obj,
        description: `Satisfy ${obj} within canonical scope.`,
        requiredFacts: [...factMap.values()],
        requestedOutputs: [...outputs],
      });
    }
  }

  // Ensure explicit output requests for CSV_REPORT or REPORT_DOWNLOAD_LINK always have a goal
  if (outputs.has("CSV_REPORT") && !allObjectives.has("REPORT_GENERATION")) {
    goals.push({
      goalId: "goal-csv-report",
      objectiveType: "REPORT_GENERATION",
      description: "Generate requested CSV report artifact.",
      requiredFacts: [
        {
          predicate: "REPORT_GENERATED",
          domain: "REPORTS",
          scopeId: scopes.reportScopeId,
          completeness: "AGGREGATE_COMPLETE",
          qualifiers: {},
        },
      ],
      requestedOutputs: ["CSV_REPORT"],
    });
  }

  if (outputs.has("REPORT_DOWNLOAD_LINK") && !allObjectives.has("REPORT_EXPORT")) {
    goals.push({
      goalId: "goal-report-export",
      objectiveType: "REPORT_EXPORT",
      description: "Provide authorized report artifact descriptor.",
      requiredFacts: [
        {
          predicate: "REPORT_ARTIFACT_AVAILABLE",
          domain: "REPORTS",
          scopeId: scopes.reportScopeId,
          completeness: "COMPLETE_SELECTION",
          qualifiers: {},
        },
      ],
      requestedOutputs: ["REPORT_DOWNLOAD_LINK"],
    });
  }

  if (goals.length === 0) {
    throw new PlannerError({
      statusCode: 422,
      code: PLAN_ERROR_CODES.PLAN_UNSUPPORTED_GOAL,
      message: "No plannable goals were derived from the validated intent.",
      classification: "VALIDATION",
    });
  }

  return goals;
}
