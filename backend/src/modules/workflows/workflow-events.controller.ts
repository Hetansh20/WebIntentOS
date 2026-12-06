import type { NextFunction, Request, Response } from "express";
import { uuidSchema } from "@intentflow/shared";
import { AppError } from "../../errors/app-error.js";
import type { WorkflowEventsService } from "./workflow-events.service.js";

export class WorkflowEventsController {
  constructor(private readonly service: WorkflowEventsService) {}

  stream = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const workflowId = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowId.success) throw new AppError(400, "VALIDATION_ERROR", "Invalid workflow ID.");
      await this.service.assertStreamAccess(workflowId.data, req.auth);

      res.status(200);
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();

      let cursor = 0;
      let stopped = false;
      const heartbeat = setInterval(() => {
        if (!stopped) res.write(": keepalive\n\n");
      }, 15_000);

      const sendSnapshot = async () => {
        const snapshot = await this.service.snapshot(workflowId.data);
        if (snapshot) {
          res.write(`id: snapshot-${cursor++}\n`);
          res.write(`event: workflow.snapshot\n`);
          res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
        }
      };

      await sendSnapshot();

      let lastAuditCreatedAt: Date | undefined;
      const poll = setInterval(async () => {
        if (stopped) return;
        try {
          const snapshot = await this.service.snapshot(workflowId.data);
          const events = await this.service.latestAuditSince(workflowId.data, lastAuditCreatedAt);
          for (const event of events) {
            lastAuditCreatedAt = event.createdAt;
            res.write(`id: ${event.id}\n`);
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
          if (
            snapshot &&
            ["COMPLETED", "FAILED", "BLOCKED", "CANCELLED"].includes(snapshot.status)
          ) {
            res.write(`id: terminal-${cursor++}\n`);
            res.write(`event: workflow.terminal\n`);
            res.write(
              `data: ${JSON.stringify({ workflowId: workflowId.data, status: snapshot.status, resultDescriptors: [] })}\n\n`,
            );
            clearInterval(poll);
            clearInterval(heartbeat);
            stopped = true;
            this.service.releaseStream(req.auth!.userId);
            res.end();
          }
        } catch {
          // Keep stream alive; next poll will retry. No sensitive error payload is sent.
        }
      }, 1500);

      req.on("close", () => {
        stopped = true;
        clearInterval(poll);
        clearInterval(heartbeat);
        this.service.releaseStream(req.auth!.userId);
      });
    } catch (err) {
      next(err);
    }
  };
}
