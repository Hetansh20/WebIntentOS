import {
  purchaseOrdersCreateDraftInputSchema,
  purchaseOrdersCreateDraftOutputSchema,
} from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
import { defineAction, type AnyActionDefinition } from "../action.types.js";
import type { z } from "zod";

export function createPurchaseOrderActions(
  services: BusinessServicesBundle,
): AnyActionDefinition[] {
  const purchaseOrdersCreateDraft = defineAction({
    id: "purchase_orders.create_draft",
    version: 1,
    title: "Create Draft Purchase Orders",
    description:
      "Prepare supplier-grouped draft purchase order previews or persist approved internal DRAFT purchase orders.",
    category: "PURCHASE_ORDERS",
    inputSchema: purchaseOrdersCreateDraftInputSchema,
    outputSchema: purchaseOrdersCreateDraftOutputSchema,
    requiredPermissions: ["purchase_orders:create", "inventory:read", "suppliers:read"],
    riskLevel: "HIGH",
    sideEffect: "BUSINESS_MUTATION",
    approvalPolicy: "REQUIRED",
    preconditions: [
      {
        factType: "REPLENISHMENT_CALCULATED",
        preconditionClass: "DATA_DEPENDENCY",
        scopeKeys: ["threshold", "targetStock", "categorySlug", "productIds"],
        required: false,
        description: "Replenishment thresholds or eligible products evaluated.",
      },
      {
        factType: "SUPPLIERS_RESOLVED",
        preconditionClass: "DATA_DEPENDENCY",
        scopeKeys: ["supplierIds"],
        required: false,
        description: "Active supplier groupings resolved.",
      },
      {
        factType: "BUSINESS_CHANGE_APPROVED",
        preconditionClass: "SECURITY_APPROVAL",
        scopeKeys: ["confirmationId"],
        required: true,
        description: "EXECUTE stage requires a server-validated approval capability.",
      },
    ],
    effects: [
      {
        factType: "PURCHASE_ORDER_PREVIEW_AVAILABLE",
        scopeKeys: ["threshold", "targetStock"],
        description: "Supplier-grouped draft preview generated without modifying inventory.",
      },
      {
        factType: "PURCHASE_ORDER_DRAFTS_CREATED",
        scopeKeys: ["confirmationId"],
        description: "Internal DRAFT PurchaseOrder records persisted in PostgreSQL.",
      },
    ],
    inputPorts: [
      {
        key: "request",
        type: "JSON_FILTER",
        required: false,
        description:
          "Replenishment thresholds and optional product/supplier filters (PREPARE mode)",
      },
      {
        key: "confirmationId",
        type: "UUID",
        required: false,
        description: "Server-issued confirmation UUID (EXECUTE mode)",
      },
    ],
    outputPorts: [
      {
        key: "preview",
        type: "JSON_FILTER",
        description: "Supplier-grouped draft preview payload",
      },
      {
        key: "result",
        type: "JSON_FILTER",
        description: "Verified created DRAFT PurchaseOrders",
      },
    ],
    dependencies: [
      {
        actionId: "inventory.calculate_reorder",
        optional: true,
        outputPortKey: "supplierGroups",
        targetInputKey: "request",
        compatibleTypes: ["JSON_FILTER"],
      },
      {
        actionId: "suppliers.resolve",
        optional: true,
        outputPortKey: "suppliers",
        targetInputKey: "request",
        compatibleTypes: ["JSON_FILTER"],
      },
    ],
    cost: createActionCost({
      baseCost: 1,
      databaseCost: 2,
      computationCost: 0,
      mutationCost: 1,
      interactionCost: 1,
    }),
    timeoutMs: 12_000,
    retryPolicy: {
      retryable: true,
      maxAttempts: 2,
      retryableErrorCodes: ["ACTION_TIMEOUT"],
      backoffStrategy: "FIXED",
      backoffMs: 500,
      requiresStateVerificationBeforeRetry: true,
      requiresIdempotencyKey: true,
    },
    idempotency: {
      policy: "REQUIRED",
      scopeDescription:
        "Scoped by confirmationId and Idempotency-Key in OperationConfirmationService.",
      keyHeaderSupported: true,
    },
    verification: {
      strategy: "RECORD_READBACK",
      mutatesState: true,
      readbackChecks: [
        "Created PurchaseOrder rows have status === DRAFT",
        "Supplier grouping matches preview snapshot",
        "Inventory quantityOnHand remains unchanged",
      ],
    },
    businessServiceName:
      "PurchaseOrdersService.previewPurchaseOrderDrafts / confirmPurchaseOrderDrafts",
    handler: async (input: z.infer<typeof purchaseOrdersCreateDraftInputSchema>, ctx) => {
      const bCtx = toBusinessAuthorizationContext(ctx);
      if (input.mode === "PREPARE") {
        const preview = await services.purchaseOrdersService.previewPurchaseOrderDrafts(
          bCtx,
          input.request,
        );
        return { stage: "PREVIEW" as const, preview };
      }
      const result = await services.purchaseOrdersService.confirmPurchaseOrderDrafts(bCtx, {
        confirmationId: input.confirmationId,
        ...(input.notes ? { notes: input.notes } : {}),
      });
      return { stage: "EXECUTED" as const, result };
    },
  });

  return [purchaseOrdersCreateDraft];
}
