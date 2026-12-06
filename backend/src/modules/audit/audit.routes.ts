import { Router } from "express";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { AuditController } from "./audit.controller.js";

export function createAuditRouter(controller: AuditController, auth: AuthRuntimeContext): Router {
  const router = Router();
  router.get("/", auth.requireAuth, auth.requirePermission("audit:read_all"), controller.list);
  router.get(
    "/:auditId",
    auth.requireAuth,
    auth.requirePermission("audit:read_all"),
    controller.getById,
  );
  return router;
}
