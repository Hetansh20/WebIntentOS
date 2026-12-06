import { Router } from "express";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { BenchmarksController } from "./benchmarks.controller.js";

export function createBenchmarksRouter(
  controller: BenchmarksController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get("/", auth.requireAuth, controller.getLatest);
  router.get("/export", auth.requireAuth, controller.exportReport);
  return router;
}
