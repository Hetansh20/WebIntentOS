import { pathToFileURL } from "node:url";
import {
  ACTION_IDS,
  ACTION_PORT_TYPES,
  isKnownPermissionCode,
  type PublicActionMetadata,
} from "@intentflow/shared";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { buildBusinessServices } from "../../modules/business.wiring.js";
import { PermissionEngine } from "../permissions/permission.engine.js";
import { arePortTypesCompatible } from "./action-bindings.js";
import type { ActionRegistry } from "./action-registry.js";
import { createActionRegistry } from "./action-registry.factory.js";

const PORT_TYPE_SET = new Set<string>(ACTION_PORT_TYPES);

export function verifyRegistryStaticIntegrity(registry: ActionRegistry): {
  registeredCount: number;
  dependencyEdgesChecked: number;
  actionIds: string[];
} {
  if (!registry.isFrozen()) {
    throw new Error("ActionRegistry must be frozen after startup initialization.");
  }

  const catalogue = registry.list();
  if (catalogue.length !== ACTION_IDS.length) {
    throw new Error(`Expected ${ACTION_IDS.length} registered actions, found ${catalogue.length}.`);
  }

  const byId = new Map<string, PublicActionMetadata>();
  for (const meta of catalogue) {
    if (byId.has(meta.id)) {
      throw new Error(`Duplicate action identifier '${meta.id}' detected in catalogue.`);
    }
    byId.set(meta.id, meta);

    for (const perm of meta.requiredPermissions) {
      if (!isKnownPermissionCode(perm)) {
        throw new Error(`Action '${meta.id}' declares unknown permission '${perm}'.`);
      }
    }

    const inputPortKeys = new Set<string>();
    for (const port of meta.inputPorts) {
      if (inputPortKeys.has(port.key)) {
        throw new Error(`Action '${meta.id}' has duplicate input port '${port.key}'.`);
      }
      inputPortKeys.add(port.key);
      if (!PORT_TYPE_SET.has(port.type)) {
        throw new Error(
          `Action '${meta.id}' input port '${port.key}' has unsupported type '${port.type}'.`,
        );
      }
    }

    const outputPortKeys = new Set<string>();
    for (const port of meta.outputPorts) {
      if (outputPortKeys.has(port.key)) {
        throw new Error(`Action '${meta.id}' has duplicate output port '${port.key}'.`);
      }
      outputPortKeys.add(port.key);
      if (!PORT_TYPE_SET.has(port.type)) {
        throw new Error(
          `Action '${meta.id}' output port '${port.key}' has unsupported type '${port.type}'.`,
        );
      }
    }

    const costSum =
      meta.cost.baseCost +
      meta.cost.databaseCost +
      meta.cost.computationCost +
      meta.cost.mutationCost +
      meta.cost.interactionCost;
    if (
      !Number.isFinite(meta.cost.totalCost) ||
      meta.cost.totalCost < 0 ||
      Math.abs(costSum - meta.cost.totalCost) >= 0.0001
    ) {
      throw new Error(`Action '${meta.id}' has inconsistent or negative cost breakdown.`);
    }

    if (meta.timeoutMs < 500 || meta.timeoutMs > 120_000) {
      throw new Error(`Action '${meta.id}' has out-of-range timeoutMs (${meta.timeoutMs}).`);
    }

    if (meta.sideEffect === "BUSINESS_MUTATION" && meta.approvalPolicy !== "REQUIRED") {
      throw new Error(`Mutating action '${meta.id}' must require approvalPolicy === 'REQUIRED'.`);
    }
  }

  for (const expectedId of ACTION_IDS) {
    if (!byId.has(expectedId)) {
      throw new Error(`Missing canonical action '${expectedId}'.`);
    }
  }

  // Whole-registry dependency graph consistency + cycle check
  let dependencyEdgesChecked = 0;
  for (const target of catalogue) {
    for (const dep of target.dependencies) {
      dependencyEdgesChecked += 1;
      const source = byId.get(dep.actionId);
      if (!source) {
        throw new Error(`Action '${target.id}' references unknown dependency '${dep.actionId}'.`);
      }
      const sourcePort = source.outputPorts.find((p) => p.key === dep.outputPortKey);
      if (!sourcePort) {
        throw new Error(
          `Action '${target.id}' dependency references missing output port '${dep.actionId}.${dep.outputPortKey}'.`,
        );
      }
      const targetPort = target.inputPorts.find((p) => p.key === dep.targetInputKey);
      if (!targetPort) {
        throw new Error(
          `Action '${target.id}' dependency references missing input port '${target.id}.${dep.targetInputKey}'.`,
        );
      }
      if (!arePortTypesCompatible(sourcePort.type, targetPort.type)) {
        throw new Error(
          `Incompatible dependency port types: '${source.id}.${sourcePort.key}' (${sourcePort.type}) -> '${target.id}.${targetPort.key}' (${targetPort.type}).`,
        );
      }
    }
  }

  // Detect cycles in mandatory dependency edges
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visitMandatory(actionId: string): void {
    if (visited.has(actionId)) return;
    if (visiting.has(actionId)) {
      throw new Error(`Circular mandatory dependency detected involving '${actionId}'.`);
    }
    visiting.add(actionId);
    const meta = byId.get(actionId)!;
    for (const dep of meta.dependencies) {
      if (!dep.optional) {
        visitMandatory(dep.actionId);
      }
    }
    visiting.delete(actionId);
    visited.add(actionId);
  }
  for (const meta of catalogue) {
    visitMandatory(meta.id);
  }

  // Verify public metadata & AI-safe projections contain zero executable handlers
  const serializedPublic = JSON.stringify(catalogue);
  if (serializedPublic.includes("function") || serializedPublic.includes("handler")) {
    throw new Error("Public metadata projection leaked executable handler references.");
  }

  return {
    registeredCount: catalogue.length,
    dependencyEdgesChecked,
    actionIds: catalogue.map((a) => a.id),
  };
}

function main(): void {
  const permissionEngine = new PermissionEngine();
  // Static metadata verification does not execute database queries; ExecutionContextResolver fails closed.
  const dummyPrisma = {} as PrismaClient;
  const services = buildBusinessServices(dummyPrisma, {
    permissionEngine,
  } as unknown as Parameters<typeof buildBusinessServices>[1]);

  const registry = createActionRegistry(services, permissionEngine);
  const integrity = verifyRegistryStaticIntegrity(registry);

  const sampleActor = {
    userId: "00000000-0000-4000-8000-000000000001",
    email: "verify@intentflow.local",
    name: "Registry Verifier",
    role: "ADMIN" as const,
    permissions: ["products:read" as const, "inventory:read" as const],
    sessionId: "00000000-0000-4000-8000-000000000002",
    sessionVersion: 1,
  };
  const aiProjection = registry.getAiSafeCatalogueForActor(sampleActor, {
    includeUnavailable: true,
  });
  const serializedAi = JSON.stringify(aiProjection);
  if (serializedAi.includes("function") || serializedAi.includes("handler")) {
    throw new Error("AI-safe catalogue projection leaked executable handler metadata.");
  }

  console.log(
    JSON.stringify(
      {
        verified: true,
        mode: "STATIC_METADATA_AND_GRAPH_INTEGRITY",
        frozen: registry.isFrozen(),
        registeredCount: integrity.registeredCount,
        dependencyEdgesChecked: integrity.dependencyEdgesChecked,
        actionIds: integrity.actionIds,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
