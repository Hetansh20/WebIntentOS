import {
  ORDER_STATUS_VALUES,
  PAYMENT_METHOD_VALUES,
  PAYMENT_STATUS_VALUES,
  STOCK_STATUS_VALUES,
  type IntentEntityType,
  type IntentObjectiveType,
  type IntentOutputType,
  type ProviderIntentOutput,
} from "@intentflow/shared";

type Parameters = ProviderIntentOutput["parameters"];
type Field = keyof Parameters;
type Rule = { entities: IntentEntityType[]; fields: Field[]; outputs: IntentOutputType[] };
const identity: Field[] = ["productNames", "productSkus"];
const replenishment: Field[] = [
  ...identity,
  "categoryNameOrSlug",
  "supplierNameOrCode",
  "isActive",
  "stockFilter",
  "groupBySupplier",
];
const payment: Field[] = ["status", "amountFilter", "dateRange", "method", "failureCode"];
const report: Field[] = ["reportType", "reportFormat"];
const inventoryOutputs: IntentOutputType[] = [
  "REPLENISHMENT_PLAN",
  "SUPPLIER_LIST",
  "PURCHASE_ORDER_DRAFT_PREVIEW",
];
const empty: Rule = { entities: [], fields: [], outputs: [] };

// Fields outside a rule cannot be represented by that objective's registered action.
const rules: Record<IntentObjectiveType, Rule> = {
  PRODUCT_SEARCH: {
    entities: ["PRODUCTS"],
    fields: ["searchQuery", "categoryNameOrSlug", "supplierNameOrCode", "isPremium", "isActive"],
    outputs: ["MATCHING_RECORDS"],
  },
  PRODUCT_COMPARISON: {
    entities: ["PRODUCTS"],
    fields: [...identity, "searchQuery", "isActive"],
    outputs: ["PRODUCT_COMPARISON"],
  },
  PRODUCT_PRICE_UPDATE: {
    entities: ["PRODUCTS"],
    fields: [
      ...identity,
      "searchQuery",
      "categoryNameOrSlug",
      "isPremium",
      "isActive",
      "priceAdjustment",
    ],
    outputs: ["PRICE_PREVIEW"],
  },
  INVENTORY_SEARCH: {
    entities: ["INVENTORY", "PRODUCTS"],
    fields: [
      "searchQuery",
      "categoryNameOrSlug",
      "supplierNameOrCode",
      "isActive",
      "stockFilter",
      "status",
      "groupBySupplier",
    ],
    outputs: ["MATCHING_RECORDS", "SUPPLIER_LIST"],
  },
  INVENTORY_REPLENISHMENT: {
    entities: ["INVENTORY", "PRODUCTS"],
    fields: replenishment,
    outputs: inventoryOutputs,
  },
  SUPPLIER_RESOLUTION: {
    entities: ["SUPPLIERS"],
    fields: [...identity, "categoryNameOrSlug", "supplierNameOrCode", "isActive"],
    outputs: ["SUPPLIER_LIST", "MATCHING_RECORDS"],
  },
  PURCHASE_ORDER_DRAFT: {
    entities: ["PURCHASE_ORDERS", "INVENTORY"],
    fields: replenishment,
    outputs: inventoryOutputs,
  },
  ORDER_SEARCH: {
    entities: ["ORDERS"],
    fields: ["searchQuery", "status", "dateRange", "amountFilter"],
    outputs: ["MATCHING_RECORDS"],
  },
  PAYMENT_SEARCH: {
    entities: ["PAYMENTS"],
    fields: [...payment, "searchQuery"],
    outputs: ["MATCHING_RECORDS", "CSV_REPORT"],
  },
  PAYMENT_INVESTIGATION: {
    entities: ["PAYMENTS"],
    fields: payment,
    outputs: ["MATCHING_RECORDS", "FAILURE_ANALYSIS", "CSV_REPORT"],
  },
  SALES_SUMMARY: {
    entities: ["SALES"],
    fields: ["categoryNameOrSlug", "dateRange", "topLimit"],
    outputs: ["SALES_METRICS", "TOP_PRODUCTS", "CSV_REPORT"],
  },
  SALES_COMPARISON: {
    entities: ["SALES"],
    fields: ["categoryNameOrSlug", "comparisonPeriodA", "comparisonPeriodB", "topLimit"],
    outputs: ["SALES_PERIOD_COMPARISON", "TOP_PRODUCTS", "SALES_METRICS"],
  },
  REPORT_GENERATION: {
    entities: ["REPORTS"],
    fields: report,
    outputs: ["CSV_REPORT", "REPORT_DOWNLOAD_LINK"],
  },
  REPORT_EXPORT: { entities: ["REPORTS"], fields: ["reportId"], outputs: ["REPORT_DOWNLOAD_LINK"] },
  MULTI_OBJECTIVE: empty,
  AMBIGUOUS: empty,
  UNSUPPORTED: empty,
};

const compoundFamilies: IntentObjectiveType[][] = [
  ["PAYMENT_SEARCH", "PAYMENT_INVESTIGATION", "REPORT_GENERATION", "REPORT_EXPORT"],
  ["INVENTORY_REPLENISHMENT", "SUPPLIER_RESOLUTION", "PURCHASE_ORDER_DRAFT"],
  ["SALES_COMPARISON", "SALES_SUMMARY"],
  ["REPORT_GENERATION", "REPORT_EXPORT"],
];
const reportFields = {
  FAILED_PAYMENTS: payment,
  INVENTORY_REPLENISHMENT: ["stockFilter", "categoryNameOrSlug", "isActive"],
  SALES_SUMMARY: ["categoryNameOrSlug", "dateRange"],
} satisfies Record<string, Field[]>;

export function describeObjectives(intent: ProviderIntentOutput) {
  const goals = new Set([intent.objectiveType, ...intent.subObjectives]);
  goals.delete("MULTI_OBJECTIVE");
  const outputs = intent.requestedOutputs;
  const generates = goals.has("REPORT_GENERATION") || outputs.includes("CSV_REPORT");
  const exportsArtifact = goals.has("REPORT_EXPORT") || outputs.includes("REPORT_DOWNLOAD_LINK");
  let source = intent.parameters.reportType;
  if (generates && (!source || source === "UNSPECIFIED")) {
    if (
      goals.has("PAYMENT_INVESTIGATION") ||
      (goals.has("PAYMENT_SEARCH") && intent.parameters.status?.toUpperCase() === "FAILED")
    )
      source = "FAILED_PAYMENTS";
    if (goals.has("SALES_SUMMARY")) source = "SALES_SUMMARY";
  }
  return { goals, generates, exportsArtifact, source };
}

export function incompatibleScope(intent: ProviderIntentOutput): string | null {
  const { goals, generates, exportsArtifact, source } = describeObjectives(intent);
  const { parameters: p, requestedOutputs: outputs } = intent;
  if (intent.objectiveType === "MULTI_OBJECTIVE" && goals.size < 2)
    return "Specify at least two compatible objectives.";
  if (
    intent.subObjectives.includes("MULTI_OBJECTIVE") ||
    goals.has("AMBIGUOUS") ||
    goals.has("UNSUPPORTED")
  )
    return "The secondary objective requires clarification or is unsupported.";
  if (goals.size > 1 && !compoundFamilies.some((f) => [...goals].every((g) => f.includes(g))))
    return "The objectives require separate interpretations.";
  if (
    goals.has("SALES_COMPARISON") &&
    goals.has("SALES_SUMMARY") &&
    !outputs.includes("TOP_PRODUCTS")
  )
    return "Specify the top-product ranking for the comparison, or request a separate summary.";
  const entities =
    intent.objectiveType === "MULTI_OBJECTIVE"
      ? [...goals].flatMap((g) => rules[g].entities)
      : rules[intent.objectiveType].entities;
  if (!entities.includes(intent.entity) && !(goals.size > 1 && intent.entity === "MULTIPLE"))
    return "Select an entity supported by this objective.";
  const allowedOutputs = new Set([...goals].flatMap((g) => rules[g].outputs));
  if (generates) allowedOutputs.add("REPORT_DOWNLOAD_LINK");
  if (outputs.some((o) => !allowedOutputs.has(o)))
    return "A requested output is incompatible with the objective.";
  const allowedFields = new Set([...goals].flatMap((g) => rules[g].fields));
  if (generates) {
    report.forEach((k) => allowedFields.add(k));
    if (p.reportId)
      return "Generate and retrieve the resulting artifact, or export an existing report by ID.";
    if (source && source !== "UNSPECIFIED") {
      const sourceFields: readonly Field[] = reportFields[source];
      sourceFields.forEach((k) => allowedFields.add(k));
      if (
        Object.entries(p).some(
          ([k, v]) =>
            v != null && !report.includes(k as Field) && !sourceFields.includes(k as Field),
        )
      )
        return "The requested filters are incompatible with this report source.";
      if (
        source !== "FAILED_PAYMENTS" &&
        (goals.has("PAYMENT_SEARCH") || goals.has("PAYMENT_INVESTIGATION"))
      )
        return "The report must use the same payment scope.";
      if (source !== "SALES_SUMMARY" && goals.has("SALES_SUMMARY"))
        return "The report must use the same sales scope.";
    }
  }
  if (Object.entries(p).some(([k, v]) => v != null && !allowedFields.has(k as Field)))
    return "A supplied constraint cannot be represented by this objective.";
  if (p.searchQuery && p.searchQuery.trim().length > 100)
    return "Shorten the search term to 100 characters.";
  if (p.stockFilter?.operation === "ADD_STOCK")
    return "Adding units is a different operation. Specify a target stock level for replenishment.";
  const isReorder =
    goals.has("INVENTORY_REPLENISHMENT") ||
    goals.has("PURCHASE_ORDER_DRAFT") ||
    source === "INVENTORY_REPLENISHMENT";
  if (isReorder && p.stockFilter && p.stockFilter.operator !== "LT")
    return "Replenishment supports stock strictly below a threshold. Clarify the selection.";
  if (goals.has("INVENTORY_SEARCH") && p.stockFilter?.targetStock != null)
    return "Stock targets require a replenishment objective.";
  if (goals.has("SALES_COMPARISON") && p.dateRange)
    return "Use the two comparison periods, or separate this request.";
  if (p.topLimit != null && p.topLimit > 25) return "Choose a top-product limit of 1 to 25.";
  if (
    (goals.has("PAYMENT_INVESTIGATION") || source === "FAILED_PAYMENTS") &&
    p.amountFilter?.operator === "BETWEEN"
  )
    return "Failure analysis and failed-payment reports support single-threshold filters.";
  if (
    (goals.has("PAYMENT_INVESTIGATION") || source === "FAILED_PAYMENTS") &&
    p.status &&
    p.status.trim().toUpperCase() !== "FAILED"
  )
    return "Failure analysis and failed-payment reports require failed payments.";
  if (p.status) {
    const values: readonly string[] = goals.has("ORDER_SEARCH")
      ? ORDER_STATUS_VALUES
      : goals.has("INVENTORY_SEARCH")
        ? STOCK_STATUS_VALUES
        : PAYMENT_STATUS_VALUES;
    if (!values.includes(p.status.trim().toUpperCase()))
      return "Choose a valid status for this business entity.";
  }
  if (p.method && !PAYMENT_METHOD_VALUES.some((v) => v === p.method?.trim().toUpperCase()))
    return "Choose a supported payment method.";
  if (exportsArtifact && !generates && !goals.has("REPORT_EXPORT"))
    return "Specify the report to export.";
  if (
    p.amountFilter &&
    (p.amountFilter.operator === "BETWEEN"
      ? p.amountFilter.amountRaw != null
      : p.amountFilter.minAmountRaw != null || p.amountFilter.maxAmountRaw != null)
  )
    return "Specify one amount for a comparison, or two bounds for BETWEEN.";
  return null;
}
