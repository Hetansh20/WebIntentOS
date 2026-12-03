import {
  ACTION_ERROR_CODES,
  ACTION_IDS,
  actionIdSchema,
  type ActionCategory,
  type ActionId,
  type AiSafeActionCatalogueEntry,
  type PermissionCode,
  type PublicActionMetadata,
} from "@intentflow/shared";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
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
} from "./action.types.js";

export class ActionRegistry {
  private readonly definitions = new Map<ActionId, AnyActionDefinition>();
  private readonly permissionEngine: PermissionEngine;
  private frozen = false;

  constructor(permissionEngine: PermissionEngine) {
    this.permissionEngine = permissionEngine;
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

    if (this.definitions.has(definition.id)) {
      throw new ActionRegistryError({
        statusCode: 500,
        code: ACTION_ERROR_CODES.ACTION_ALREADY_REGISTERED,
        message: `Duplicate action registration rejected for '${definition.id}'.`,
        classification: "PERMANENT",
      });
    }

    this.definitions.set(definition.id, Object.freeze({ ...normalized }));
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
    const missing = ACTION_IDS.filter((id) => !this.definitions.has(id));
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
    return this.definitions.has(parsed.data);
  }

  get(actionId: string): AnyActionDefinition {
    const parsed = actionIdSchema.safeParse(actionId);
    if (!parsed.success) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_NOT_FOUND,
        message: `Unregistered or invalid action identifier '${actionId}'.`,
        classification: "PERMANENT",
      });
    }
    const def = this.definitions.get(parsed.data);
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
    return [...this.definitions.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((def) => projectPublicMetadata(def));
  }

  listByCategory(category: ActionCategory): PublicActionMetadata[] {
    return this.list().filter((meta) => meta.category === category);
  }

  getPublicMetadata(actionId: string): PublicActionMetadata {
    return projectPublicMetadata(this.get(actionId));
  }

  getCatalogueForActor(actor: AuthenticatedUser): PublicActionMetadata[] {
    return [...this.definitions.values()]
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
    const entries = [...this.definitions.values()]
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
    const def = this.get(actionId);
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
    const def = this.get(actionId);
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
    const def = this.get(actionId);
    const validatedInput =
      rawInput !== undefined ? this.validateInput(actionId, rawInput) : undefined;
    return resolveRequiredPermissionsForAction(def, validatedInput);
  }

  checkAuthorization(
    actionId: string,
    actor: AuthenticatedUser,
    rawInput?: unknown,
  ): PermissionCode[] {
    const def = this.get(actionId);
    const validatedInput =
      rawInput !== undefined ? this.validateInput(actionId, rawInput) : undefined;
    return assertActorAuthorizedForAction({
      permissionEngine: this.permissionEngine,
      actor,
      definition: def,
      validatedInput,
    });
  }

  async execute<TOutput = unknown>(
    actionId: string,
    rawInput: unknown,
    ctx: ActionExecutionContext,
  ): Promise<TOutput> {
    const def = this.get(actionId);

    // 1. Validate input strictly before resolving dynamic permissions or invoking services
    const validatedInput = this.validateInput(def.id, rawInput);

    // 2. Re-evaluate static + input-dependent dynamic permissions on every execution
    assertActorAuthorizedForAction({
      permissionEngine: this.permissionEngine,
      actor: ctx.actor,
      definition: def,
      validatedInput,
    });

    // 3. Enforce approval gate for consequential business mutations
    assertApprovalPolicySatisfied({
      definition: def,
      validatedInput,
      ctx,
    });

    // 4. Execute underlying Layer 7 business service adapter
    const rawOutput = await def.handler(validatedInput, ctx);

    // 5. Validate output contract strictly before returning to caller/planner
    return this.validateOutput(def.id, rawOutput) as TOutput;
  }
}
