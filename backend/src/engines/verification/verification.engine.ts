import type {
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
  actionId: string;
  actionMode?: "PREPARE" | "EXECUTE";
  status: string;
  outcome: string;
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

export async function runIndependentVerification(params: {
  prisma: PrismaClient;
  actor: AuthenticatedUser;
  workflowId: string;
  executionId: string;
  plan: WorkflowPlan;
  intent: NormalizedIntent | null;
  steps: StepVerificationCheckInput[];
}): Promise<WorkflowVerificationEvaluation> {
  const requiredGoals = deriveRequiredGoals(params.intent, params.plan);
  const verifiedGoals: string[] = [];
  const mismatchedGoals: string[] = [];
  const inconclusiveChecks: string[] = [];
  const checks: EvaluatedStepCheck[] = [];

  for (const step of params.steps) {
    const strategy = resolveVerificationStrategy(step.actionId);
    const goalKey = `STEP:${step.logicalStepId}:${step.actionId}`;
    const observedAt = new Date();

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
      verifiedGoals.push(goalKey);
      checks.push({
        logicalStepId: step.logicalStepId,
        actionId: step.actionId,
        strategy,
        requiredGoal: goalKey,
        observedAt,
        outcome: {
          status: "NOT_REQUIRED",
          expectedState: { stage: "PREVIEW" },
          observedState: { stage: "PREVIEW" },
          operationRef: null,
          explanation: "PREPARE preview step verified via subsequent EXECUTE readback.",
        },
      });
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

  // Mark intent-level goals satisfied only when all step goals passed
  const anyBlocked = checks.some((c) => c.outcome.status === "BLOCKED");
  const anyUnavailable = checks.some((c) => c.outcome.status === "UNAVAILABLE");
  const allStepsPassed =
    mismatchedGoals.length === 0 && inconclusiveChecks.length === 0 && checks.length > 0;

  if (allStepsPassed) {
    for (const g of requiredGoals) {
      if (!g.startsWith("STEP:") && !verifiedGoals.includes(g)) {
        verifiedGoals.push(g);
      }
    }
  } else {
    for (const g of requiredGoals) {
      if (!g.startsWith("STEP:") && !mismatchedGoals.includes(g)) {
        mismatchedGoals.push(g);
      }
    }
  }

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
    status === "PASSED" && requiredGoals.every((g) => verifiedGoals.includes(g));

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
