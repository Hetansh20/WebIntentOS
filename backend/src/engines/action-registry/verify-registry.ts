import { ACTION_IDS } from "@intentflow/shared";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { buildBusinessServices } from "../../modules/business.wiring.js";
import { PermissionEngine } from "../permissions/permission.engine.js";
import { createActionRegistry } from "./action-registry.factory.js";

function main(): void {
  const permissionEngine = new PermissionEngine();
  // Registry initialization & metadata validation do not execute database queries.
  const dummyPrisma = {} as PrismaClient;
  const services = buildBusinessServices(dummyPrisma, {
    permissionEngine,
  } as unknown as Parameters<typeof buildBusinessServices>[1]);

  const registry = createActionRegistry(services, permissionEngine);
  const catalogue = registry.list();

  if (catalogue.length !== ACTION_IDS.length) {
    throw new Error(`Expected ${ACTION_IDS.length} registered actions, found ${catalogue.length}.`);
  }

  // Verify AI-safe catalogue projection across a sample actor produces zero handlers/secrets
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
  const serialized = JSON.stringify(aiProjection);
  if (serialized.includes("function") || serialized.includes("handler")) {
    throw new Error("AI-safe catalogue projection leaked executable handler metadata.");
  }

  console.log(
    JSON.stringify(
      {
        verified: true,
        frozen: registry.isFrozen(),
        registeredCount: catalogue.length,
        actionIds: catalogue.map((a) => a.id),
      },
      null,
      2,
    ),
  );
}

main();
