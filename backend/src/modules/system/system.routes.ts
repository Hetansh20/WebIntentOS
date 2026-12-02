import { Router } from "express";
import type { SystemController } from "./system.controller.js";

export function createSystemRouter(controller: SystemController): Router {
  const router = Router();
  router.get("/health", controller.getHealth);
  router.get("/ready", controller.getReady);
  return router;
}
