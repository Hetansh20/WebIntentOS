import type { NextFunction, Request, Response } from "express";
import { uuidSchema } from "@intentflow/shared";
import { AppError } from "../../errors/app-error.js";
import {
  formatCompositeCursor,
  type CompositeEventCursor,
  type WorkflowEventsService,
} from "./workflow-events.service.js";

export class WorkflowEventsController {
  constructor(private readonly service: WorkflowEventsService) {}

  stream = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const auth = req.auth;
      const workflowId = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowId.success) throw new AppError(400, "VALIDATION_ERROR", "Invalid workflow ID.");
      await this.service.assertStreamAccess(workflowId.data, auth);

      const rawCursor =
        (typeof req.headers["last-event-id"] === "string"
          ? req.headers["last-event-id"]
          : undefined) ?? (typeof req.query.cursor === "string" ? req.query.cursor : undefined);
      const cursorCheck = await this.service.validateCursorForWorkflow(workflowId.data, rawCursor);

      res.status(200);
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();

      let seq = 0;
      let stopped = false;
      let released = false;
      let lastCursor: CompositeEventCursor | null = cursorCheck.cursor;
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let poll: ReturnType<typeof setInterval> | null = null;

      const cleanup = () => {
        stopped = true;
        if (poll) {
          clearInterval(poll);
          poll = null;
        }
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        if (!released) {
          released = true;
          this.service.releaseStream(auth.userId);
        }
      };

      heartbeat = setInterval(() => {
        if (!stopped && !res.writableEnded) {
          res.write(": keepalive\n\n");
        }
      }, 15_000);

      const sendSnapshot = async (resyncRequired: boolean) => {
        const snapshot = await this.service.snapshot(workflowId.data);
        if (snapshot && !stopped && !res.writableEnded) {
          res.write(`id: snapshot-${seq++}\n`);
          res.write(`event: workflow.snapshot\n`);
          res.write(`data: ${JSON.stringify({ ...snapshot, resyncRequired })}\n\n`);
        }
      };

      await sendSnapshot(cursorCheck.resyncRequired);

      poll = setInterval(async () => {
        if (stopped || res.writableEnded) {
          cleanup();
          return;
        }
        try {
          const authCheck = await this.service.revalidateStreamAccess(workflowId.data, auth);
          if (!authCheck.authorized) {
            if (!res.writableEnded) {
              res.write(`id: unauthorized-${seq++}\n`);
              res.write(`event: workflow.unauthorized\n`);
              res.write(
                `data: ${JSON.stringify({
                  workflowId: workflowId.data,
                  code: authCheck.code ?? "PERMISSION_DENIED",
                })}\n\n`,
              );
              res.end();
            }
            cleanup();
            return;
          }

          const snapshot = await this.service.snapshot(workflowId.data);
          const events = await this.service.latestAuditSince(workflowId.data, lastCursor);
          for (const event of events) {
            lastCursor = { createdAt: event.createdAt, id: event.id };
            if (!stopped && !res.writableEnded) {
              res.write(`id: ${formatCompositeCursor(event.createdAt, event.id)}\n`);
              res.write(`event: workflow.state_changed\n`);
              res.write(
                `data: ${JSON.stringify({
                  workflowId: workflowId.data,
                  eventType: event.eventType,
                  outcome: event.outcome,
                  timestamp: event.createdAt.toISOString(),
                })}\n\n`,
              );
            }
          }
          if (
            snapshot &&
            ["COMPLETED", "FAILED", "BLOCKED", "CANCELLED"].includes(snapshot.status)
          ) {
            if (!res.writableEnded) {
              res.write(`id: terminal-${seq++}\n`);
              res.write(`event: workflow.terminal\n`);
              res.write(
                `data: ${JSON.stringify({
                  workflowId: workflowId.data,
                  status: snapshot.status,
                  resultDescriptors: [],
                })}\n\n`,
              );
              res.end();
            }
            cleanup();
          }
        } catch {
          // Keep stream alive; next poll will retry. No sensitive error payload is sent.
        }
      }, 1500);

      req.on("close", cleanup);
      req.on("aborted", cleanup);
      res.on("close", cleanup);
      res.on("error", cleanup);
    } catch (err) {
      next(err);
    }
  };
}
