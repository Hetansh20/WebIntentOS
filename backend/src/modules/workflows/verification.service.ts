import {
  normalizedIntentSchema,
  VERIFICATION_ERROR_CODES,
  workflowPlanSchema,
  type VerifyWorkflowRequest,
  type WorkflowVerificationRunDto,
} from "@intentflow/shared";
import type { ActionRegistry } from "../../engines/action-registry/action-registry.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import { computeCanonicalPlanHash } from "../../engines/planner/plan-hash.js";
import { validateWorkflowPlan } from "../../engines/planner/plan-validator.js";
import { computeActionRegistryVersion } from "../../engines/planner/planner.engine.js";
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
  private readonly registry?: ActionRegistry;

  constructor(params: {
    prisma: PrismaClient;
    permissionEngine: PermissionEngine;
    registry?: ActionRegistry;
  }) {
    this.prisma = params.prisma;
    this.repository = new VerificationRepository(params.prisma);
    this.permissionEngine = params.permissionEngine;
    this.registry = params.registry;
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

    const parsedIntent = workflow.interpretedGoalJson
      ? normalizedIntentSchema.safeParse(workflow.interpretedGoalJson)
      : null;
    if (!parsedIntent || !parsedIntent.success) {
      throw new VerificationError(
        422,
        VERIFICATION_ERROR_CODES.VERIFICATION_INVALID_STATE,
        "Persisted workflow intent is missing or invalid; verification blocked.",
      );
    }
    const intent = parsedIntent.data;

    const parsedPlan = workflowPlanSchema.safeParse(workflow.planJson);
    if (!parsedPlan.success) {
      throw new VerificationError(
        422,
        VERIFICATION_ERROR_CODES.VERIFICATION_INVALID_STATE,
        "Persisted workflow plan failed schema validation.",
      );
    }
    const plan = parsedPlan.data;

    const expectedPlanHash = computeCanonicalPlanHash(plan);
    if (expectedPlanHash !== plan.planHash || execution.planHash !== plan.planHash) {
      throw new VerificationError(
        409,
        VERIFICATION_ERROR_CODES.VERIFICATION_CLAIM_CONFLICT,
        "Execution planHash does not match canonical persisted plan.",
      );
    }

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

    if (this.registry) {
      const currentRegistryVersion = computeActionRegistryVersion(this.registry);
      if (plan.registryVersion !== currentRegistryVersion) {
        throw new VerificationError(
          409,
          VERIFICATION_ERROR_CODES.VERIFICATION_CLAIM_CONFLICT,
          `Plan registryVersion '${plan.registryVersion}' does not match current ActionRegistry '${currentRegistryVersion}'.`,
        );
      }
      const planValidation = validateWorkflowPlan({
        plan,
        intent,
        registry: this.registry,
        actor: params.actor,
        permissionEngine: this.permissionEngine,
      });
      if (!planValidation.valid) {
        throw new VerificationError(
          409,
          VERIFICATION_ERROR_CODES.VERIFICATION_INVALID_STATE,
          `Plan semantic validation failed before verification: ${planValidation.errors[0] ?? "invalid plan"}`,
        );
      }
    }

    const workflowSteps = await this.prisma.workflowStep.findMany({
      where: { workflowId: workflow.id },
      orderBy: { stepIndex: "asc" },
    });
    const stepById = new Map(workflowSteps.map((s) => [s.id, s]));

    // Select latest authoritative attempt per logical step bound to this execution and plan
    const latestAttemptByStepId = new Map<string, (typeof execution.stepAttempts)[number]>();
    for (const att of execution.stepAttempts) {
      if (
        !att.planHash ||
        att.planHash !== execution.planHash ||
        att.planVersion === null ||
        att.planVersion !== execution.planVersion ||
        !att.resolvedInputJson ||
        (att.status === "SUCCEEDED" && (!att.outputJson || !att.id))
      ) {
        continue;
      }
      const ws = stepById.get(att.workflowStepId);
      if (!ws || ws.workflowId !== workflow.id) continue;
      const existing = latestAttemptByStepId.get(ws.logicalStepId);
      if (!existing || att.attemptNumber > existing.attemptNumber) {
        latestAttemptByStepId.set(ws.logicalStepId, att);
      }
    }

    const checkInputs: StepVerificationCheckInput[] = plan.steps.map((planStep) => {
      const att = latestAttemptByStepId.get(planStep.stepId);
      const resolvedInput = (att?.resolvedInputJson ?? planStep.concreteInput ?? {}) as Record<
        string,
        unknown
      >;
      if (this.registry) {
        this.registry.checkAuthorization(planStep.actionId, params.actor, resolvedInput);
        if (
          att?.actionVersion !== undefined &&
          att.actionVersion !== null &&
          att.actionVersion !== planStep.actionVersion
        ) {
          throw new VerificationError(
            409,
            VERIFICATION_ERROR_CODES.VERIFICATION_INVALID_STATE,
            `Attempt actionVersion mismatch on step '${planStep.stepId}'.`,
          );
        }
        if (att?.status === "SUCCEEDED" && att.outputJson) {
          this.registry.validateOutput(planStep.actionId, att.outputJson);
        }
      }
      return {
        logicalStepId: planStep.stepId,
        persistedStepId: stepById.get(att?.workflowStepId ?? "")?.id,
        attemptId: att?.id,
        attemptNumber: att?.attemptNumber,
        planHash: att?.planHash ?? undefined,
        planVersion: att?.planVersion ?? undefined,
        actionId: planStep.actionId,
        actionVersion: planStep.actionVersion,
        actionMode: (planStep.concreteInput.mode as "PREPARE" | "EXECUTE" | undefined) ?? undefined,
        status: att?.status ?? "PENDING",
        outcome: att?.outcome ?? "NOT_EXECUTED",
        completeness: att?.completeness ?? null,
        resolvedInput,
        output: (att?.outputJson ?? null) as Record<string, unknown> | null,
      };
    });

    const evaluation = await runIndependentVerification({
      prisma: this.prisma,
      actor: params.actor,
      workflowId: workflow.id,
      executionId: execution.id,
      plan,
      intent,
      steps: checkInputs,
      strictAttemptProvenance: true,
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
