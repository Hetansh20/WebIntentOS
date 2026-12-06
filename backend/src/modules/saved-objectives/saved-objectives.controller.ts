import type { NextFunction, Request, Response } from "express";
import {
  createSavedObjectiveRequestSchema,
  paginationQueryBaseSchema,
  updateSavedObjectiveRequestSchema,
  uuidSchema,
} from "@intentflow/shared";
import { AppError } from "../../errors/app-error.js";
import type { SavedObjectivesService } from "./saved-objectives.service.js";

export class SavedObjectivesController {
  constructor(private readonly service: SavedObjectivesService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const parsed = paginationQueryBaseSchema.safeParse(req.query);
      if (!parsed.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid pagination query.");
      }
      const data = await this.service.list({
        actor: req.auth,
        page: parsed.data.page,
        limit: parsed.data.limit,
      });
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const parsed = createSavedObjectiveRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid saved objective payload.", {
          issues: parsed.error.issues,
        });
      }
      const data = await this.service.create({ actor: req.auth, input: parsed.data });
      res.status(201).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const id = uuidSchema.safeParse(req.params.id);
      if (!id.success) throw new AppError(400, "VALIDATION_ERROR", "Invalid objective ID.");
      const parsed = updateSavedObjectiveRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid saved objective update payload.", {
          issues: parsed.error.issues,
        });
      }
      const data = await this.service.update({
        actor: req.auth,
        id: id.data,
        input: parsed.data,
      });
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };

  remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const id = uuidSchema.safeParse(req.params.id);
      if (!id.success) throw new AppError(400, "VALIDATION_ERROR", "Invalid objective ID.");
      const data = await this.service.remove({ actor: req.auth, id: id.data });
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };
}
