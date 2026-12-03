import { z } from "zod";

export const ACTION_IDS = [
  "products.search",
  "products.compare",
  "products.update_price",
  "inventory.search",
  "inventory.calculate_reorder",
  "suppliers.resolve",
  "purchase_orders.create_draft",
  "orders.search",
  "payments.search",
  "payments.analyze_failures",
  "sales.get_summary",
  "sales.compare",
  "reports.generate",
  "reports.export",
] as const;

export type ActionId = (typeof ACTION_IDS)[number];
export const actionIdSchema = z.enum(ACTION_IDS);

export const ACTION_CATEGORIES = [
  "PRODUCTS",
  "INVENTORY",
  "SUPPLIERS",
  "ORDERS",
  "PAYMENTS",
  "SALES",
  "PURCHASE_ORDERS",
  "REPORTS",
] as const;

export type ActionCategory = (typeof ACTION_CATEGORIES)[number];
export const actionCategorySchema = z.enum(ACTION_CATEGORIES);

export const ACTION_SIDE_EFFECTS = [
  "READ_ONLY",
  "BUSINESS_MUTATION",
  "ARTIFACT_CREATION",
  "ARTIFACT_ACCESS",
] as const;

export type ActionSideEffect = (typeof ACTION_SIDE_EFFECTS)[number];
export const actionSideEffectSchema = z.enum(ACTION_SIDE_EFFECTS);

export const ACTION_RISK_LEVELS = ["LOW", "MEDIUM", "HIGH"] as const;
export type ActionRiskLevel = (typeof ACTION_RISK_LEVELS)[number];
export const actionRiskLevelSchema = z.enum(ACTION_RISK_LEVELS);

export const ACTION_APPROVAL_POLICIES = ["NOT_REQUIRED", "REQUIRED", "CONDITIONAL"] as const;
export type ActionApprovalPolicy = (typeof ACTION_APPROVAL_POLICIES)[number];
export const actionApprovalPolicySchema = z.enum(ACTION_APPROVAL_POLICIES);

export const ACTION_IDEMPOTENCY_POLICIES = ["NOT_REQUIRED", "REQUIRED", "CONDITIONAL"] as const;
export type ActionIdempotencyPolicy = (typeof ACTION_IDEMPOTENCY_POLICIES)[number];
export const actionIdempotencyPolicySchema = z.enum(ACTION_IDEMPOTENCY_POLICIES);

export const ACTION_VERIFICATION_STRATEGIES = [
  "RECORD_READBACK",
  "FILTER_SCHEMA_CHECK",
  "REPORT_ARTIFACT_CHECK",
] as const;

export type ActionVerificationStrategy = (typeof ACTION_VERIFICATION_STRATEGIES)[number];
export const actionVerificationStrategySchema = z.enum(ACTION_VERIFICATION_STRATEGIES);

export const ACTION_VERIFICATION_STATUSES = [
  "VERIFIED",
  "FAILED",
  "NOT_VERIFIED",
  "NOT_APPLICABLE",
] as const;

export type ActionVerificationStatus = (typeof ACTION_VERIFICATION_STATUSES)[number];
export const actionVerificationStatusSchema = z.enum(ACTION_VERIFICATION_STATUSES);

export const ACTION_FACT_TYPES = [
  "PRODUCTS_RESOLVED",
  "INVENTORY_MATCHES_AVAILABLE",
  "REPLENISHMENT_CALCULATED",
  "SUPPLIERS_RESOLVED",
  "ORDER_MATCHES_AVAILABLE",
  "PAYMENT_MATCHES_AVAILABLE",
  "PAYMENT_FAILURES_ANALYZED",
  "SALES_SUMMARY_AVAILABLE",
  "SALES_COMPARISON_AVAILABLE",
  "PRICE_PREVIEW_AVAILABLE",
  "PURCHASE_ORDER_PREVIEW_AVAILABLE",
  "BUSINESS_CHANGE_APPROVED",
  "PRODUCT_PRICES_UPDATED",
  "PURCHASE_ORDER_DRAFTS_CREATED",
  "REPORT_GENERATED",
  "REPORT_ARTIFACT_AVAILABLE",
] as const;

export type ActionFactType = (typeof ACTION_FACT_TYPES)[number];
export const actionFactTypeSchema = z.enum(ACTION_FACT_TYPES);

export const ACTION_ERROR_CODES = {
  ACTION_NOT_FOUND: "ACTION_NOT_FOUND",
  ACTION_ALREADY_REGISTERED: "ACTION_ALREADY_REGISTERED",
  ACTION_DEFINITION_INVALID: "ACTION_DEFINITION_INVALID",
  ACTION_INPUT_INVALID: "ACTION_INPUT_INVALID",
  ACTION_OUTPUT_INVALID: "ACTION_OUTPUT_INVALID",
  ACTION_PERMISSION_DENIED: "ACTION_PERMISSION_DENIED",
  ACTION_PRECONDITION_UNSATISFIED: "ACTION_PRECONDITION_UNSATISFIED",
  ACTION_APPROVAL_REQUIRED: "ACTION_APPROVAL_REQUIRED",
  ACTION_APPROVAL_INVALID: "ACTION_APPROVAL_INVALID",
  ACTION_CONFLICT: "ACTION_CONFLICT",
  ACTION_TIMEOUT: "ACTION_TIMEOUT",
  ACTION_DEPENDENCY_UNAVAILABLE: "ACTION_DEPENDENCY_UNAVAILABLE",
  ACTION_VERIFICATION_FAILED: "ACTION_VERIFICATION_FAILED",
  ACTION_EXECUTION_FAILED: "ACTION_EXECUTION_FAILED",
  ACTION_OUTCOME_UNKNOWN: "ACTION_OUTCOME_UNKNOWN",
} as const;

export type ActionErrorCode = (typeof ACTION_ERROR_CODES)[keyof typeof ACTION_ERROR_CODES];
