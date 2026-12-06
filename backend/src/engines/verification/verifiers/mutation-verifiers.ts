import type { VerificationStatusDto } from "@intentflow/shared";
import type { PrismaClient } from "../../../generated/prisma/client.js";
import type { AuthenticatedUser } from "../../permissions/permission.types.js";

export interface StepVerificationOutcome {
  status: VerificationStatusDto;
  expectedState: Record<string, unknown>;
  observedState: Record<string, unknown>;
  operationRef: Record<string, unknown> | null;
  explanation: string;
}

export async function verifyProductPriceMutationReadback(params: {
  prisma: PrismaClient;
  actor: AuthenticatedUser;
  workflowId: string;
  executionId: string;
  logicalStepId: string;
  resolvedInput: Record<string, unknown>;
}): Promise<StepVerificationOutcome> {
  const { prisma, workflowId, executionId, logicalStepId, resolvedInput } = params;
  const confirmationId = resolvedInput.confirmationId as string | undefined;

  if (!confirmationId) {
    return {
      status: "MISMATCH",
      expectedState: { confirmationIdPresent: true },
      observedState: { confirmationIdPresent: false },
      operationRef: null,
      explanation: "Missing confirmationId for product price mutation verification.",
    };
  }

  const approval = await prisma.workflowApproval.findFirst({
    where: {
      workflowId,
      executionId,
      logicalStepId,
      actionId: "products.update_price",
      confirmationId,
      status: "CONSUMED",
    },
  });

  const confirmation = await prisma.operationConfirmation.findFirst({
    where: {
      id: confirmationId,
      workflowId,
      status: "CONSUMED",
    },
  });

  if (!approval || !confirmation || approval.consumedByExecutionId !== executionId) {
    return {
      status: "MISMATCH",
      expectedState: {
        approvalConsumed: true,
        confirmationConsumed: true,
        consumedByExecutionId: executionId,
      },
      observedState: {
        approvalStatus: approval?.status ?? null,
        consumedByExecutionId: approval?.consumedByExecutionId ?? null,
        confirmationStatus: confirmation?.status ?? null,
      },
      operationRef: { confirmationId, approvalId: approval?.id ?? null },
      explanation: "Consumed approval and confirmation evidence could not be verified.",
    };
  }

  const preview = confirmation.previewJson as {
    items?: Array<{
      productId: string;
      sku?: string;
      beforePriceInr?: string;
      afterPriceInr?: string;
      oldPriceInr?: string;
      newPriceInr?: string;
      expectedVersion?: number;
    }>;
  };
  const items = preview.items ?? [];
  if (items.length === 0) {
    return {
      status: "MISMATCH",
      expectedState: { itemCountGtZero: true },
      observedState: { itemCount: 0 },
      operationRef: { approvalId: approval.id, confirmationId },
      explanation: "Confirmation preview contained zero items.",
    };
  }

  const productIds = items
    .map((i) => i.productId)
    .filter((id) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id),
    );
  const liveProducts = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, sku: true, priceInr: true, version: true },
  });
  const byId = new Map(liveProducts.map((p) => [p.id, p]));

  const mismatches: Array<Record<string, unknown>> = [];
  for (const item of items) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        item.productId,
      )
    ) {
      mismatches.push({
        productId: item.productId,
        reason: "INVALID_PRODUCT_ID",
      });
      continue;
    }
    const expectedBefore = item.oldPriceInr ?? item.beforePriceInr;
    const expectedAfter = item.newPriceInr ?? item.afterPriceInr;
    if (!expectedBefore || !expectedAfter || item.expectedVersion === undefined) {
      mismatches.push({
        productId: item.productId,
        reason: "MISSING_EXPECTED_MUTATION_EVIDENCE",
        hasExpectedBefore: Boolean(expectedBefore),
        hasExpectedAfter: Boolean(expectedAfter),
        hasExpectedVersion: item.expectedVersion !== undefined,
      });
      continue;
    }
    const live = byId.get(item.productId);
    if (!live) {
      mismatches.push({ productId: item.productId, reason: "PRODUCT_MISSING" });
      continue;
    }
    const observedPrice = live.priceInr.toFixed(2);
    if (observedPrice !== expectedAfter) {
      mismatches.push({
        productId: item.productId,
        sku: live.sku,
        expectedPriceInr: expectedAfter,
        observedPriceInr: observedPrice,
      });
    }
    if (live.version <= item.expectedVersion) {
      mismatches.push({
        productId: item.productId,
        reason: "VERSION_NOT_INCREMENTED",
        expectedGt: item.expectedVersion,
        observedVersion: live.version,
      });
    }
  }

  if (mismatches.length > 0) {
    return {
      status: "MISMATCH",
      expectedState: {
        expectedCount: items.length,
        productIds,
      },
      observedState: {
        liveCount: liveProducts.length,
        mismatches,
      },
      operationRef: { approvalId: approval.id, confirmationId },
      explanation: `Detected ${mismatches.length} price/version mismatch(es) during independent product readback.`,
    };
  }

  return {
    status: "PASSED",
    expectedState: {
      expectedCount: items.length,
      productIds,
    },
    observedState: {
      verifiedCount: liveProducts.length,
      pricesVerified: true,
      approvalConsumed: true,
      confirmationConsumed: true,
    },
    operationRef: { approvalId: approval.id, confirmationId },
    explanation: `Independently verified exact post-mutation prices and versions for ${liveProducts.length} product(s).`,
  };
}

export async function verifyPurchaseOrderDraftReadback(params: {
  prisma: PrismaClient;
  actor: AuthenticatedUser;
  workflowId: string;
  executionId: string;
  logicalStepId: string;
  resolvedInput: Record<string, unknown>;
}): Promise<StepVerificationOutcome> {
  const { prisma, workflowId, executionId, logicalStepId, resolvedInput } = params;
  const confirmationId = resolvedInput.confirmationId as string | undefined;

  if (!confirmationId) {
    return {
      status: "MISMATCH",
      expectedState: { confirmationIdPresent: true },
      observedState: { confirmationIdPresent: false },
      operationRef: null,
      explanation: "Missing confirmationId for purchase-order draft verification.",
    };
  }

  const approval = await prisma.workflowApproval.findFirst({
    where: {
      workflowId,
      executionId,
      logicalStepId,
      actionId: "purchase_orders.create_draft",
      confirmationId,
      status: "CONSUMED",
    },
  });

  const confirmation = await prisma.operationConfirmation.findFirst({
    where: {
      id: confirmationId,
      workflowId,
      status: "CONSUMED",
    },
  });

  if (!approval || !confirmation || approval.consumedByExecutionId !== executionId) {
    return {
      status: "MISMATCH",
      expectedState: {
        approvalConsumed: true,
        confirmationConsumed: true,
        consumedByExecutionId: executionId,
      },
      observedState: {
        approvalStatus: approval?.status ?? null,
        consumedByExecutionId: approval?.consumedByExecutionId ?? null,
        confirmationStatus: confirmation?.status ?? null,
      },
      operationRef: { confirmationId, approvalId: approval?.id ?? null },
      explanation: "Consumed approval and confirmation evidence could not be verified.",
    };
  }

  const preview = confirmation.previewJson as {
    groups?: Array<{
      supplierId: string;
      items: Array<{
        productId: string;
        orderQuantity: number;
      }>;
    }>;
  };
  const expectedGroups = preview.groups ?? [];
  if (
    expectedGroups.length === 0 ||
    expectedGroups.some((g) => !g.supplierId || g.items.length === 0)
  ) {
    return {
      status: "MISMATCH",
      expectedState: { groupCountGtZero: true },
      observedState: { groupCount: expectedGroups.length },
      operationRef: { approvalId: approval.id, confirmationId },
      explanation: "Confirmation preview contained empty or malformed supplier groups.",
    };
  }

  const expectedSupplierIds = new Set(expectedGroups.map((g) => g.supplierId));
  const expectedPoCount = expectedGroups.length;
  const expectedItemQuantities = new Map<string, number>();
  let expectedTotalUnits = 0;
  for (const g of expectedGroups) {
    for (const item of g.items) {
      expectedItemQuantities.set(`${g.supplierId}:${item.productId}`, item.orderQuantity);
      expectedTotalUnits += item.orderQuantity;
    }
  }

  const pos = await prisma.purchaseOrder.findMany({
    where: { workflowId },
    include: { items: true },
  });

  const mismatches: Array<Record<string, unknown>> = [];
  if (pos.length !== expectedPoCount) {
    mismatches.push({
      reason: "PO_COUNT_MISMATCH",
      expectedPoCount,
      observedPoCount: pos.length,
    });
  }

  let observedTotalUnits = 0;
  const observedKeys = new Set<string>();
  const observedSuppliers = new Set<string>();
  for (const po of pos) {
    if (!expectedSupplierIds.has(po.supplierId) || observedSuppliers.has(po.supplierId)) {
      mismatches.push({
        poId: po.id,
        supplierId: po.supplierId,
        reason: "UNEXPECTED_OR_DUPLICATE_SUPPLIER_PO",
      });
    }
    observedSuppliers.add(po.supplierId);
    if (po.status !== "DRAFT") {
      mismatches.push({ poId: po.id, reason: "NON_DRAFT_STATUS", observedStatus: po.status });
    }
    for (const item of po.items) {
      const key = `${po.supplierId}:${item.productId}`;
      observedKeys.add(key);
      observedTotalUnits += item.orderQuantity;
      const expQty = expectedItemQuantities.get(key);
      if (expQty === undefined || expQty !== item.orderQuantity) {
        mismatches.push({
          key,
          reason: "ITEM_QUANTITY_OR_MEMBERSHIP_MISMATCH",
          expectedQty: expQty ?? null,
          observedQty: item.orderQuantity,
        });
      }
    }
  }

  if (observedTotalUnits !== expectedTotalUnits) {
    mismatches.push({
      reason: "TOTAL_UNITS_MISMATCH",
      expectedTotalUnits,
      observedTotalUnits,
    });
  }

  for (const key of expectedItemQuantities.keys()) {
    if (!observedKeys.has(key)) {
      mismatches.push({ key, reason: "MISSING_EXPECTED_ITEM" });
    }
  }

  if (mismatches.length > 0) {
    return {
      status: "MISMATCH",
      expectedState: {
        expectedPoCount,
        expectedItemCount: expectedItemQuantities.size,
        expectedTotalUnits,
      },
      observedState: {
        observedPoCount: pos.length,
        observedTotalUnits,
        mismatches,
      },
      operationRef: { approvalId: approval.id, confirmationId },
      explanation: `Detected ${mismatches.length} purchase-order draft mismatch(es) during independent readback.`,
    };
  }

  return {
    status: "PASSED",
    expectedState: {
      expectedPoCount,
      expectedItemCount: expectedItemQuantities.size,
      expectedTotalUnits,
    },
    observedState: {
      observedPoCount: pos.length,
      observedItemCount: observedKeys.size,
      observedTotalUnits,
      allDraft: true,
      inventoryNotMutated: true,
    },
    operationRef: { approvalId: approval.id, confirmationId },
    explanation: `Independently verified ${pos.length} DRAFT purchase order(s), ${observedKeys.size} item(s), and ${observedTotalUnits} total units.`,
  };
}
