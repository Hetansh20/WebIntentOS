import type {
  ActionId,
  IntentObjectiveType,
  IntentOutputType,
  PermissionCode,
  ProviderIntentOutput,
} from "@intentflow/shared";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";

export interface IntentPolicyEvaluation {
  candidateActionIds: ActionId[];
  requiredPermissions: PermissionCode[];
  missingPermissions: PermissionCode[];
  allowed: boolean;
  requiresHumanApproval: boolean;
  autonomousExecutionBlockedByPhase: boolean;
}

export function mapObjectiveToCandidateActions(
  objectiveType: IntentObjectiveType,
  subObjectives: readonly IntentObjectiveType[],
  requestedOutputs: readonly IntentOutputType[],
): ActionId[] {
  const actions = new Set<ActionId>();
  const goals = new Set<IntentObjectiveType>([objectiveType, ...subObjectives]);

  for (const goal of goals) {
    switch (goal) {
      case "PRODUCT_SEARCH":
        actions.add("products.search");
        break;
      case "PRODUCT_COMPARISON":
        actions.add("products.compare");
        break;
      case "PRODUCT_PRICE_UPDATE":
        actions.add("products.update_price");
        break;
      case "INVENTORY_SEARCH":
        actions.add("inventory.search");
        break;
      case "INVENTORY_REPLENISHMENT":
        actions.add("inventory.calculate_reorder");
        break;
      case "SUPPLIER_RESOLUTION":
        actions.add("suppliers.resolve");
        break;
      case "PURCHASE_ORDER_DRAFT":
        actions.add("inventory.calculate_reorder");
        actions.add("purchase_orders.create_draft");
        break;
      case "ORDER_SEARCH":
        actions.add("orders.search");
        break;
      case "PAYMENT_SEARCH":
        actions.add("payments.search");
        break;
      case "PAYMENT_INVESTIGATION":
        actions.add("payments.analyze_failures");
        if (requestedOutputs.includes("MATCHING_RECORDS")) {
          actions.add("payments.search");
        }
        break;
      case "SALES_SUMMARY":
        actions.add("sales.get_summary");
        break;
      case "SALES_COMPARISON":
        actions.add("sales.compare");
        break;
      case "REPORT_GENERATION":
        actions.add("reports.generate");
        break;
      case "REPORT_EXPORT":
        actions.add("reports.export");
        break;
      default:
        break;
    }
  }

  if (requestedOutputs.includes("CSV_REPORT")) {
    actions.add("reports.generate");
  }
  if (requestedOutputs.includes("REPORT_DOWNLOAD_LINK")) {
    actions.add("reports.export");
  }

  return [...actions];
}

export function evaluateIntentPermissions(params: {
  registry: ActionRegistry;
  permissionEngine: PermissionEngine;
  actor: AuthenticatedUser;
  objectiveType: IntentObjectiveType;
  subObjectives: readonly IntentObjectiveType[];
  requestedOutputs: readonly IntentOutputType[];
  parameters: ProviderIntentOutput["parameters"];
}): IntentPolicyEvaluation {
  const candidateActionIds = mapObjectiveToCandidateActions(
    params.objectiveType,
    params.subObjectives,
    params.requestedOutputs,
  );

  const requiredSet = new Set<PermissionCode>(["workflows:create"]);
  let requiresHumanApproval = false;
  let autonomousExecutionBlockedByPhase = false;

  for (const actionId of candidateActionIds) {
    const meta = params.registry.getPublicMetadata(actionId);
    for (const perm of meta.requiredPermissions) {
      requiredSet.add(perm);
    }
    if (meta.approvalPolicy === "REQUIRED") {
      requiresHumanApproval = true;
    }
    if (meta.approvalPolicy === "REQUIRED" && meta.sideEffect === "BUSINESS_MUTATION") {
      autonomousExecutionBlockedByPhase = true;
    }
  }

  // Dynamic source-data permissions for reports.generate & supplier filters
  if (candidateActionIds.includes("reports.generate")) {
    if (
      params.objectiveType === "PAYMENT_INVESTIGATION" ||
      params.parameters.reportType === "FAILED_PAYMENTS"
    ) {
      requiredSet.add("payments:read");
    } else if (
      params.objectiveType === "INVENTORY_REPLENISHMENT" ||
      params.parameters.reportType === "INVENTORY_REPLENISHMENT"
    ) {
      requiredSet.add("inventory:read");
    } else if (
      params.objectiveType === "SALES_SUMMARY" ||
      params.objectiveType === "SALES_COMPARISON" ||
      params.parameters.reportType === "SALES_SUMMARY"
    ) {
      requiredSet.add("sales:read");
    }
  }

  if (
    params.parameters.categoryNameOrSlug ||
    params.parameters.productNames?.length ||
    params.parameters.productSkus?.length
  )
    requiredSet.add("products:read");
  if (
    params.parameters.supplierNameOrCode ||
    params.parameters.groupBySupplier ||
    params.requestedOutputs.some(
      (o) => o === "SUPPLIER_LIST" || o === "PURCHASE_ORDER_DRAFT_PREVIEW",
    )
  ) {
    requiredSet.add("suppliers:read");
  }

  const requiredPermissions = [...requiredSet];
  const decision = params.permissionEngine.evaluatePermissions(params.actor, requiredPermissions);

  return {
    candidateActionIds,
    requiredPermissions,
    missingPermissions: decision.missingPermissions as PermissionCode[],
    allowed: decision.allowed,
    requiresHumanApproval,
    autonomousExecutionBlockedByPhase,
  };
}
