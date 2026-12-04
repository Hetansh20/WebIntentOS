import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { ExecutionContextResolver } from "../action-registry/action.types.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import { PlannerEngine } from "./planner.engine.js";
import type { PlannerLimits } from "./planner.types.js";

export function createPlannerEngine(params: {
  registry: ActionRegistry;
  permissionEngine: PermissionEngine;
  executionContextResolver: ExecutionContextResolver;
  limits?: PlannerLimits;
  nowMs?: () => number;
}): PlannerEngine {
  return new PlannerEngine(params);
}
