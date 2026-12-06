import express, { Router } from "express";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { SavedObjectivesController } from "./saved-objectives.controller.js";

export function createSavedObjectivesRouter(
  controller: SavedObjectivesController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get("/", auth.requireAuth, auth.requirePermission("workflows:create"), controller.list);
  router.post(
    "/",
    express.json({ limit: "16kb" }),
    auth.requireAuth,
    auth.requirePermission("workflows:create"),
    auth.requireCsrf,
    controller.create,
  );
  router.patch(
    "/:id",
    express.json({ limit: "16kb" }),
    auth.requireAuth,
    auth.requirePermission("workflows:create"),
    auth.requireCsrf,
    controller.update,
  );
  router.delete(
    "/:id",
    auth.requireAuth,
    auth.requirePermission("workflows:create"),
    auth.requireCsrf,
    controller.remove,
  );
  return router;
}
