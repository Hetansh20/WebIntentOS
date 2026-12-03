import type { ActionCost } from "@intentflow/shared";

export interface ActionCostInput {
  baseCost: number;
  databaseCost: number;
  computationCost: number;
  mutationCost?: number;
  interactionCost?: number;
}

export function createActionCost(input: ActionCostInput): ActionCost {
  const mutationCost = input.mutationCost ?? 0;
  const interactionCost = input.interactionCost ?? 0;
  const totalCost =
    input.baseCost + input.databaseCost + input.computationCost + mutationCost + interactionCost;

  return Object.freeze({
    baseCost: input.baseCost,
    databaseCost: input.databaseCost,
    computationCost: input.computationCost,
    mutationCost,
    interactionCost,
    totalCost,
  });
}

export function computeAggregatePlanCost(costs: readonly ActionCost[]): number {
  let sum = 0;
  for (const c of costs) {
    if (!Number.isFinite(c.totalCost) || c.totalCost < 0) {
      throw new Error(`Invalid action cost encountered: ${String(c.totalCost)}`);
    }
    sum += c.totalCost;
  }
  return sum;
}
