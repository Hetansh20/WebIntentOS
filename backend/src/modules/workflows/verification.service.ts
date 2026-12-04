import {
  normalizedIntentSchema,
  VERIFICATION_ERROR_CODES,
  workflowPlanSchema,
  type VerifyWorkflowRequest,
  type WorkflowVerificationRunDto,
} from "@intentflow/shared";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import {
  runIndependentVerification,
  type StepVerificationCheckInput,
} from "../../engines/verification/verification.engine.js";
import { VerificationError } from "../../engines/verification/verification.errors.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { VerificationRepository } from "./verification.repository.js";

export class VerificationService {
  private readonly prisma: PrismaClient;
  private readonly repository: VerificationRepository;
  private readonly permissionEngine: PermissionEngine;

  constructor(params: { prisma: PrismaClient; permissionEngine: PermissionEngine }) {
    this.prisma = params.prisma;
    this.repository = new VerificationRepository(params.prisma);
    this.permissionEngine = params.permissionEngine;
  }

  async getVerification(params: {
    workflowId: string;
    actor: AuthenticatedUser;
  }): Promise<WorkflowVerificationRunDto> {
    const canReadAll = this.permissionEngine.evaluatePermissions(params.actor, [
      "workflows:read_all",
    ]).allowed;
    return this.repository.getLatestVerification({
      workflowId: params.workflowId,
      actor: params.actor,
      canReadAll,
    });
  }

  async verifyWorkflow(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    request: VerifyWorkflowRequest;
  }): Promise<WorkflowVerificationRunDto> {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id: params.workflowId },
      include: {
        executions: {
          where: params.request.executionId ? { id: params.request.executionId } : undefined,
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            stepAttempts: {
              orderBy: [{ attemptNumber: "desc" }],
            },
          },
        },
      },
    });

    if (!workflow) {
      throw new VerificationError(
        404,
        VERIFICATION_ERROR_CODES.VERIFICATION_NOT_FOUND,
        "Workflow not found.",
      );
    }
    if (workflow.ownerUserId !== params.actor.userId) {
      throw new VerificationError(
        403,
        VERIFICATION_ERROR_CODES.VERIFICATION_ACCESS_DENIED,
        "Only the workflow owner may verify this workflow.",
      );
    }
    if (workflow.status === "CANCELLED") {
      throw new VerificationError(
        409,
        VERIFICATION_ERROR_CODES.VERIFICATION_INVALID_STATE,
        "Cancelled workflows cannot be verified or completed.",
      );
    }

    const execution = workflow.executions[0];
    if (!execution || !workflow.planJson) {
      throw new VerificationError(
        409,
        VERIFICATION_ERROR_CODES.VERIFICATION_INVALID_STATE,
        "Workflow has no execution or plan to verify.",
      );
    }

    const parsedPlan = workflowPlanSchema.safeParse(workflow.planJson);
    if (!parsedPlan.success) {
      throw new VerificationError(
        500,
        VERIFICATION_ERROR_CODES.VERIFICATION_INVALID_STATE,
        "Persisted workflow plan failed schema validation.",
      );
    }
    const plan = parsedPlan.data;

    if (
      params.request.expectedPlanVersion !== undefined &&
      execution.planVersion !== params.request.expectedPlanVersion
    ) {
      throw new VerificationError(
        409,
        VERIFICATION_ERROR_CODES.VERIFICATION_CLAIM_CONFLICT,
        "Execution planVersion does not match expectedPlanVersion.",
      );
    }

    const parsedIntent = workflow.interpretedGoalJson
      ? normalizedIntentSchema.safeParse(workflow.interpretedGoalJson)
      : null;

    // Select latest attempt per logical step for this execution
    const latestAttemptByStepId = new Map<string, (typeof execution.stepAttempts)[number]>();
    for (const att of execution.stepAttempts) {
      const logicalStep = plan.steps.find(
        (s) => s.actionId === att.actionId && (att.scopeId ? true : true),
      );
      void logicalStep;
    }

    const workflowSteps = await this.prisma.workflowStep.findMany({
      where: { workflowId: workflow.id },
      orderBy: { stepIndex: "asc" },
    });
    const stepById = new Map(workflowSteps.map((s) => [s.id, s]));

    for (const att of execution.stepAttempts) {
      const ws = stepById.get(att.workflowStepId);
      if (!ws) continue;
      if (!latestAttemptByStepId.has(ws.logicalStepId)) {
        latestAttemptByStepId.set(ws.logicalStepId, att);
      }
    }

    const checkInputs: StepVerificationCheckInput[] = plan.steps.map((planStep) => {
      const att = latestAttemptByStepId.get(planStep.stepId);
      return {
        logicalStepId: planStep.stepId,
        actionId: planStep.actionId,
        actionMode: (planStep.concreteInput.mode as "PREPARE" | "EXECUTE" | undefined) ?? undefined,
        status: att?.status ?? "PENDING",
        outcome: att?.outcome ?? "NOT_EXECUTED",
        resolvedInput: (att?.resolvedInputJson ?? planStep.concreteInput ?? {}) as Record<
          string,
          unknown
        >,
        output: (att?.outputJson ?? null) as Record<string, unknown> | null,
      };
    });

    const evaluation = await runIndependentVerification({
      prisma: this.prisma,
      actor: params.actor,
      workflowId: workflow.id,
      executionId: execution.id,
      plan,
      intent: parsedIntent?.success ? parsedIntent.data : null,
      steps: checkInputs,
    });

    return this.repository.persistAndFinalizeVerification({
      workflowId: workflow.id,
      executionId: execution.id,
      planHash: execution.planHash,
      planVersion: execution.planVersion,
      expectedWorkflowVersion: workflow.version,
      claimToken: execution.claimToken,
      actor: params.actor,
      correlationId: params.correlationId,
      evaluation,
    });
  }
}
