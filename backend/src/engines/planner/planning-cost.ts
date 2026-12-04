import { PLAN_ERROR_CODES, type ActionCost } from "@intentflow/shared";
import { computeAggregatePlanCost } from "../action-registry/action-cost.js";
import { PlannerError } from "./planner.errors.js";

export function validateAndComputeStepCost(cost: ActionCost): number {
  if (!Number.isFinite(cost.totalCost) || cost.totalCost < 0) {
    throw new PlannerError({
      statusCode: 500,
      code: PLAN_ERROR_CODES.PLAN_REGISTRY_INVALID,
      message: `Invalid action cost encountered: ${String(cost.totalCost)}`,
      classification: "INTERNAL",
    });
  }
  return computeAggregatePlanCost([cost]);
}

export function validateTotalPlanCost(costs: readonly ActionCost[]): number {
  return computeAggregatePlanCost(costs);
}
