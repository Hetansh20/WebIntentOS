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
    let cleanup: (() => void) | null = null;
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const auth = req.auth;
      const workflowId = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowId.success) throw new AppError(400, "VALIDATION_ERROR", "Invalid workflow ID.");
      await this.service.assertStreamAccess(workflowId.data, auth);

      let seq = 0;
      let stopped = false;
      let released = false;
      let inFlight = false;
      let consecutiveErrors = 0;
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let pollTimer: ReturnType<typeof setTimeout> | null = null;
      const drainResolvers = new Set<() => void>();

      cleanup = () => {
        stopped = true;
        if (pollTimer) {
          clearTimeout(pollTimer);
          pollTimer = null;
        }
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        for (const resolve of drainResolvers) {
          resolve();
        }
        drainResolvers.clear();
        if (!released) {
          released = true;
          this.service.releaseStream(auth.userId);
        }
      };

      // Register cleanup listeners immediately after stream slot acquisition
      req.on("close", cleanup);
      req.on("aborted", cleanup);
      res.on("close", cleanup);
      res.on("error", cleanup);

      const rawCursor =
        (typeof req.headers["last-event-id"] === "string"
          ? req.headers["last-event-id"]
          : undefined) ?? (typeof req.query.cursor === "string" ? req.query.cursor : undefined);
      const cursorCheck = await this.service.validateCursorForWorkflow(workflowId.data, rawCursor);
      if (stopped || res.writableEnded) {
        cleanup();
        return;
      }

      res.status(200);
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();

      let lastCursor: CompositeEventCursor | null = cursorCheck.cursor;

      const writeFrame = async (frame: string): Promise<boolean> => {
        if (stopped || res.writableEnded) return false;
        let ok: boolean;
        try {
          ok = res.write(frame);
        } catch {
          cleanup?.();
          return false;
        }
        if (ok) return true;

        return new Promise<boolean>((resolve) => {
          let settled = false;
          const finish = (result: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(drainTimer);
            res.off("drain", onDrain);
            drainResolvers.delete(onAbort);
            resolve(result);
          };
          const onDrain = () => finish(!stopped && !res.writableEnded);
          const onAbort = () => finish(false);
          const drainTimer = setTimeout(() => {
            cleanup?.();
            finish(false);
          }, 5000);
          drainResolvers.add(onAbort);
          res.once("drain", onDrain);
        });
      };

      heartbeat = setInterval(() => {
        if (!stopped && !res.writableEnded) {
          try {
            res.write(": keepalive\n\n");
          } catch {
            cleanup?.();
          }
        }
      }, 15_000);

      const sendSnapshot = async (resyncRequired: boolean): Promise<boolean> => {
        const snapshot = await this.service.snapshot(workflowId.data);
        if (!snapshot || stopped || res.writableEnded) return false;
        const frame =
          `id: snapshot-${seq++}\n` +
          `event: workflow.snapshot\n` +
          `data: ${JSON.stringify({ ...snapshot, resyncRequired })}\n\n`;
        return writeFrame(frame);
      };

      await sendSnapshot(cursorCheck.resyncRequired);
      if (stopped || res.writableEnded) {
        cleanup();
        return;
      }

      const scheduleNextPoll = () => {
        if (stopped || res.writableEnded) return;
        const delayMs = Math.min(1500 * Math.pow(2, consecutiveErrors), 15_000);
        pollTimer = setTimeout(() => {
          void runPoll();
        }, delayMs);
      };

      const runPoll = async () => {
        if (stopped || res.writableEnded) {
          cleanup?.();
          return;
        }
        if (inFlight) {
          scheduleNextPoll();
          return;
        }
        inFlight = true;
        try {
          const authCheck = await this.service.revalidateStreamAccess(workflowId.data, auth);
          if (!authCheck.authorized) {
            if (!stopped && !res.writableEnded) {
              const frame =
                `id: unauthorized-${seq++}\n` +
                `event: workflow.unauthorized\n` +
                `data: ${JSON.stringify({
                  workflowId: workflowId.data,
                  code: authCheck.code ?? "PERMISSION_DENIED",
                })}\n\n`;
              await writeFrame(frame);
              if (!res.writableEnded) res.end();
            }
            cleanup?.();
            return;
          }

          const snapshot = await this.service.snapshot(workflowId.data);
          const events = await this.service.latestAuditSince(workflowId.data, lastCursor);
          for (const event of events) {
            if (stopped || res.writableEnded) break;
            const frame =
              `id: ${formatCompositeCursor(event.createdAt, event.id)}\n` +
              `event: workflow.state_changed\n` +
              `data: ${JSON.stringify({
                workflowId: workflowId.data,
                eventType: event.eventType,
                outcome: event.outcome,
                timestamp: event.createdAt.toISOString(),
              })}\n\n`;
            const wrote = await writeFrame(frame);
            if (!wrote) break;
            // Advance cursor only after frame is accepted/drained
            lastCursor = { createdAt: event.createdAt, id: event.id };
          }
          consecutiveErrors = 0;

          if (
            !stopped &&
            snapshot &&
            ["COMPLETED", "FAILED", "BLOCKED", "CANCELLED"].includes(snapshot.status)
          ) {
            if (!res.writableEnded) {
              const terminalFrame =
                `id: terminal-${seq++}\n` +
                `event: workflow.terminal\n` +
                `data: ${JSON.stringify({
                  workflowId: workflowId.data,
                  status: snapshot.status,
                  resultDescriptors: [],
                })}\n\n`;
              await writeFrame(terminalFrame);
              if (!res.writableEnded) res.end();
            }
            cleanup?.();
            return;
          }
        } catch {
          consecutiveErrors = Math.min(consecutiveErrors + 1, 4);
        } finally {
          inFlight = false;
        }
        scheduleNextPoll();
      };

      scheduleNextPoll();
    } catch (err) {
      cleanup?.();
      next(err);
    }
  };
}
