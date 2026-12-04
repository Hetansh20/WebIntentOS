import { pathToFileURL } from "node:url";
import { ACTION_IDS } from "@intentflow/shared";
import {
  listRegisteredVerificationStrategies,
  resolveVerificationStrategy,
} from "./verification-registry.js";

export async function runVerificationCliCheck(): Promise<Record<string, unknown>> {
  const strategies = listRegisteredVerificationStrategies();
  const coveredActions: string[] = [];
  for (const actionId of ACTION_IDS) {
    const strategy = resolveVerificationStrategy(actionId);
    if (!strategy) {
      throw new Error(`Missing verification strategy for ${actionId}`);
    }
    coveredActions.push(actionId);
  }

  let unknownRejected = false;
  try {
    resolveVerificationStrategy("unknown.action");
  } catch {
    unknownRejected = true;
  }
  if (!unknownRejected) {
    throw new Error("Expected unknown action verification strategy lookup to fail closed.");
  }

  return {
    verified: true,
    mode: "OFFLINE_VERIFICATION_STRATEGY_REGISTRY",
    coveredActionsCount: coveredActions.length,
    totalRegisteredActions: Object.keys(strategies).length,
    unknownStrategyRejected: unknownRejected,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runVerificationCliCheck()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
