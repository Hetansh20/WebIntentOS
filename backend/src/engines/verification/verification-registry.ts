import {
  VERIFICATION_ERROR_CODES,
  type ActionId,
  type VerificationStrategyName,
} from "@intentflow/shared";
import { VerificationError } from "./verification.errors.js";

const ACTION_VERIFICATION_STRATEGY_MAP: Record<ActionId, VerificationStrategyName> = {
  "products.search": "PRODUCT_SEARCH_READBACK",
  "products.compare": "PRODUCT_COMPARE_READBACK",
  "products.update_price": "PRODUCT_PRICE_MUTATION_READBACK",
  "inventory.search": "INVENTORY_SEARCH_READBACK",
  "inventory.calculate_reorder": "INVENTORY_REORDER_READBACK",
  "suppliers.resolve": "SUPPLIER_RESOLVE_READBACK",
  "orders.search": "ORDER_SEARCH_READBACK",
  "payments.search": "PAYMENT_SEARCH_READBACK",
  "payments.analyze_failures": "PAYMENT_FAILURE_ANALYSIS_READBACK",
  "sales.get_summary": "SALES_SUMMARY_READBACK",
  "sales.compare": "SALES_COMPARE_READBACK",
  "purchase_orders.create_draft": "PURCHASE_ORDER_DRAFT_READBACK",
  "reports.generate": "REPORT_ARTIFACT_CHECK",
  "reports.export": "REPORT_EXPORT_CHECK",
};

export function resolveVerificationStrategy(actionId: string): VerificationStrategyName {
  const strategy = ACTION_VERIFICATION_STRATEGY_MAP[actionId as ActionId];
  if (!strategy) {
    throw new VerificationError(
      500,
      VERIFICATION_ERROR_CODES.VERIFICATION_STRATEGY_MISSING,
      `No independent verification strategy registered for action '${actionId}'.`,
    );
  }
  return strategy;
}

export function listRegisteredVerificationStrategies(): Readonly<
  Record<ActionId, VerificationStrategyName>
> {
  return Object.freeze({ ...ACTION_VERIFICATION_STRATEGY_MAP });
}
