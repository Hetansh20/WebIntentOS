import type {
  IntentOutputType,
  NormalizedIntent,
  VerificationStatusDto,
  VerificationStrategyName,
  WorkflowPlan,
} from "@intentflow/shared";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { resolveVerificationStrategy } from "./verification-registry.js";
import {
  verifyProductPriceMutationReadback,
  verifyPurchaseOrderDraftReadback,
  type StepVerificationOutcome,
} from "./verifiers/mutation-verifiers.js";
import {
  verifyCatalogAndOrderReadback,
  verifyPaymentFailureAnalysisReadback,
  verifyPaymentSearchReadback,
  verifySalesSummaryOrCompareReadback,
} from "./verifiers/read-verifiers.js";
import {
  verifyReportArtifactCheck,
  verifyReportExportCheck,
} from "./verifiers/report-verifiers.js";

export interface StepVerificationCheckInput {
  logicalStepId: string;
  persistedStepId?: string;
  attemptId?: string;
  attemptNumber?: number;
  planHash?: string;
  planVersion?: number;
  actionId: string;
  actionVersion?: number;
  actionMode?: "PREPARE" | "EXECUTE";
  status: string;
  outcome: string;
  completeness?: string | null;
  resolvedInput: Record<string, unknown>;
  output: Record<string, unknown> | null;
}

export interface EvaluatedStepCheck {
  logicalStepId: string;
  actionId: string;
  strategy: VerificationStrategyName;
  requiredGoal: string;
  outcome: StepVerificationOutcome;
  observedAt: Date;
}

function planStepActionId(plan: WorkflowPlan, logicalStepId: string): string | null {
  return plan.steps.find((step) => step.stepId === logicalStepId)?.actionId ?? null;
}

export interface WorkflowVerificationEvaluation {
  status: VerificationStatusDto;
  allMandatoryGoalsSatisfied: boolean;
  summary: string;
  requiredGoals: string[];
  verifiedGoals: string[];
  mismatchedGoals: string[];
  inconclusiveChecks: string[];
  checks: EvaluatedStepCheck[];
}

export function deriveRequiredGoals(intent: NormalizedIntent | null, plan: WorkflowPlan): string[] {
  const goals = new Set<string>();
  if (intent) {
    for (const out of intent.requestedOutputs) {
      goals.add(`OUTPUT:${out}`);
    }
    goals.add(`OBJECTIVE:${intent.objectiveType}`);
  }
  for (const step of plan.steps) {
    goals.add(`STEP:${step.stepId}:${step.actionId}`);
  }
  return [...goals];
}

function getRequiredActionIdsForOutput(outputType: IntentOutputType): readonly string[] {
  switch (outputType) {
    case "CSV_REPORT":
      return ["reports.generate"];
    case "REPORT_DOWNLOAD_LINK":
      return ["reports.generate", "reports.export"];
    case "FAILURE_ANALYSIS":
      return ["payments.analyze_failures"];
    case "MATCHING_RECORDS":
      return ["payments.search", "products.search", "inventory.search", "orders.search"];
    case "SUPPLIER_LIST":
      return ["suppliers.resolve"];
    case "PRODUCT_COMPARISON":
      return ["products.compare"];
    case "SALES_PERIOD_COMPARISON":
      return ["sales.compare"];
    case "SALES_METRICS":
      return ["sales.get_summary", "sales.compare"];
    case "TOP_PRODUCTS":
      return ["sales.compare", "sales.get_summary"];
    case "PRICE_PREVIEW":
      return ["products.update_price"];
    case "REPLENISHMENT_PLAN":
      return ["inventory.calculate_reorder"];
    case "PURCHASE_ORDER_DRAFT_PREVIEW":
      return ["purchase_orders.create_draft"];
    default:
      return [];
  }
}

function getRequiredActionIdsForObjective(objectiveType: string): readonly string[] {
  switch (objectiveType) {
    case "PAYMENT_FAILURE_ANALYSIS":
    case "PAYMENT_INVESTIGATION":
      return ["payments.analyze_failures"];
    case "PAYMENT_SEARCH":
      return ["payments.search"];
    case "INVENTORY_REPLENISHMENT":
      return ["inventory.calculate_reorder", "purchase_orders.create_draft"];
    case "INVENTORY_LOW_STOCK_CHECK":
      return ["inventory.search", "inventory.calculate_reorder"];
    case "PRODUCT_PRICE_UPDATE":
      return ["products.update_price"];
    case "PRODUCT_COMPARISON":
      return ["products.compare"];
    case "PRODUCT_SEARCH":
      return ["products.search"];
    case "SALES_COMPARISON":
      return ["sales.compare"];
    case "SALES_SUMMARY":
      return ["sales.get_summary"];
    case "ORDER_LOOKUP":
      return ["orders.search"];
    case "SUPPLIER_LOOKUP":
      return ["suppliers.resolve"];
    case "REPORT_GENERATION":
      return ["reports.generate"];
    default:
      return [];
  }
}

async function verifyPreparePreviewRecord(params: {
  prisma: PrismaClient;
  actor: AuthenticatedUser;
  workflowId: string;
  executionId: string;
  stepOutput: Record<string, unknown>;
}): Promise<StepVerificationOutcome> {
  const preview = params.stepOutput.preview as Record<string, unknown> | undefined;
  const confirmationId =
    typeof preview?.confirmationId === "string"
      ? preview.confirmationId
      : typeof params.stepOutput.confirmationId === "string"
        ? params.stepOutput.confirmationId
        : undefined;
  if (!confirmationId) {
    return {
      status: "MISMATCH",
      expectedState: { confirmationIdPresent: true },
      observedState: { confirmationIdPresent: false },
      operationRef: null,
      explanation: "PREPARE preview output is missing confirmationId.",
    };
  }
  const conf = await params.prisma.operationConfirmation.findFirst({
    where: {
      id: confirmationId,
      workflowId: params.workflowId,
      executionId: params.executionId,
      userId: params.actor.userId,
      status: { in: ["PENDING", "CONSUMED"] },
    },
  });
  if (!conf) {
    return {
      status: "MISMATCH",
      expectedState: { confirmationExists: true, confirmationId },
      observedState: { confirmationExists: false },
      operationRef: { confirmationId },
      explanation: "Persisted OperationConfirmation for PREPARE preview was not found.",
    };
  }
  return {
    status: "PASSED",
    expectedState: { confirmationId, workflowId: params.workflowId },
    observedState: {
      confirmationId: conf.id,
      status: conf.status,
      snapshotHash: conf.snapshotHash,
    },
    operationRef: { confirmationId: conf.id },
    explanation: "Independently verified PREPARE preview OperationConfirmation record.",
  };
}

export async function runIndependentVerification(params: {
  prisma: PrismaClient;
  actor: AuthenticatedUser;
  workflowId: string;
  executionId: string;
  plan: WorkflowPlan;
  intent: NormalizedIntent | null;
  steps: StepVerificationCheckInput[];
  strictAttemptProvenance?: boolean;
}): Promise<WorkflowVerificationEvaluation> {
  const requiredGoals = deriveRequiredGoals(params.intent, params.plan);
  const verifiedGoals: string[] = [];
  const mismatchedGoals: string[] = [];
  const inconclusiveChecks: string[] = [];
  const checks: EvaluatedStepCheck[] = [];

  if (!params.intent) {
    return {
      status: "MISMATCH",
      allMandatoryGoalsSatisfied: false,
      summary: "Verification failed: normalized intent is missing or invalid.",
      requiredGoals,
      verifiedGoals: [],
      mismatchedGoals: requiredGoals,
      inconclusiveChecks: [],
      checks: [],
    };
  }

  const hasExecuteStepForAction = new Set(
    params.plan.steps.filter((s) => s.concreteInput?.mode === "EXECUTE").map((s) => s.actionId),
  );

  for (const step of params.steps) {
    const strategy = resolveVerificationStrategy(step.actionId);
    const goalKey = `STEP:${step.logicalStepId}:${step.actionId}`;
    const observedAt = new Date();

    if (
      params.strictAttemptProvenance &&
      (!step.attemptId ||
        !step.persistedStepId ||
        !step.attemptNumber ||
        !step.planHash ||
        !step.planVersion ||
        !step.actionVersion ||
        step.actionId !== planStepActionId(params.plan, step.logicalStepId))
    ) {
      inconclusiveChecks.push(goalKey);
      checks.push({
        logicalStepId: step.logicalStepId,
        actionId: step.actionId,
        strategy,
        requiredGoal: goalKey,
        observedAt,
        outcome: {
          status: "INCONCLUSIVE",
          expectedState: {
            attemptIdentity: true,
            persistedStepIdentity: true,
            planHash: true,
            planVersion: true,
            actionVersion: true,
          },
          observedState: {
            attemptId: step.attemptId ?? null,
            persistedStepId: step.persistedStepId ?? null,
            attemptNumber: step.attemptNumber ?? null,
            planHash: step.planHash ?? null,
            planVersion: step.planVersion ?? null,
            actionVersion: step.actionVersion ?? null,
          },
          operationRef: null,
          explanation:
            "Step attempt provenance is incomplete; legacy or missing identity cannot finalize verification.",
        },
      });
      continue;
    }

    if (step.outcome === "OUTCOME_UNKNOWN" || step.outcome === "COMMITTED_OUTPUT_INVALID") {
      inconclusiveChecks.push(goalKey);
      checks.push({
        logicalStepId: step.logicalStepId,
        actionId: step.actionId,
        strategy,
        requiredGoal: goalKey,
        observedAt,
        outcome: {
          status: "INCONCLUSIVE",
          expectedState: { outcome: "SUCCEEDED" },
          observedState: { outcome: step.outcome },
          operationRef: null,
          explanation: `Step '${step.logicalStepId}' has unresolved outcome '${step.outcome}'.`,
        },
      });
      continue;
    }

    if (step.status !== "SUCCEEDED" || !step.output) {
      mismatchedGoals.push(goalKey);
      checks.push({
        logicalStepId: step.logicalStepId,
        actionId: step.actionId,
        strategy,
        requiredGoal: goalKey,
        observedAt,
        outcome: {
          status: "MISMATCH",
          expectedState: { status: "SUCCEEDED", hasOutput: true },
          observedState: { status: step.status, hasOutput: Boolean(step.output) },
          operationRef: null,
          explanation: `Step '${step.logicalStepId}' did not complete successfully (${step.status}).`,
        },
      });
      continue;
    }

    const mode = step.actionMode ?? (step.resolvedInput.mode as "PREPARE" | "EXECUTE" | undefined);
    if (
      (step.actionId === "products.update_price" ||
        step.actionId === "purchase_orders.create_draft") &&
      mode === "PREPARE"
    ) {
      const outcome = hasExecuteStepForAction.has(step.actionId)
        ? {
            status: "NOT_REQUIRED" as const,
            expectedState: { stage: "PREVIEW", pairedWithExecute: true },
            observedState: { stage: "PREVIEW", pairedWithExecute: true },
            operationRef: null,
            explanation: "PREPARE preview step paired with EXECUTE step verification.",
          }
        : await verifyPreparePreviewRecord({
            prisma: params.prisma,
            actor: params.actor,
            workflowId: params.workflowId,
            executionId: params.executionId,
            stepOutput: step.output,
          });
      checks.push({
        logicalStepId: step.logicalStepId,
        actionId: step.actionId,
        strategy,
        requiredGoal: goalKey,
        observedAt,
        outcome,
      });
      if (outcome.status === "PASSED" || outcome.status === "NOT_REQUIRED") {
        verifiedGoals.push(goalKey);
      } else {
        mismatchedGoals.push(goalKey);
      }
      continue;
    }

    let outcome: StepVerificationOutcome;
    try {
      switch (strategy) {
        case "PRODUCT_PRICE_MUTATION_READBACK":
          outcome = await verifyProductPriceMutationReadback({
            prisma: params.prisma,
            actor: params.actor,
            workflowId: params.workflowId,
            executionId: params.executionId,
            logicalStepId: step.logicalStepId,
            resolvedInput: step.resolvedInput,
          });
          break;
        case "PURCHASE_ORDER_DRAFT_READBACK":
          outcome = await verifyPurchaseOrderDraftReadback({
            prisma: params.prisma,
            actor: params.actor,
            workflowId: params.workflowId,
            executionId: params.executionId,
            logicalStepId: step.logicalStepId,
            resolvedInput: step.resolvedInput,
          });
          break;
        case "REPORT_ARTIFACT_CHECK":
          outcome = await verifyReportArtifactCheck({
            prisma: params.prisma,
            actor: params.actor,
            workflowId: params.workflowId,
            stepOutput: step.output,
          });
          break;
        case "REPORT_EXPORT_CHECK":
          outcome = await verifyReportExportCheck({
            prisma: params.prisma,
            actor: params.actor,
            stepOutput: step.output,
          });
          break;
        case "PAYMENT_SEARCH_READBACK":
          outcome = await verifyPaymentSearchReadback({
            prisma: params.prisma,
            resolvedInput: step.resolvedInput,
            stepOutput: step.output,
          });
          break;
        case "PAYMENT_FAILURE_ANALYSIS_READBACK":
          outcome = await verifyPaymentFailureAnalysisReadback({
            prisma: params.prisma,
            resolvedInput: step.resolvedInput,
            stepOutput: step.output,
          });
          break;
        case "SALES_SUMMARY_READBACK":
        case "SALES_COMPARE_READBACK":
          outcome = await verifySalesSummaryOrCompareReadback({
            prisma: params.prisma,
            actionId: step.actionId as "sales.get_summary" | "sales.compare",
            resolvedInput: step.resolvedInput,
            stepOutput: step.output,
          });
          break;
        case "PRODUCT_SEARCH_READBACK":
        case "PRODUCT_COMPARE_READBACK":
        case "INVENTORY_SEARCH_READBACK":
        case "INVENTORY_REORDER_READBACK":
        case "SUPPLIER_RESOLVE_READBACK":
        case "ORDER_SEARCH_READBACK":
          outcome = await verifyCatalogAndOrderReadback({
            prisma: params.prisma,
            actionId: step.actionId as
              | "products.search"
              | "products.compare"
              | "inventory.search"
              | "inventory.calculate_reorder"
              | "suppliers.resolve"
              | "orders.search",
            resolvedInput: step.resolvedInput,
            stepOutput: step.output,
          });
          break;
      }
    } catch (err) {
      outcome = {
        status: "UNAVAILABLE",
        expectedState: { verificationAvailable: true },
        observedState: {
          error: err instanceof Error ? err.message : "Verification readback error",
        },
        operationRef: null,
        explanation: "Independent verification readback encountered a database or runtime error.",
      };
    }

    checks.push({
      logicalStepId: step.logicalStepId,
      actionId: step.actionId,
      strategy,
      requiredGoal: goalKey,
      observedAt,
      outcome,
    });

    if (outcome.status === "PASSED" || outcome.status === "NOT_REQUIRED") {
      verifiedGoals.push(goalKey);
    } else if (outcome.status === "INCONCLUSIVE" || outcome.status === "UNAVAILABLE") {
      inconclusiveChecks.push(goalKey);
    } else {
      mismatchedGoals.push(goalKey);
    }
  }

  // Ensure every plan step had a check
  const checkedStepIds = new Set(checks.map((c) => c.logicalStepId));
  for (const planStep of params.plan.steps) {
    if (!checkedStepIds.has(planStep.stepId)) {
      const missingKey = `STEP:${planStep.stepId}:${planStep.actionId}`;
      mismatchedGoals.push(missingKey);
    }
  }

  // IF-065: Independently evaluate each OUTPUT:* and OBJECTIVE:* goal against specific verified step evidence
  const passedChecks = checks.filter((c) => c.outcome.status === "PASSED");
  const passedOrPreviewChecks = checks.filter(
    (c) => c.outcome.status === "PASSED" || c.outcome.status === "NOT_REQUIRED",
  );

  for (const goal of requiredGoals) {
    if (goal.startsWith("STEP:")) continue;

    if (goal.startsWith("OUTPUT:")) {
      const outputType = goal.slice("OUTPUT:".length) as IntentOutputType;
      const eligibleActions = getRequiredActionIdsForOutput(outputType);
      let hasExactEvidence = passedChecks.some((c) => eligibleActions.includes(c.actionId));

      if (outputType === "TOP_PRODUCTS") {
        hasExactEvidence = passedChecks.some((c) => {
          if (c.actionId === "sales.compare") {
            const step = params.steps.find((s) => s.logicalStepId === c.logicalStepId);
            const output = step?.output;
            const limit = step?.resolvedInput.includeTopProductsLimit as number | undefined;
            return (
              output?.rankingMetric === "NET_REVENUE_DESC_UNITS_DESC_SKU_ASC" &&
              Array.isArray(output.topProductsInPeriodB) &&
              output.topProductsInPeriodB.length > 0 &&
              (!limit || output.topProductsInPeriodB.length === limit)
            );
          }
          if (c.actionId === "sales.get_summary") {
            const step = params.steps.find((s) => s.logicalStepId === c.logicalStepId);
            const limit = step?.resolvedInput.includeTopProductsLimit as number | undefined;
            return (
              Array.isArray(step?.output?.topProducts) &&
              step.output.topProducts.length > 0 &&
              (!limit || step.output.topProducts.length === limit)
            );
          }
          return false;
        });
      }

      if (
        hasExactEvidence ||
        ((outputType === "PRICE_PREVIEW" || outputType === "PURCHASE_ORDER_DRAFT_PREVIEW") &&
          passedOrPreviewChecks.some((c) => eligibleActions.includes(c.actionId)))
      ) {
        verifiedGoals.push(goal);
      } else if (params.strictAttemptProvenance && inconclusiveChecks.length > 0) {
        inconclusiveChecks.push(goal);
      } else {
        mismatchedGoals.push(goal);
      }
      continue;
    }

    if (goal.startsWith("OBJECTIVE:")) {
      const objectiveType = goal.slice("OBJECTIVE:".length);
      const requiredActions = getRequiredActionIdsForObjective(objectiveType);
      if (requiredActions.length === 0) {
        if (params.strictAttemptProvenance && inconclusiveChecks.length > 0) {
          inconclusiveChecks.push(goal);
        } else {
          mismatchedGoals.push(goal);
        }
      } else {
        const allSatisfied = requiredActions.every((reqAction) =>
          passedChecks.some((c) => c.actionId === reqAction),
        );
        if (allSatisfied && mismatchedGoals.length === 0 && inconclusiveChecks.length === 0) {
          verifiedGoals.push(goal);
        } else if (params.strictAttemptProvenance && inconclusiveChecks.length > 0) {
          inconclusiveChecks.push(goal);
        } else {
          mismatchedGoals.push(goal);
        }
      }
    }
  }

  const anyBlocked = checks.some((c) => c.outcome.status === "BLOCKED");
  const anyUnavailable = checks.some((c) => c.outcome.status === "UNAVAILABLE");

  let status: VerificationStatusDto = "PASSED";
  if (anyBlocked) {
    status = "BLOCKED";
  } else if (mismatchedGoals.length > 0) {
    status = "MISMATCH";
  } else if (anyUnavailable) {
    status = "UNAVAILABLE";
  } else if (inconclusiveChecks.length > 0) {
    status = "INCONCLUSIVE";
  }

  const allMandatoryGoalsSatisfied =
    status === "PASSED" &&
    checks.length > 0 &&
    requiredGoals.every((g) => verifiedGoals.includes(g));

  const summary = allMandatoryGoalsSatisfied
    ? `All ${checks.length} executed step(s) and ${requiredGoals.length} mandatory goal(s) independently verified.`
    : `Verification ${status}: ${mismatchedGoals.length} mismatch(es), ${inconclusiveChecks.length} inconclusive check(s).`;

  return {
    status,
    allMandatoryGoalsSatisfied,
    summary,
    requiredGoals,
    verifiedGoals,
    mismatchedGoals,
    inconclusiveChecks,
    checks,
  };
}
