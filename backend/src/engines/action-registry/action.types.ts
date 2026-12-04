import type {
  ActionApprovalPolicy,
  ActionCategory,
  ActionCost,
  ActionDependency,
  ActionEffect,
  ActionId,
  ActionIdempotencyDescriptor,
  ActionInputPort,
  ActionOutputPort,
  ActionPrecondition,
  ActionRetryPolicy,
  ActionRiskLevel,
  ActionSideEffect,
  ActionVerificationDescriptor,
  PermissionCode,
} from "@intentflow/shared";
import type { z } from "zod";
import type { AuthenticatedUser } from "../permissions/permission.types.js";

export interface ExecutionContextResolver {
  resolveExecutionContext(ctx: ActionExecutionContext): Promise<ActionExecutionContext>;
}

export interface ApprovalAuthority {
  assertApproved(params: {
    actionId: ActionId;
    validatedInput: unknown;
    ctx: ActionExecutionContext;
  }): Promise<void>;
  executeWithinApprovedTransaction?<TOutput>(params: {
    actionId: ActionId;
    validatedInput: unknown;
    ctx: ActionExecutionContext;
    invokeHandler: (txCtx: ActionExecutionContext) => Promise<TOutput>;
  }): Promise<TOutput>;
}

export interface ActionExecutionContext {
  readonly actor: AuthenticatedUser;
  readonly correlationId: string;
  readonly workflowId?: string;
  readonly executionId?: string;
  readonly claimToken?: string;
  readonly planHash?: string;
  readonly planVersion?: number;
  readonly stepId?: string;
  readonly workflowStepId?: string;
  readonly attemptId?: string;
  readonly idempotencyKey?: string;
  readonly approvalEvidenceId?: string;
  readonly txToken?: object;
  readonly signal?: AbortSignal;
}

export type DynamicPermissionResolver<TInput> = (input: TInput) => readonly PermissionCode[];

export type ActionHandler<TInput, TOutput> = (
  input: TInput,
  ctx: ActionExecutionContext,
) => Promise<TOutput>;

export interface ActionDefinition<TInput = unknown, TOutput = unknown> {
  readonly id: ActionId;
  readonly version: number;
  readonly title: string;
  readonly description: string;
  readonly category: ActionCategory;

  readonly inputSchema: z.ZodType<TInput>;
  readonly outputSchema: z.ZodType<TOutput>;

  readonly requiredPermissions: readonly PermissionCode[];
  readonly dynamicPermissionResolver?: DynamicPermissionResolver<TInput>;
  readonly dynamicPermissionHint?: string;

  readonly riskLevel: ActionRiskLevel;
  readonly sideEffect: ActionSideEffect;
  readonly approvalPolicy: ActionApprovalPolicy;

  readonly preconditions: readonly ActionPrecondition[];
  readonly effects: readonly ActionEffect[];
  readonly inputPorts: readonly ActionInputPort[];
  readonly outputPorts: readonly ActionOutputPort[];
  readonly dependencies: readonly ActionDependency[];

  readonly cost: ActionCost;
  readonly timeoutMs: number;
  readonly retryPolicy: ActionRetryPolicy;
  readonly idempotency: ActionIdempotencyDescriptor;
  readonly verification: ActionVerificationDescriptor;
  readonly businessServiceName: string;

  readonly handler: ActionHandler<TInput, TOutput>;
}

export interface AnyActionDefinition {
  readonly id: ActionId;
  readonly version: number;
  readonly title: string;
  readonly description: string;
  readonly category: ActionCategory;

  readonly inputSchema: z.ZodType<unknown>;
  readonly outputSchema: z.ZodType<unknown>;

  readonly requiredPermissions: readonly PermissionCode[];
  readonly dynamicPermissionResolver?: (input: unknown) => readonly PermissionCode[];
  readonly dynamicPermissionHint?: string;

  readonly riskLevel: ActionRiskLevel;
  readonly sideEffect: ActionSideEffect;
  readonly approvalPolicy: ActionApprovalPolicy;

  readonly preconditions: readonly ActionPrecondition[];
  readonly effects: readonly ActionEffect[];
  readonly inputPorts: readonly ActionInputPort[];
  readonly outputPorts: readonly ActionOutputPort[];
  readonly dependencies: readonly ActionDependency[];

  readonly cost: ActionCost;
  readonly timeoutMs: number;
  readonly retryPolicy: ActionRetryPolicy;
  readonly idempotency: ActionIdempotencyDescriptor;
  readonly verification: ActionVerificationDescriptor;
  readonly businessServiceName: string;

  readonly handler: (input: unknown, ctx: ActionExecutionContext) => Promise<unknown>;
}

export function defineAction<TInput, TOutput>(
  definition: ActionDefinition<TInput, TOutput>,
): AnyActionDefinition {
  const { dynamicPermissionResolver, ...rest } = definition;
  return {
    ...rest,
    inputSchema: definition.inputSchema as z.ZodType<unknown>,
    outputSchema: definition.outputSchema as z.ZodType<unknown>,
    ...(dynamicPermissionResolver
      ? {
          dynamicPermissionResolver: (raw: unknown) =>
            dynamicPermissionResolver(definition.inputSchema.parse(raw)),
        }
      : {}),
    handler: (raw: unknown, ctx: ActionExecutionContext) =>
      definition.handler(definition.inputSchema.parse(raw), ctx),
  };
}
