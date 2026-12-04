import {
  reportsExportInputSchema,
  reportsExportOutputSchema,
  reportsGenerateInputSchema,
  reportsGenerateOutputSchema,
  type PermissionCode,
} from "@intentflow/shared";
import type { BusinessServicesBundle } from "../../../modules/business.wiring.js";
import { toBusinessAuthorizationContext } from "../action-context.js";
import { createActionCost } from "../action-cost.js";
import { defineAction, type AnyActionDefinition } from "../action.types.js";
import type { z } from "zod";

export function createReportActions(services: BusinessServicesBundle): AnyActionDefinition[] {
  const reportsGenerate = defineAction({
    id: "reports.generate",
    version: 1,
    title: "Generate Operational CSV Report",
    description:
      "Generate a persisted, formula-sanitized, SHA-256 verified CSV report (max 5,000 rows) for permitted datasets.",
    category: "REPORTS",
    inputSchema: reportsGenerateInputSchema,
    outputSchema: reportsGenerateOutputSchema,
    requiredPermissions: ["reports:generate"],
    dynamicPermissionResolver: (input: z.infer<typeof reportsGenerateInputSchema>) => {
      const extra: PermissionCode[] = [];
      if (input.reportType === "FAILED_PAYMENTS") {
        extra.push("payments:read");
      } else if (input.reportType === "INVENTORY_REPLENISHMENT") {
        extra.push("inventory:read");
      } else if (input.reportType === "SALES_SUMMARY") {
        extra.push("sales:read");
      }
      return extra;
    },
    dynamicPermissionHint:
      "Requires underlying source-data permission matching reportType (payments:read, inventory:read, or sales:read).",
    riskLevel: "MEDIUM",
    sideEffect: "ARTIFACT_CREATION",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [],
    effects: [
      {
        factType: "REPORT_GENERATED",
        scopeKeys: ["reportType", "filters"],
        description: "Persistent CSV Report row and SHA-256 checksum created in PostgreSQL.",
      },
    ],
    inputPorts: [
      {
        key: "reportType",
        type: "REPORT_TYPE",
        required: true,
        enumValues: ["FAILED_PAYMENTS", "INVENTORY_REPLENISHMENT", "SALES_SUMMARY"],
        description: "Report dataset type",
      },
      {
        key: "filters",
        type: "REPORT_FILTER",
        required: false,
        description: "Dataset filter criteria",
      },
    ],
    outputPorts: [
      { key: "reportId", type: "REPORT_ID", description: "Generated Report UUID" },
      {
        key: "artifactDescriptor",
        type: "REPORT_ARTIFACT",
        description: "Bounded metadata & protected download path",
      },
    ],
    dependencies: [
      {
        actionId: "payments.analyze_failures",
        optional: true,
        outputPortKey: "reportFilter",
        targetInputKey: "filters",
        compatibleTypes: ["PAYMENT_FILTER", "REPORT_FILTER"],
      },
      {
        actionId: "inventory.calculate_reorder",
        optional: true,
        outputPortKey: "appliedFilters",
        targetInputKey: "filters",
        compatibleTypes: ["REPLENISHMENT_FILTER", "REPORT_FILTER"],
      },
    ],
    cost: createActionCost({
      baseCost: 1,
      databaseCost: 2,
      computationCost: 1,
      mutationCost: 0,
      interactionCost: 0,
    }),
    timeoutMs: 15_000,
    retryPolicy: {
      retryable: true,
      maxAttempts: 2,
      retryableErrorCodes: ["ACTION_TIMEOUT", "ACTION_DEPENDENCY_UNAVAILABLE"],
      backoffStrategy: "FIXED",
      backoffMs: 250,
      requiresStateVerificationBeforeRetry: true,
      requiresIdempotencyKey: true,
    },
    idempotency: {
      policy: "REQUIRED",
      scopeDescription:
        "Persistent Idempotency-Key deduplication on (ownerUserId, idempotencyKey) with canonical requestHash verification and current-permission revalidation on replay.",
      keyHeaderSupported: true,
    },
    verification: {
      strategy: "REPORT_ARTIFACT_CHECK",
      mutatesState: true,
      readbackChecks: [
        "Report row status === GENERATED",
        "checksumSha256 is non-null",
        "rowCount <= 5000",
      ],
    },
    businessServiceName: "ReportsService.generateReport",
    handler: async (input: z.infer<typeof reportsGenerateInputSchema>, ctx) => {
      const report = await services.reportsService.generateReport(
        toBusinessAuthorizationContext(ctx),
        input,
        {
          workflowId: ctx.workflowId,
          idempotencyKey: ctx.idempotencyKey,
        },
      );
      return {
        report,
        reportId: report.id,
        artifactDescriptor: {
          reportId: report.id,
          fileName: report.fileName,
          mimeType: report.mimeType,
          rowCount: report.rowCount,
          checksumSha256: report.checksumSha256,
          protectedDownloadPath: `/api/v1/reports/${report.id}/download`,
        },
      };
    },
  });

  const reportsExport = defineAction({
    id: "reports.export",
    version: 1,
    title: "Resolve Protected Report Artifact",
    description:
      "Validate ownership, expiry, and current source-data permissions to return a protected download descriptor (never raw CSV bytes).",
    category: "REPORTS",
    inputSchema: reportsExportInputSchema,
    outputSchema: reportsExportOutputSchema,
    requiredPermissions: ["reports:export"],
    dynamicPermissionHint:
      "Enforces report ownership (owner or workflows:read_all) plus current underlying source-data permission at execution time.",
    riskLevel: "MEDIUM",
    sideEffect: "ARTIFACT_ACCESS",
    approvalPolicy: "NOT_REQUIRED",
    preconditions: [
      {
        factType: "REPORT_GENERATED",
        preconditionClass: "DATA_DEPENDENCY",
        scopeKeys: ["reportId"],
        required: true,
        description: "A valid generated reportId must exist and be accessible to the actor.",
      },
    ],
    effects: [
      {
        factType: "REPORT_ARTIFACT_AVAILABLE",
        scopeKeys: ["reportId"],
        description: "Authorized protected download descriptor verified and returned.",
      },
    ],
    inputPorts: [
      { key: "reportId", type: "REPORT_ID", required: true, description: "Target Report UUID" },
    ],
    outputPorts: [
      {
        key: "protectedDownloadPath",
        type: "STRING",
        description: "Authenticated relative download URL",
      },
      { key: "reportId", type: "REPORT_ID", description: "Verified Report UUID" },
    ],
    dependencies: [
      {
        actionId: "reports.generate",
        optional: true,
        outputPortKey: "reportId",
        targetInputKey: "reportId",
        compatibleTypes: ["REPORT_ID"],
      },
    ],
    cost: createActionCost({ baseCost: 1, databaseCost: 0, computationCost: 0 }),
    timeoutMs: 8_000,
    retryPolicy: {
      retryable: true,
      maxAttempts: 2,
      retryableErrorCodes: ["ACTION_TIMEOUT", "ACTION_DEPENDENCY_UNAVAILABLE"],
      backoffStrategy: "FIXED",
      backoffMs: 250,
      requiresStateVerificationBeforeRetry: false,
      requiresIdempotencyKey: false,
    },
    idempotency: {
      policy: "NOT_REQUIRED",
      scopeDescription: "Read-only artifact metadata & authorization resolution.",
      keyHeaderSupported: false,
    },
    verification: {
      strategy: "REPORT_ARTIFACT_CHECK",
      mutatesState: false,
      readbackChecks: [
        "Actor owns report or holds workflows:read_all",
        "Actor still holds underlying dataset read permission",
        "Report artifact is non-expired and checksum verified",
      ],
    },
    businessServiceName: "ReportsService.getReportById / downloadReportCsv",
    handler: async (input: z.infer<typeof reportsExportInputSchema>, ctx) => {
      const bCtx = toBusinessAuthorizationContext(ctx);
      // Enforces ownership, current source-data permission, availability, and expiry without returning raw CSV bytes
      const [meta, downloadPayload] = await Promise.all([
        services.reportsService.getReportById(bCtx, input.reportId),
        services.reportsService.downloadReportCsv(bCtx, input.reportId),
      ]);
      return {
        reportId: meta.id,
        reportType: meta.reportType,
        fileName: downloadPayload.fileName,
        mimeType: downloadPayload.mimeType,
        rowCount: downloadPayload.rowCount,
        checksumSha256: downloadPayload.checksumSha256,
        expiresAt: meta.expiresAt,
        protectedDownloadPath: `/api/v1/reports/${meta.id}/download`,
      };
    },
  });

  return [reportsGenerate, reportsExport];
}
