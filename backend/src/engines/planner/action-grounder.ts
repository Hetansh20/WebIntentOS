import {
  PLAN_ERROR_CODES,
  type ActionId,
  type NormalizedIntent,
  type PlanningGoal,
  type PublicActionMetadata,
  type ScopedFact,
} from "@intentflow/shared";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import { buildIntentDomainScopes } from "./goal-decomposer.js";
import { PlannerError } from "./planner.errors.js";
import type { GroundedActionCandidate, SymbolicBindingRequirement } from "./planner.types.js";

function mapNumberFilter(intent: NormalizedIntent): {
  minAmount?: string;
  maxAmount?: string;
  amountOperator?: "GT" | "GTE" | "LT" | "LTE" | "EQ" | "BETWEEN";
} {
  const mf = intent.normalizedMoneyFilter;
  if (!mf) return {};
  if (mf.operator === "BETWEEN") {
    return {
      amountOperator: "BETWEEN",
      ...(mf.minAmountInr ? { minAmount: mf.minAmountInr } : {}),
      ...(mf.maxAmountInr ? { maxAmount: mf.maxAmountInr } : {}),
    };
  }
  if ((mf.operator === "GT" || mf.operator === "GTE") && mf.amountInr) {
    return { minAmount: mf.amountInr, amountOperator: mf.operator };
  }
  if ((mf.operator === "LT" || mf.operator === "LTE") && mf.amountInr) {
    return { maxAmount: mf.amountInr, amountOperator: mf.operator };
  }
  if (mf.operator === "EQ" && mf.amountInr) {
    return { minAmount: mf.amountInr, maxAmount: mf.amountInr, amountOperator: "EQ" };
  }
  return {};
}

function buildCandidateFromMeta(params: {
  registry: ActionRegistry;
  meta: PublicActionMetadata;
  candidateKey: string;
  domain: string;
  scopeId: string;
  concreteInput: Record<string, unknown>;
  effects: ScopedFact[];
  symbolicBindings?: SymbolicBindingRequirement[];
  extraPreconditions?: GroundedActionCandidate["preconditions"][number][];
  requiresFutureApprovalOverride?: boolean;
}): GroundedActionCandidate {
  const { meta, registry } = params;
  const symbolicBindings = params.symbolicBindings ?? [];

  // Validate complete concrete inputs against the actual ActionRegistry Zod schema
  if (symbolicBindings.length === 0) {
    try {
      registry.validateInput(meta.id, params.concreteInput);
    } catch (error) {
      throw new PlannerError({
        statusCode: 422,
        code: PLAN_ERROR_CODES.PLAN_INTENT_INVALID,
        message: `Grounded input for '${meta.id}' failed registry schema validation: ${error instanceof Error ? error.message : String(error)}`,
        classification: "VALIDATION",
      });
    }
  }

  return {
    candidateKey: params.candidateKey,
    actionId: meta.id,
    actionVersion: meta.version,
    title: meta.title,
    domain: params.domain,
    scopeId: params.scopeId,
    concreteInput: params.concreteInput,
    symbolicBindings,
    requiredPermissions: meta.requiredPermissions,
    preconditions: [...meta.preconditions, ...(params.extraPreconditions ?? [])],
    effects: params.effects,
    sideEffect: meta.sideEffect,
    riskLevel: meta.riskLevel,
    approvalPolicy: meta.approvalPolicy,
    requiresFutureApproval:
      params.requiresFutureApprovalOverride ?? meta.approvalPolicy === "REQUIRED",
    verificationStrategy: meta.verification.strategy,
    cost: meta.cost,
    outputPorts: meta.outputPorts.map((p) => ({ key: p.key, type: p.type })),
  };
}

export function groundCandidateActions(params: {
  intent: NormalizedIntent;
  goals: readonly PlanningGoal[];
  registry: ActionRegistry;
}): GroundedActionCandidate[] {
  const { intent, goals, registry } = params;
  const scopes = buildIntentDomainScopes(intent);
  const byId = new Map<ActionId, PublicActionMetadata>(registry.list().map((m) => [m.id, m]));
  const candidates: GroundedActionCandidate[] = [];
  const neededDomains = new Set(goals.flatMap((g) => g.requiredFacts.map((f) => f.domain)));
  const neededPredicates = new Set(goals.flatMap((g) => g.requiredFacts.map((f) => f.predicate)));
  const filters = intent.normalizedFilters;
  const moneyBounds = mapNumberFilter(intent);
  const dateFrom = intent.resolvedDateRange?.fromUtcIso;
  const dateTo = intent.resolvedDateRange?.toExclusiveUtcIso;

  // PRODUCTS
  if (neededDomains.has("PRODUCTS")) {
    const prodSearch = byId.get("products.search");
    if (prodSearch && neededPredicates.has("PRODUCTS_RESOLVED")) {
      // Paginated search ALWAYS produces BOUNDED_PAGE, never COMPLETE_SELECTION
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: prodSearch,
          candidateKey: `products.search:${scopes.productScopeId}`,
          domain: "PRODUCTS",
          scopeId: scopes.productScopeId,
          concreteInput: {
            ...(typeof filters.search === "string" ? { q: filters.search } : {}),
            ...(typeof filters.categorySlug === "string"
              ? { categorySlug: filters.categorySlug }
              : {}),
            ...(intent.resolvedEntities.categoryId
              ? { categoryId: intent.resolvedEntities.categoryId }
              : {}),
            ...(intent.resolvedEntities.supplierIds.length === 1
              ? { supplierId: intent.resolvedEntities.supplierIds[0] }
              : intent.resolvedEntities.supplierIds.length > 1
                ? { supplierIds: [...intent.resolvedEntities.supplierIds] }
                : {}),
            ...(typeof filters.isPremium === "boolean" ? { isPremium: filters.isPremium } : {}),
            ...(typeof filters.isActive === "boolean" ? { isActive: filters.isActive } : {}),
          },
          effects: [
            {
              predicate: "PRODUCTS_RESOLVED",
              domain: "PRODUCTS",
              scopeId: scopes.productScopeId,
              completeness: "BOUNDED_PAGE",
              qualifiers: {},
            },
          ],
        }),
      );
    }

    const prodCompare = byId.get("products.compare");
    if (prodCompare && intent.objectiveType === "PRODUCT_COMPARISON") {
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: prodCompare,
          candidateKey: `products.compare:${scopes.productScopeId}`,
          domain: "PRODUCTS",
          scopeId: scopes.productScopeId,
          concreteInput: {
            ids: intent.resolvedEntities.productIds,
          },
          effects: [
            {
              predicate: "PRODUCTS_RESOLVED",
              domain: "PRODUCTS",
              scopeId: scopes.productScopeId,
              completeness: "COMPLETE_SELECTION",
              qualifiers: { comparison: "true" },
            },
          ],
        }),
      );
    }

    const prodUpdate = byId.get("products.update_price");
    if (
      prodUpdate &&
      (neededPredicates.has("PRICE_PREVIEW_AVAILABLE") ||
        neededPredicates.has("PRODUCT_PRICES_UPDATED")) &&
      intent.normalizedPriceAdjustment
    ) {
      // IF-037: PREPARE stage produces ONLY PRICE_PREVIEW_AVAILABLE
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: prodUpdate,
          candidateKey: `products.update_price:PREPARE:${scopes.productScopeId}`,
          domain: "PRODUCTS",
          scopeId: scopes.productScopeId,
          concreteInput: {
            mode: "PREPARE",
            request: {
              selection: {
                ...(intent.resolvedEntities.productIds.length > 0
                  ? { productIds: intent.resolvedEntities.productIds }
                  : {}),
                ...(intent.resolvedEntities.categoryId
                  ? { categoryId: intent.resolvedEntities.categoryId }
                  : {}),
                ...(typeof filters.categorySlug === "string"
                  ? { categorySlug: filters.categorySlug }
                  : {}),
                ...(typeof filters.isPremium === "boolean" ? { isPremium: filters.isPremium } : {}),
                activeOnly: typeof filters.isActive === "boolean" ? filters.isActive : true,
              },
              operation: intent.normalizedPriceAdjustment.operation,
              ...(intent.normalizedPriceAdjustment.percentage !== undefined
                ? { percentage: intent.normalizedPriceAdjustment.percentage }
                : {}),
              ...(intent.normalizedPriceAdjustment.targetPriceInr !== undefined
                ? { targetPriceInr: intent.normalizedPriceAdjustment.targetPriceInr }
                : {}),
            },
          },
          effects: [
            {
              predicate: "PRICE_PREVIEW_AVAILABLE",
              domain: "PRODUCTS",
              scopeId: scopes.productScopeId,
              completeness: "VALIDATED_FILTER_SCOPE",
              qualifiers: {},
            },
          ],
          requiresFutureApprovalOverride: false,
        }),
      );

      // IF-037: EXECUTE continuation stage requires PRICE_PREVIEW_AVAILABLE + future human approval
      if (neededPredicates.has("PRODUCT_PRICES_UPDATED")) {
        candidates.push(
          buildCandidateFromMeta({
            registry,
            meta: prodUpdate,
            candidateKey: `products.update_price:EXECUTE:${scopes.productScopeId}`,
            domain: "PRODUCTS",
            scopeId: scopes.productScopeId,
            concreteInput: {
              mode: "EXECUTE",
            },
            symbolicBindings: [
              {
                targetInput: "confirmationId",
                requiredPortType: "CONFIRMATION_ID",
                requiredFactPredicate: "PRICE_PREVIEW_AVAILABLE",
                scopeId: scopes.productScopeId,
              },
            ],
            extraPreconditions: [
              {
                factType: "PRICE_PREVIEW_AVAILABLE",
                preconditionClass: "DATA_DEPENDENCY",
                scopeKeys: ["selection", "operation"],
                required: true,
                description: "Price update execution requires an exact PREPARE preview first.",
              },
            ],
            effects: [
              {
                predicate: "PRODUCT_PRICES_UPDATED",
                domain: "PRODUCTS",
                scopeId: scopes.productScopeId,
                completeness: "VALIDATED_FILTER_SCOPE",
                qualifiers: {},
              },
            ],
            requiresFutureApprovalOverride: true,
          }),
        );
      }
    }
  }

  // INVENTORY & PURCHASE ORDERS
  if (neededDomains.has("INVENTORY") || neededDomains.has("PURCHASE_ORDERS")) {
    const invSearch = byId.get("inventory.search");
    if (invSearch && neededPredicates.has("INVENTORY_MATCHES_AVAILABLE")) {
      const stockFilter = filters.stockFilter as
        { operator?: string; threshold?: number } | undefined;
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: invSearch,
          candidateKey: `inventory.search:${scopes.inventoryScopeId}`,
          domain: "INVENTORY",
          scopeId: scopes.inventoryScopeId,
          concreteInput: {
            ...(typeof filters.stockStatus === "string"
              ? { stockStatus: filters.stockStatus }
              : {}),
            ...(typeof stockFilter?.threshold === "number"
              ? { maxStock: stockFilter.threshold }
              : intent.normalizedStockTarget?.threshold !== undefined
                ? { maxStock: intent.normalizedStockTarget.threshold }
                : {}),
            ...(stockFilter?.threshold === 0 ? { zeroOnly: true } : {}),
            ...(typeof filters.categorySlug === "string"
              ? { categorySlug: filters.categorySlug }
              : {}),
            ...(intent.resolvedEntities.supplierIds.length === 1
              ? { supplierId: intent.resolvedEntities.supplierIds[0] }
              : intent.resolvedEntities.supplierIds.length > 1
                ? { supplierIds: [...intent.resolvedEntities.supplierIds] }
                : {}),
          },
          effects: [
            {
              predicate: "INVENTORY_MATCHES_AVAILABLE",
              domain: "INVENTORY",
              scopeId: scopes.inventoryScopeId,
              completeness: "BOUNDED_PAGE",
              qualifiers: {},
            },
          ],
        }),
      );
    }

    const reorder = byId.get("inventory.calculate_reorder");
    if (
      reorder &&
      neededPredicates.has("REPLENISHMENT_CALCULATED") &&
      intent.normalizedStockTarget
    ) {
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: reorder,
          candidateKey: `inventory.calculate_reorder:${scopes.inventoryScopeId}`,
          domain: "INVENTORY",
          scopeId: scopes.inventoryScopeId,
          concreteInput: {
            threshold: intent.normalizedStockTarget.threshold,
            targetStock: intent.normalizedStockTarget.targetStock,
            activeOnly: intent.normalizedStockTarget.activeOnly,
            ...(intent.resolvedEntities.productIds.length > 0
              ? { productIds: intent.resolvedEntities.productIds }
              : {}),
            ...(intent.resolvedEntities.supplierIds.length > 0
              ? { supplierIds: intent.resolvedEntities.supplierIds }
              : {}),
            ...(typeof filters.categorySlug === "string"
              ? { categorySlug: filters.categorySlug }
              : {}),
          },
          effects: [
            {
              predicate: "REPLENISHMENT_CALCULATED",
              domain: "INVENTORY",
              scopeId: scopes.inventoryScopeId,
              completeness: "COMPLETE_SELECTION",
              qualifiers: {},
            },
          ],
        }),
      );
    }

    const poCreate = byId.get("purchase_orders.create_draft");
    if (
      poCreate &&
      (neededPredicates.has("PURCHASE_ORDER_PREVIEW_AVAILABLE") ||
        neededPredicates.has("PURCHASE_ORDER_DRAFTS_CREATED")) &&
      intent.normalizedStockTarget
    ) {
      // IF-037: PREPARE stage produces ONLY PURCHASE_ORDER_PREVIEW_AVAILABLE
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: poCreate,
          candidateKey: `purchase_orders.create_draft:PREPARE:${scopes.inventoryScopeId}`,
          domain: "PURCHASE_ORDERS",
          scopeId: scopes.inventoryScopeId,
          concreteInput: {
            mode: "PREPARE",
            request: {
              threshold: intent.normalizedStockTarget.threshold,
              targetStock: intent.normalizedStockTarget.targetStock,
              activeOnly: intent.normalizedStockTarget.activeOnly,
              ...(intent.resolvedEntities.productIds.length > 0
                ? { productIds: intent.resolvedEntities.productIds }
                : {}),
              ...(intent.resolvedEntities.supplierIds.length > 0
                ? { supplierIds: intent.resolvedEntities.supplierIds }
                : {}),
              ...(typeof filters.categorySlug === "string"
                ? { categorySlug: filters.categorySlug }
                : {}),
            },
          },
          effects: [
            {
              predicate: "PURCHASE_ORDER_PREVIEW_AVAILABLE",
              domain: "PURCHASE_ORDERS",
              scopeId: scopes.inventoryScopeId,
              completeness: "COMPLETE_SELECTION",
              qualifiers: {},
            },
          ],
          requiresFutureApprovalOverride: false,
        }),
      );

      // IF-037: EXECUTE continuation stage requires PURCHASE_ORDER_PREVIEW_AVAILABLE + future approval
      if (neededPredicates.has("PURCHASE_ORDER_DRAFTS_CREATED")) {
        candidates.push(
          buildCandidateFromMeta({
            registry,
            meta: poCreate,
            candidateKey: `purchase_orders.create_draft:EXECUTE:${scopes.inventoryScopeId}`,
            domain: "PURCHASE_ORDERS",
            scopeId: scopes.inventoryScopeId,
            concreteInput: {
              mode: "EXECUTE",
            },
            symbolicBindings: [
              {
                targetInput: "confirmationId",
                requiredPortType: "CONFIRMATION_ID",
                requiredFactPredicate: "PURCHASE_ORDER_PREVIEW_AVAILABLE",
                scopeId: scopes.inventoryScopeId,
              },
            ],
            extraPreconditions: [
              {
                factType: "PURCHASE_ORDER_PREVIEW_AVAILABLE",
                preconditionClass: "DATA_DEPENDENCY",
                scopeKeys: ["threshold", "targetStock"],
                required: true,
                description: "PO draft execution requires an exact PREPARE preview first.",
              },
            ],
            effects: [
              {
                predicate: "PURCHASE_ORDER_DRAFTS_CREATED",
                domain: "PURCHASE_ORDERS",
                scopeId: scopes.inventoryScopeId,
                completeness: "COMPLETE_SELECTION",
                qualifiers: {},
              },
            ],
            requiresFutureApprovalOverride: true,
          }),
        );
      }
    }
  }

  // SUPPLIERS
  if (neededDomains.has("SUPPLIERS")) {
    const supResolve = byId.get("suppliers.resolve");
    if (supResolve) {
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: supResolve,
          candidateKey: `suppliers.resolve:${scopes.supplierScopeId}`,
          domain: "SUPPLIERS",
          scopeId: scopes.supplierScopeId,
          concreteInput: {
            ...(intent.resolvedEntities.supplierIds.length > 0
              ? { supplierIds: intent.resolvedEntities.supplierIds }
              : {}),
            ...(intent.resolvedEntities.productIds.length > 0
              ? { productIds: intent.resolvedEntities.productIds }
              : {}),
          },
          effects: [
            {
              predicate: "SUPPLIERS_RESOLVED",
              domain: "SUPPLIERS",
              scopeId: scopes.supplierScopeId,
              completeness: "COMPLETE_SELECTION",
              qualifiers: {},
            },
          ],
        }),
      );
    }
  }

  // ORDERS
  if (neededDomains.has("ORDERS")) {
    const ordersSearch = byId.get("orders.search");
    if (ordersSearch) {
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: ordersSearch,
          candidateKey: `orders.search:${scopes.orderScopeId}`,
          domain: "ORDERS",
          scopeId: scopes.orderScopeId,
          concreteInput: {
            ...(typeof filters.status === "string" ? { status: filters.status } : {}),
            ...(dateFrom ? { from: dateFrom } : {}),
            ...(dateTo ? { to: dateTo } : {}),
            ...moneyBounds,
          },
          effects: [
            {
              predicate: "ORDER_MATCHES_AVAILABLE",
              domain: "ORDERS",
              scopeId: scopes.orderScopeId,
              completeness: "BOUNDED_PAGE",
              qualifiers: {},
            },
          ],
        }),
      );
    }
  }

  // PAYMENTS
  if (neededDomains.has("PAYMENTS")) {
    const paySearch = byId.get("payments.search");
    if (paySearch && neededPredicates.has("PAYMENT_MATCHES_AVAILABLE")) {
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: paySearch,
          candidateKey: `payments.search:${scopes.paymentScopeId}`,
          domain: "PAYMENTS",
          scopeId: scopes.paymentScopeId,
          concreteInput: {
            ...(typeof filters.status === "string" ? { status: filters.status } : {}),
            ...(typeof filters.method === "string" ? { method: filters.method } : {}),
            ...(typeof filters.failureCode === "string"
              ? { failureCode: filters.failureCode }
              : {}),
            ...(dateFrom ? { from: dateFrom } : {}),
            ...(dateTo ? { to: dateTo } : {}),
            ...moneyBounds,
          },
          effects: [
            {
              predicate: "PAYMENT_MATCHES_AVAILABLE",
              domain: "PAYMENTS",
              scopeId: scopes.paymentScopeId,
              completeness: "BOUNDED_PAGE",
              qualifiers: {},
            },
          ],
        }),
      );
    }

    const payAnalyze = byId.get("payments.analyze_failures");
    if (payAnalyze && neededPredicates.has("PAYMENT_FAILURES_ANALYZED")) {
      const mf = intent.normalizedMoneyFilter;
      const thresholdNum = mf?.amountInr ? Number(mf.amountInr) : undefined;
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: payAnalyze,
          candidateKey: `payments.analyze_failures:${scopes.paymentScopeId}`,
          domain: "PAYMENTS",
          scopeId: scopes.paymentScopeId,
          concreteInput: {
            ...(dateFrom ? { from: dateFrom } : {}),
            ...(dateTo ? { to: dateTo } : {}),
            ...(typeof filters.method === "string" ? { method: filters.method } : {}),
            ...(typeof filters.failureCode === "string"
              ? { failureCode: filters.failureCode }
              : {}),
            ...(mf ? { amountOperator: mf.operator } : {}),
            ...(thresholdNum !== undefined && Number.isFinite(thresholdNum)
              ? { thresholdAmountInr: thresholdNum }
              : {}),
          },
          effects: [
            {
              predicate: "PAYMENT_FAILURES_ANALYZED",
              domain: "PAYMENTS",
              scopeId: scopes.paymentScopeId,
              completeness: "AGGREGATE_COMPLETE",
              qualifiers: {},
            },
          ],
        }),
      );
    }
  }

  // SALES
  if (neededDomains.has("SALES")) {
    const salesSummary = byId.get("sales.get_summary");
    if (salesSummary) {
      if (intent.objectiveType === "SALES_SUMMARY") {
        candidates.push(
          buildCandidateFromMeta({
            registry,
            meta: salesSummary,
            candidateKey: `sales.get_summary:${scopes.salesScopeId}`,
            domain: "SALES",
            scopeId: scopes.salesScopeId,
            concreteInput: {
              ...(dateFrom ? { from: dateFrom } : {}),
              ...(dateTo ? { to: dateTo } : {}),
              ...(typeof filters.topLimit === "number"
                ? { includeTopProductsLimit: filters.topLimit }
                : {}),
              ...(typeof filters.categorySlug === "string"
                ? { categorySlug: filters.categorySlug }
                : {}),
            },
            effects: [
              {
                predicate: "SALES_SUMMARY_AVAILABLE",
                domain: "SALES",
                scopeId: scopes.salesScopeId,
                completeness: "AGGREGATE_COMPLETE",
                qualifiers: {},
              },
            ],
          }),
        );
      }

      if (intent.objectiveType === "SALES_COMPARISON" && intent.resolvedComparisonPeriodB) {
        candidates.push(
          buildCandidateFromMeta({
            registry,
            meta: salesSummary,
            candidateKey: `sales.get_summary:periodB:${scopes.salesPeriodBScopeId}`,
            domain: "SALES",
            scopeId: scopes.salesPeriodBScopeId,
            concreteInput: {
              from: intent.resolvedComparisonPeriodB.fromUtcIso,
              to: intent.resolvedComparisonPeriodB.toExclusiveUtcIso,
              includeTopProductsLimit: typeof filters.topLimit === "number" ? filters.topLimit : 5,
            },
            effects: [
              {
                predicate: "SALES_SUMMARY_AVAILABLE",
                domain: "SALES",
                scopeId: scopes.salesPeriodBScopeId,
                completeness: "AGGREGATE_COMPLETE",
                qualifiers: { period: "B" },
              },
            ],
          }),
        );
      }
    }

    const salesCompare = byId.get("sales.compare");
    if (
      salesCompare &&
      neededPredicates.has("SALES_COMPARISON_AVAILABLE") &&
      intent.resolvedComparisonPeriodA &&
      intent.resolvedComparisonPeriodB
    ) {
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: salesCompare,
          candidateKey: `sales.compare:${scopes.salesScopeId}`,
          domain: "SALES",
          scopeId: scopes.salesScopeId,
          concreteInput: {
            periodA: {
              from: intent.resolvedComparisonPeriodA.fromUtcIso,
              to: intent.resolvedComparisonPeriodA.toExclusiveUtcIso,
              label: "Period A",
            },
            periodB: {
              from: intent.resolvedComparisonPeriodB.fromUtcIso,
              to: intent.resolvedComparisonPeriodB.toExclusiveUtcIso,
              label: "Period B",
            },
          },
          effects: [
            {
              predicate: "SALES_COMPARISON_AVAILABLE",
              domain: "SALES",
              scopeId: scopes.salesScopeId,
              completeness: "AGGREGATE_COMPLETE",
              qualifiers: {},
            },
          ],
        }),
      );
    }
  }

  // REPORTS
  if (neededDomains.has("REPORTS")) {
    const repGen = byId.get("reports.generate");
    if (repGen && neededPredicates.has("REPORT_GENERATED")) {
      const reportType =
        typeof filters.reportType === "string"
          ? filters.reportType
          : intent.objectiveType === "PAYMENT_INVESTIGATION" ||
              intent.objectiveType === "PAYMENT_SEARCH"
            ? "FAILED_PAYMENTS"
            : intent.objectiveType === "INVENTORY_REPLENISHMENT" ||
                intent.objectiveType === "INVENTORY_SEARCH"
              ? "INVENTORY_REPLENISHMENT"
              : "SALES_SUMMARY";

      let reportFilters: Record<string, unknown>;
      if (reportType === "FAILED_PAYMENTS") {
        const mf = intent.normalizedMoneyFilter;
        const thresholdNum = mf?.amountInr ? Number(mf.amountInr) : 0;
        reportFilters = {
          amountOperator: mf?.operator ?? "GT",
          thresholdAmountInr: Number.isFinite(thresholdNum) ? thresholdNum : 0,
          ...(typeof filters.method === "string" ? { method: filters.method } : {}),
          ...(typeof filters.failureCode === "string" ? { failureCode: filters.failureCode } : {}),
          ...(dateFrom ? { from: dateFrom } : {}),
          ...(dateTo ? { to: dateTo } : {}),
        };
      } else if (reportType === "INVENTORY_REPLENISHMENT") {
        reportFilters = {
          threshold: intent.normalizedStockTarget?.threshold ?? 10,
          targetStock: intent.normalizedStockTarget?.targetStock ?? 50,
          ...(typeof filters.categorySlug === "string"
            ? { categorySlug: filters.categorySlug }
            : {}),
          activeOnly: intent.normalizedStockTarget?.activeOnly ?? true,
        };
      } else {
        reportFilters = {
          ...(dateFrom ? { from: dateFrom } : {}),
          ...(dateTo ? { to: dateTo } : {}),
          ...(typeof filters.categorySlug === "string"
            ? { categorySlug: filters.categorySlug }
            : {}),
        };
      }

      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: repGen,
          candidateKey: `reports.generate:${scopes.reportScopeId}`,
          domain: "REPORTS",
          scopeId: scopes.reportScopeId,
          concreteInput: {
            reportType,
            format: typeof filters.format === "string" ? filters.format : "CSV",
            filters: reportFilters,
          },
          effects: [
            {
              predicate: "REPORT_GENERATED",
              domain: "REPORTS",
              scopeId: scopes.reportScopeId,
              completeness: "AGGREGATE_COMPLETE",
              qualifiers: {},
            },
          ],
        }),
      );
    }

    const repExport = byId.get("reports.export");
    if (repExport && neededPredicates.has("REPORT_ARTIFACT_AVAILABLE")) {
      const existingReportId = intent.resolvedEntities.reportId;
      candidates.push(
        buildCandidateFromMeta({
          registry,
          meta: repExport,
          candidateKey: `reports.export:${scopes.reportScopeId}`,
          domain: "REPORTS",
          scopeId: scopes.reportScopeId,
          concreteInput: existingReportId ? { reportId: existingReportId } : {},
          symbolicBindings: existingReportId
            ? []
            : [
                {
                  targetInput: "reportId",
                  requiredPortType: "REPORT_ID",
                  requiredFactPredicate: "REPORT_GENERATED",
                  scopeId: scopes.reportScopeId,
                },
              ],
          effects: [
            {
              predicate: "REPORT_ARTIFACT_AVAILABLE",
              domain: "REPORTS",
              scopeId: scopes.reportScopeId,
              completeness: "COMPLETE_SELECTION",
              qualifiers: {},
            },
          ],
        }),
      );
    }
  }

  return candidates;
}
