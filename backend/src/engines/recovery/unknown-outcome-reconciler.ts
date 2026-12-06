import type { ReconciliationStatusDto } from "@intentflow/shared";
import type { ConfirmationOperationType, PrismaClient } from "../../generated/prisma/client.js";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { canonicalJsonHash } from "../../business/confirmation.service.js";

export interface ReconciliationInput {
  prisma: PrismaClient;
  registry?: ActionRegistry;
  actor: AuthenticatedUser;
  workflowId: string;
  executionId: string;
  logicalStepId: string;
  actionId: string;
  idempotencyKey: string;
  resolvedInput: Record<string, unknown>;
  operationRef?: Record<string, unknown> | null;
  expectedRequestHash?: string;
  expectedPayloadHash?: string;
  expectedSnapshotHash?: string;
  expectedReportType?: string;
  expectedReportFormat?: "CSV" | "JSON";
  expectedSourceScope?: Record<string, unknown>;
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
  const {
    prisma,
    registry,
    actor,
    workflowId,
    executionId,
    logicalStepId,
    actionId,
    idempotencyKey,
  } = input;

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

    if (existingReport.expiresAt && existingReport.expiresAt.getTime() <= Date.now()) {
      return {
        status: "OUTCOME_UNKNOWN",
        safeToRetry: false,
        evidence: {
          reason: "Matched report artifact has expired and cannot be recovered.",
          reportId: existingReport.id,
        },
      };
    }
    if (
      input.expectedRequestHash &&
      (!existingReport.requestHash || existingReport.requestHash !== input.expectedRequestHash)
    ) {
      return {
        status: "OUTCOME_UNKNOWN",
        safeToRetry: false,
        evidence: {
          reason:
            "Persisted report requestHash does not match the exact expected execution operation.",
          reportId: existingReport.id,
          expectedRequestHash: input.expectedRequestHash,
          actualRequestHash: existingReport.requestHash ?? null,
        },
      };
    }

    if (
      (input.expectedReportType && existingReport.reportType !== input.expectedReportType) ||
      (input.expectedReportFormat && existingReport.format !== input.expectedReportFormat) ||
      (input.expectedSourceScope &&
        canonicalJsonHash(existingReport.filtersJson ?? {}) !==
          canonicalJsonHash(input.expectedSourceScope))
    ) {
      return {
        status: "OUTCOME_UNKNOWN",
        safeToRetry: false,
        evidence: {
          reason:
            "Persisted report type, format or source scope does not match the exact original request.",
          reportId: existingReport.id,
          actualReportType: existingReport.reportType,
          actualFormat: existingReport.format,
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
      title: existingReport.title,
      reportType: existingReport.reportType,
      format: existingReport.format,
      status: existingReport.status,
      fileName: existingReport.fileName,
      mimeType: existingReport.mimeType,
      rowCount: existingReport.rowCount,
      checksumSha256: existingReport.checksumSha256,
      filters: (existingReport.filtersJson ?? {}) as Record<string, unknown>,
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
    };

    const recoveredOutput: Record<string, unknown> = {
      reportId: existingReport.id,
      report: reportDto,
      artifactDescriptor,
    };
    if (registry) {
      registry.validateOutput("reports.generate", recoveredOutput);
    }

    return {
      status: "CONFIRMED_COMMITTED",
      safeToRetry: false,
      recoveredOutput,
      evidence: {
        reportId: existingReport.id,
        checksumSha256: existingReport.checksumSha256,
        idempotencyKey,
        requestHash: existingReport.requestHash ?? null,
      },
    };
  }

  const mode = input.resolvedInput.mode as string | undefined;
  if (
    (actionId === "products.update_price" || actionId === "purchase_orders.create_draft") &&
    mode === "PREPARE"
  ) {
    // IF-070: Require exact confirmationId (from operationRef) or exact unique operationType + idempotencyKey match
    const opType: ConfirmationOperationType =
      actionId === "products.update_price" ? "PRICE_UPDATE" : "PURCHASE_ORDER_DRAFT";
    const refConfId =
      input.operationRef && typeof input.operationRef.confirmationId === "string"
        ? input.operationRef.confirmationId
        : undefined;

    const matches = await prisma.operationConfirmation.findMany({
      where: {
        ...(refConfId ? { id: refConfId } : { idempotencyKey }),
        workflowId,
        executionId,
        userId: actor.userId,
        operationType: opType,
        status: "PENDING",
        expiresAt: { gt: new Date() },
      },
    });

    if (matches.length !== 1) {
      return {
        status: "OUTCOME_UNKNOWN",
        safeToRetry: false,
        evidence: {
          reason:
            matches.length === 0
              ? "No exact matching PENDING OperationConfirmation found for PREPARE step."
              : `Ambiguous PREPARE reconciliation: ${matches.length} confirmations matched without unique identity.`,
          matchCount: matches.length,
        },
      };
    }

    const existingConfirmation = matches[0]!;
    if (
      (input.expectedPayloadHash &&
        existingConfirmation.payloadHash !== input.expectedPayloadHash) ||
      (input.expectedSnapshotHash &&
        existingConfirmation.snapshotHash !== input.expectedSnapshotHash)
    ) {
      return {
        status: "OUTCOME_UNKNOWN",
        safeToRetry: false,
        evidence: {
          reason:
            "Preparation confirmation payload or snapshot does not match the exact original operation.",
          confirmationId: existingConfirmation.id,
          payloadHashMatches:
            !input.expectedPayloadHash ||
            existingConfirmation.payloadHash === input.expectedPayloadHash,
          snapshotHashMatches:
            !input.expectedSnapshotHash ||
            existingConfirmation.snapshotHash === input.expectedSnapshotHash,
        },
      };
    }
    const recoveredOutput: Record<string, unknown> = {
      stage: "PREVIEW",
      preview: {
        ...(existingConfirmation.previewJson as Record<string, unknown>),
        confirmationId: existingConfirmation.id,
        expiresAt: existingConfirmation.expiresAt.toISOString(),
      },
    };
    if (registry) {
      registry.validateOutput(actionId, recoveredOutput);
    }

    return {
      status: "CONFIRMED_COMMITTED",
      safeToRetry: false,
      recoveredOutput,
      evidence: {
        confirmationId: existingConfirmation.id,
        snapshotHash: existingConfirmation.snapshotHash,
        idempotencyKey: existingConfirmation.idempotencyKey ?? null,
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
      const recoveredOutput = approval.resultJson as Record<string, unknown>;
      if (registry) {
        registry.validateOutput(actionId, recoveredOutput);
      }
      return {
        status: "CONFIRMED_COMMITTED",
        safeToRetry: false,
        recoveredOutput,
        evidence: {
          approvalId: approval.id,
          confirmationId: confirmation.id,
          consumedAt: approval.consumedAt?.toISOString() ?? null,
        },
      };
    }

    // IF-072: Do NOT fall back to broad workflow/user PurchaseOrder queries;
    // without exact durable resultJson, retain COMMITTED_OUTPUT_UNAVAILABLE so drafts are never conflated across batches.
    if (
      approval?.status === "CONSUMED" &&
      confirmation?.status === "CONSUMED" &&
      !approval.resultJson
    ) {
      return {
        status: "COMMITTED_OUTPUT_UNAVAILABLE",
        safeToRetry: false,
        evidence: {
          approvalId: approval.id,
          confirmationId: confirmation.id,
          reason:
            "Approval and confirmation were consumed, but step resultJson was not persisted; cannot safely fabricate batch output.",
        },
      };
    }

    // IF-071: Unconsumed approval/confirmation is NOT proof of rollback (transaction may still be in flight).
    return {
      status: "OUTCOME_UNKNOWN",
      safeToRetry: false,
      evidence: {
        approvalStatus: approval?.status ?? null,
        confirmationStatus: confirmation?.status ?? null,
        reason:
          "No authoritative termination/rollback proof; unconsumed approval does not establish rollback.",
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
