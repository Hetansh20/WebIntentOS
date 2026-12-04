import type { ReconciliationStatusDto } from "@intentflow/shared";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";

export interface ReconciliationInput {
  prisma: PrismaClient;
  actor: AuthenticatedUser;
  workflowId: string;
  executionId: string;
  logicalStepId: string;
  actionId: string;
  idempotencyKey: string;
  resolvedInput: Record<string, unknown>;
}

export interface ReconciliationResult {
  status: ReconciliationStatusDto;
  recoveredOutput?: Record<string, unknown>;
  evidence: Record<string, unknown>;
  safeToRetry: boolean;
}

export async function reconcileUnknownStepOutcome(
  input: ReconciliationInput,
): Promise<ReconciliationResult> {
  const { prisma, actor, workflowId, executionId, logicalStepId, actionId, idempotencyKey } = input;

  if (actionId === "reports.generate") {
    const existingReport = await prisma.report.findFirst({
      where: {
        ownerUserId: actor.userId,
        idempotencyKey,
        workflowId,
      },
    });

    if (!existingReport) {
      return {
        status: "OUTCOME_UNKNOWN",
        safeToRetry: false,
        evidence: {
          reason: "No persisted report found for operation idempotencyKey; cannot prove no-effect.",
          idempotencyKey,
        },
      };
    }

    const missingPerms = existingReport.requiredPermissions.filter(
      (p) => !actor.permissions.includes(p as never),
    );
    if (missingPerms.length > 0) {
      return {
        status: "OUTCOME_UNKNOWN",
        safeToRetry: false,
        evidence: {
          reason: "Current actor lacks persisted report permissions.",
          reportId: existingReport.id,
        },
      };
    }

    if (
      existingReport.status !== "GENERATED" ||
      !existingReport.contentBytes ||
      !existingReport.checksumSha256
    ) {
      return {
        status: "COMMITTED_OUTPUT_UNAVAILABLE",
        safeToRetry: false,
        evidence: {
          reportId: existingReport.id,
          reportStatus: existingReport.status,
          hasBytes: Boolean(existingReport.contentBytes),
        },
      };
    }

    const reportDto = {
      id: existingReport.id,
      ownerUserId: existingReport.ownerUserId,
      workflowId: existingReport.workflowId,
      title: existingReport.title,
      reportType: existingReport.reportType,
      format: existingReport.format,
      status: existingReport.status,
      fileName: existingReport.fileName,
      mimeType: existingReport.mimeType,
      rowCount: existingReport.rowCount,
      checksumSha256: existingReport.checksumSha256,
      requiredPermissions: existingReport.requiredPermissions,
      filters: existingReport.filtersJson,
      expiresAt: existingReport.expiresAt?.toISOString() ?? null,
      createdAt: existingReport.createdAt.toISOString(),
      updatedAt: existingReport.updatedAt.toISOString(),
    };

    const artifactDescriptor = {
      reportId: existingReport.id,
      fileName: existingReport.fileName,
      mimeType: existingReport.mimeType,
      rowCount: existingReport.rowCount,
      checksumSha256: existingReport.checksumSha256,
      protectedDownloadPath: `/api/v1/reports/${existingReport.id}/download`,
      expiresAt: existingReport.expiresAt?.toISOString() ?? null,
    };

    return {
      status: "CONFIRMED_COMMITTED",
      safeToRetry: false,
      recoveredOutput: {
        reportId: existingReport.id,
        report: reportDto,
        artifactDescriptor,
        reconciled: true,
      },
      evidence: {
        reportId: existingReport.id,
        checksumSha256: existingReport.checksumSha256,
        idempotencyKey,
      },
    };
  }

  const mode = input.resolvedInput.mode as string | undefined;
  if (
    (actionId === "products.update_price" || actionId === "purchase_orders.create_draft") &&
    mode === "PREPARE"
  ) {
    const existingConfirmation = await prisma.operationConfirmation.findFirst({
      where: {
        workflowId,
        executionId,
        userId: actor.userId,
        status: "PENDING",
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!existingConfirmation) {
      return {
        status: "OUTCOME_UNKNOWN",
        safeToRetry: false,
        evidence: {
          reason: "No valid PENDING OperationConfirmation found for PREPARE step.",
        },
      };
    }

    return {
      status: "CONFIRMED_COMMITTED",
      safeToRetry: false,
      recoveredOutput: {
        stage: "PREVIEW",
        preview: {
          ...(existingConfirmation.previewJson as Record<string, unknown>),
          confirmationId: existingConfirmation.id,
          expiresAt: existingConfirmation.expiresAt.toISOString(),
        },
      },
      evidence: {
        confirmationId: existingConfirmation.id,
        snapshotHash: existingConfirmation.snapshotHash,
      },
    };
  }

  if (
    (actionId === "products.update_price" || actionId === "purchase_orders.create_draft") &&
    mode === "EXECUTE"
  ) {
    const confirmationId = input.resolvedInput.confirmationId as string | undefined;
    if (!confirmationId) {
      return {
        status: "OUTCOME_UNKNOWN",
        safeToRetry: false,
        evidence: { reason: "Missing confirmationId for consequential EXECUTE reconciliation." },
      };
    }

    const approval = await prisma.workflowApproval.findFirst({
      where: {
        workflowId,
        executionId,
        logicalStepId,
        actionId,
        confirmationId,
      },
      orderBy: { createdAt: "desc" },
    });

    const confirmation = await prisma.operationConfirmation.findFirst({
      where: {
        id: confirmationId,
        workflowId,
        userId: actor.userId,
      },
    });

    if (
      approval?.status === "CONSUMED" &&
      confirmation?.status === "CONSUMED" &&
      approval.resultJson &&
      typeof approval.resultJson === "object"
    ) {
      return {
        status: "CONFIRMED_COMMITTED",
        safeToRetry: false,
        recoveredOutput: approval.resultJson as Record<string, unknown>,
        evidence: {
          approvalId: approval.id,
          confirmationId: confirmation.id,
          consumedAt: approval.consumedAt?.toISOString() ?? null,
        },
      };
    }

    if (
      approval?.status === "CONSUMED" &&
      confirmation?.status === "CONSUMED" &&
      !approval.resultJson
    ) {
      // Check if PurchaseOrders were actually created for this workflow/idempotencyKey
      if (actionId === "purchase_orders.create_draft") {
        const pos = await prisma.purchaseOrder.findMany({
          where: { workflowId, createdByUserId: actor.userId },
          include: { items: true },
        });
        if (pos.length > 0) {
          return {
            status: "COMMITTED_OUTPUT_UNAVAILABLE",
            safeToRetry: false,
            recoveredOutput: {
              stage: "EXECUTED",
              result: {
                confirmationId: confirmation.id,
                createdCount: pos.length,
                purchaseOrders: pos.map((po) => ({
                  id: po.id,
                  poNumber: po.poNumber,
                  supplierId: po.supplierId,
                  status: po.status,
                  totalEstimatedInr: po.totalEstimatedInr.toFixed(2),
                  itemCount: po.items.length,
                })),
              },
            },
            evidence: {
              approvalId: approval.id,
              confirmationId: confirmation.id,
              purchaseOrderCount: pos.length,
            },
          };
        }
      }

      return {
        status: "COMMITTED_OUTPUT_UNAVAILABLE",
        safeToRetry: false,
        evidence: {
          approvalId: approval.id,
          confirmationId: confirmation.id,
          reason: "Approval and confirmation were consumed, but step resultJson was not persisted.",
        },
      };
    }

    if (approval?.status === "APPROVED" && confirmation?.status === "PENDING") {
      return {
        status: "CONFIRMED_ROLLED_BACK",
        safeToRetry: false,
        evidence: {
          approvalId: approval.id,
          confirmationId: confirmation.id,
          reason:
            "Approval and confirmation remain unconsumed; original transaction rolled back or did not commit.",
        },
      };
    }

    return {
      status: "OUTCOME_UNKNOWN",
      safeToRetry: false,
      evidence: {
        approvalStatus: approval?.status ?? null,
        confirmationStatus: confirmation?.status ?? null,
      },
    };
  }

  return {
    status: "OUTCOME_UNKNOWN",
    safeToRetry: false,
    evidence: {
      reason: `No automatic reconciliation contract for '${actionId}'.`,
    },
  };
}
