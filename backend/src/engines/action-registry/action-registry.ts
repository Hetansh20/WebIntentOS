import {
  ACTION_ERROR_CODES,
  ACTION_IDS,
  actionIdSchema,
  type ActionCategory,
  type ActionId,
  type AiSafeActionCatalogueEntry,
  type ExecutionOutcome,
  type PermissionCode,
  type PublicActionMetadata,
} from "@intentflow/shared";
import { AppError } from "../../errors/app-error.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { createFailClosedExecutionContextResolver } from "./action-context.js";
import { projectAiSafeCatalogueEntry, projectPublicMetadata } from "./action-catalogue.js";
import {
  assertActorAuthorizedForAction,
  assertApprovalPolicySatisfied,
  resolveRequiredPermissionsForAction,
} from "./action-policy.js";
import { ActionRegistryError } from "./action-registry.errors.js";
import { validateActionDefinition } from "./action.schema.js";
import {
  defineAction,
  type ActionDefinition,
  type ActionExecutionContext,
  type AnyActionDefinition,
  type ApprovalAuthority,
  type ExecutionContextResolver,
} from "./action.types.js";

function deepCloneAndFreezePlain<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => deepCloneAndFreezePlain(item))) as unknown as T;
  }
  const cloned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    cloned[k] = deepCloneAndFreezePlain(v);
  }
  return Object.freeze(cloned) as T;
}

export interface ActionRegistryOptions {
  executionContextResolver?: ExecutionContextResolver;
  approvalAuthority?: ApprovalAuthority;
}

export interface ActionExecutionOutcomeResult<TOutput = unknown> {
  outcome: ExecutionOutcome;
  output?: TOutput;
  error?: unknown;
}

function hasCommitEvidence(def: AnyActionDefinition, rawOutput: unknown): boolean {
  if (rawOutput === null || typeof rawOutput !== "object" || Array.isArray(rawOutput)) {
    return false;
  }
  const obj = rawOutput as Record<string, unknown>;
  if (obj.__commitConfirmed === true) {
    return true;
  }
  if (def.sideEffect === "ARTIFACT_CREATION") {
    const report = obj.report as Record<string, unknown> | undefined;
    const desc = obj.artifactDescriptor as Record<string, unknown> | undefined;
    return (
      typeof obj.reportId === "string" &&
      report?.status === "GENERATED" &&
      typeof desc?.checksumSha256 === "string"
    );
  }
  if (def.sideEffect === "BUSINESS_MUTATION") {
    if (obj.stage === "EXECUTED" && obj.result !== null && typeof obj.result === "object") {
      return true;
    }
    if (
      obj.stage === "PREVIEW" &&
      obj.preview !== null &&
      typeof obj.preview === "object" &&
      typeof (obj.preview as Record<string, unknown>).confirmationId === "string"
    ) {
      return true;
    }
  }
  return false;
}

export class ActionRegistry {
  readonly #definitions = new Map<ActionId, AnyActionDefinition>();
  private readonly permissionEngine: PermissionEngine;
  private readonly executionContextResolver: ExecutionContextResolver;
  private readonly approvalAuthority?: ApprovalAuthority;
  private frozen = false;

  constructor(permissionEngine: PermissionEngine, options?: ActionRegistryOptions) {
    this.permissionEngine = permissionEngine;
    this.executionContextResolver =
      options?.executionContextResolver ?? createFailClosedExecutionContextResolver();
    this.approvalAuthority = options?.approvalAuthority;
  }

  register<TInput, TOutput>(definition: ActionDefinition<TInput, TOutput>): this {
    if (this.frozen) {
      throw new ActionRegistryError({
        statusCode: 500,
        code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
        message: "ActionRegistry is frozen and cannot accept new registrations.",
        classification: "PERMANENT",
      });
    }

    const normalized = defineAction(definition);
    validateActionDefinition(normalized);

    if (this.#definitions.has(definition.id)) {
      throw new ActionRegistryError({
        statusCode: 500,
        code: ACTION_ERROR_CODES.ACTION_ALREADY_REGISTERED,
        message: `Duplicate action registration rejected for '${definition.id}'.`,
        classification: "PERMANENT",
      });
    }

    const deeplyFrozenDef: AnyActionDefinition = Object.freeze({
      id: normalized.id,
      version: normalized.version,
      title: normalized.title,
      description: normalized.description,
      category: normalized.category,
      inputSchema: normalized.inputSchema,
      outputSchema: normalized.outputSchema,
      requiredPermissions: deepCloneAndFreezePlain(normalized.requiredPermissions),
      ...(normalized.dynamicPermissionResolver
        ? { dynamicPermissionResolver: normalized.dynamicPermissionResolver }
        : {}),
      ...(normalized.dynamicPermissionHint
        ? { dynamicPermissionHint: normalized.dynamicPermissionHint }
        : {}),
      riskLevel: normalized.riskLevel,
      sideEffect: normalized.sideEffect,
      approvalPolicy: normalized.approvalPolicy,
      preconditions: deepCloneAndFreezePlain(normalized.preconditions),
      effects: deepCloneAndFreezePlain(normalized.effects),
      inputPorts: deepCloneAndFreezePlain(normalized.inputPorts),
      outputPorts: deepCloneAndFreezePlain(normalized.outputPorts),
      dependencies: deepCloneAndFreezePlain(normalized.dependencies),
      cost: deepCloneAndFreezePlain(normalized.cost),
      timeoutMs: normalized.timeoutMs,
      retryPolicy: deepCloneAndFreezePlain(normalized.retryPolicy),
      idempotency: deepCloneAndFreezePlain(normalized.idempotency),
      verification: deepCloneAndFreezePlain(normalized.verification),
      businessServiceName: normalized.businessServiceName,
      handler: normalized.handler,
    });

    this.#definitions.set(definition.id, deeplyFrozenDef);
    return this;
  }

  freeze(): this {
    this.frozen = true;
    return this;
  }

  isFrozen(): boolean {
    return this.frozen;
  }

  assertAllRequiredActionsRegistered(): void {
    const missing = ACTION_IDS.filter((id) => !this.#definitions.has(id));
    if (missing.length > 0) {
      throw new ActionRegistryError({
        statusCode: 500,
        code: ACTION_ERROR_CODES.ACTION_DEFINITION_INVALID,
        message: `ActionRegistry is missing required actions: ${missing.join(", ")}`,
        classification: "PERMANENT",
      });
    }
  }

  has(actionId: string): actionId is ActionId {
    const parsed = actionIdSchema.safeParse(actionId);
    if (!parsed.success) return false;
    return this.#definitions.has(parsed.data);
  }

  private resolveInternalDefinition(actionId: string): AnyActionDefinition {
    const parsed = actionIdSchema.safeParse(actionId);
    if (!parsed.success) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_NOT_FOUND,
        message: `Unregistered or invalid action identifier '${actionId}'.`,
        classification: "PERMANENT",
      });
    }
    const def = this.#definitions.get(parsed.data);
    if (!def) {
      throw new ActionRegistryError({
        statusCode: 404,
        code: ACTION_ERROR_CODES.ACTION_NOT_FOUND,
        message: `Action '${parsed.data}' is not registered in this registry instance.`,
        classification: "PERMANENT",
      });
    }
    return def;
  }

  list(): PublicActionMetadata[] {
    return [...this.#definitions.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((def) => projectPublicMetadata(def));
  }

  listByCategory(category: ActionCategory): PublicActionMetadata[] {
    return this.list().filter((meta) => meta.category === category);
  }

  getPublicMetadata(actionId: string): PublicActionMetadata {
    return projectPublicMetadata(this.resolveInternalDefinition(actionId));
  }

  getCatalogueForActor(actor: AuthenticatedUser): PublicActionMetadata[] {
    return [...this.#definitions.values()]
      .filter(
        (def) => this.permissionEngine.evaluatePermissions(actor, def.requiredPermissions).allowed,
      )
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((def) => projectPublicMetadata(def));
  }

  getAiSafeCatalogueForActor(
    actor: AuthenticatedUser,
    options?: { includeUnavailable?: boolean },
  ): AiSafeActionCatalogueEntry[] {
    const entries = [...this.#definitions.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((def) =>
        projectAiSafeCatalogueEntry({
          definition: def,
          actor,
          permissionEngine: this.permissionEngine,
        }),
      );

    if (options?.includeUnavailable) {
      return entries;
    }
    return entries.filter((e) => e.availability !== "UNAVAILABLE");
  }

  validateInput(actionId: string, rawInput: unknown): unknown {
    const def = this.resolveInternalDefinition(actionId);
    const parsed = def.inputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Input validation failed for '${def.id}': ${parsed.error.issues[0]?.message ?? "invalid input"}`,
        classification: "PERMANENT",
        details: {
          actionId: def.id,
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }
    return parsed.data;
  }

  validateOutput(actionId: string, rawOutput: unknown): unknown {
    const def = this.resolveInternalDefinition(actionId);
    const parsed = def.outputSchema.safeParse(rawOutput);
    if (!parsed.success) {
      throw new ActionRegistryError({
        statusCode: 500,
        code: ACTION_ERROR_CODES.ACTION_OUTPUT_INVALID,
        message: `Output contract validation failed for '${def.id}': ${parsed.error.issues[0]?.message ?? "invalid output"}`,
        classification: "PERMANENT",
        details: {
          actionId: def.id,
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }
    return parsed.data;
  }

  resolveRequiredPermissions(actionId: string, rawInput?: unknown): PermissionCode[] {
    const def = this.resolveInternalDefinition(actionId);
    const validatedInput =
      rawInput !== undefined ? this.validateInput(actionId, rawInput) : undefined;
    return resolveRequiredPermissionsForAction(def, validatedInput);
  }

  checkAuthorization(
    actionId: string,
    actor: AuthenticatedUser,
    rawInput?: unknown,
  ): PermissionCode[] {
    const def = this.resolveInternalDefinition(actionId);
    const validatedInput =
      rawInput !== undefined ? this.validateInput(actionId, rawInput) : undefined;
    return assertActorAuthorizedForAction({
      permissionEngine: this.permissionEngine,
      actor,
      definition: def,
      validatedInput,
    });
  }

  async executeWithOutcome<TOutput = unknown>(
    actionId: string,
    rawInput: unknown,
    ctx: ActionExecutionContext,
  ): Promise<ActionExecutionOutcomeResult<TOutput>> {
    let def: AnyActionDefinition;
    try {
      def = this.resolveInternalDefinition(actionId);
      const resolvedCtx = await this.executionContextResolver.resolveExecutionContext(ctx);
      const validatedInput = this.validateInput(def.id, rawInput);
      assertActorAuthorizedForAction({
        permissionEngine: this.permissionEngine,
        actor: resolvedCtx.actor,
        definition: def,
        validatedInput,
      });
      await assertApprovalPolicySatisfied({
        definition: def,
        validatedInput,
        ctx: resolvedCtx,
        approvalAuthority: this.approvalAuthority,
      });

      let rawOutput: unknown;
      try {
        const inputObj = validatedInput as { mode?: string } | null;
        if (
          def.approvalPolicy === "REQUIRED" &&
          inputObj?.mode === "EXECUTE" &&
          this.approvalAuthority?.executeWithinApprovedTransaction
        ) {
          rawOutput = await this.approvalAuthority.executeWithinApprovedTransaction({
            actionId: def.id,
            validatedInput,
            ctx: resolvedCtx,
            invokeHandler: (txCtx) => def.handler(validatedInput, txCtx),
          });
        } else {
          rawOutput = await def.handler(validatedInput, resolvedCtx);
        }
      } catch (err) {
        if (err instanceof ActionRegistryError) {
          return { outcome: err.executionOutcome, error: err };
        }
        if (def.sideEffect === "READ_ONLY") {
          return { outcome: "FAILED_CONFIRMED_NO_EFFECT", error: err };
        }
        if (
          err instanceof AppError &&
          err.details &&
          (err.details as { rollbackConfirmed?: unknown }).rollbackConfirmed === true
        ) {
          return { outcome: "FAILED_CONFIRMED_NO_EFFECT", error: err };
        }
        return { outcome: "OUTCOME_UNKNOWN", error: err };
      }

      try {
        const validated = this.validateOutput(def.id, rawOutput) as TOutput;
        return { outcome: "SUCCEEDED", output: validated };
      } catch (err) {
        if (def.sideEffect === "READ_ONLY") {
          return { outcome: "FAILED_CONFIRMED_NO_EFFECT", error: err };
        }
        const committed = hasCommitEvidence(def, rawOutput);
        return {
          outcome: committed ? "COMMITTED_OUTPUT_INVALID" : "OUTCOME_UNKNOWN",
          error: err,
        };
      }
    } catch (err) {
      return { outcome: "NOT_EXECUTED", error: err };
    }
  }

  async execute<TOutput = unknown>(
    actionId: string,
    rawInput: unknown,
    ctx: ActionExecutionContext,
  ): Promise<TOutput> {
    const result = await this.executeWithOutcome<TOutput>(actionId, rawInput, ctx);
    if (result.outcome === "SUCCEEDED") {
      return result.output as TOutput;
    }
    throw result.error;
  }
}
