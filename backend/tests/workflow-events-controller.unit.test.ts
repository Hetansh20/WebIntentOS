import { EventEmitter } from "node:events";
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { WorkflowEventsController } from "../src/modules/workflows/workflow-events.controller.js";
import type { WorkflowEventsService } from "../src/modules/workflows/workflow-events.service.js";

function createMockReqRes(workflowId: string) {
  const req = new EventEmitter() as EventEmitter & Partial<Request>;
  req.params = { workflowId };
  req.headers = {};
  req.query = {};
  req.auth = {
    userId: "00000000-0000-4000-8000-000000000001",
    sessionId: "00000000-0000-4000-8000-000000000002",
    sessionVersion: 1,
    name: "Admin",
    email: "admin@intentflow.demo",
    role: "ADMIN",
    permissions: ["workflows:read_all"],
  };

  const res = new EventEmitter() as EventEmitter & Partial<Response>;
  res.writableEnded = false;
  res.status = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn().mockReturnValue(res);
  res.flushHeaders = vi.fn();
  res.write = vi.fn().mockReturnValue(true);
  res.end = vi.fn(() => {
    res.writableEnded = true;
    return res as Response;
  });

  const next = vi.fn() as unknown as NextFunction;
  return { req: req as Request, res: res as Response, next };
}

describe("IF-090 WorkflowEventsController SSE reliability", () => {
  const wfId = "00000000-0000-4000-8000-000000000010";

  it("releases stream slot when cursor validation fails after assertStreamAccess", async () => {
    const service = {
      assertStreamAccess: vi.fn().mockResolvedValue(undefined),
      validateCursorForWorkflow: vi.fn().mockRejectedValue(new Error("DB error")),
      releaseStream: vi.fn(),
    } as unknown as WorkflowEventsService;

    const controller = new WorkflowEventsController(service);
    const { req, res, next } = createMockReqRes(wfId);
    await controller.stream(req, res, next);

    expect(service.assertStreamAccess).toHaveBeenCalledTimes(1);
    expect(service.releaseStream).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("cleans up idempotently even if close/aborted/error fire multiple times", async () => {
    const service = {
      assertStreamAccess: vi.fn().mockResolvedValue(undefined),
      validateCursorForWorkflow: vi.fn().mockResolvedValue({ cursor: null, resyncRequired: false }),
      snapshot: vi.fn().mockResolvedValue({
        workflowId: wfId,
        status: "EXECUTING",
        verificationStatus: "PENDING",
        steps: [],
        executionId: null,
      }),
      releaseStream: vi.fn(),
    } as unknown as WorkflowEventsService;

    const controller = new WorkflowEventsController(service);
    const { req, res, next } = createMockReqRes(wfId);
    await controller.stream(req, res, next);

    req.emit("close");
    req.emit("aborted");
    res.emit("close");
    res.emit("error", new Error("socket reset"));

    expect(service.releaseStream).toHaveBeenCalledTimes(1);
  });

  it("handles res.write backpressure and resolves on drain", async () => {
    const service = {
      assertStreamAccess: vi.fn().mockResolvedValue(undefined),
      validateCursorForWorkflow: vi.fn().mockResolvedValue({ cursor: null, resyncRequired: false }),
      snapshot: vi.fn().mockResolvedValue({
        workflowId: wfId,
        status: "EXECUTING",
        verificationStatus: "PENDING",
        steps: [],
        executionId: null,
      }),
      releaseStream: vi.fn(),
    } as unknown as WorkflowEventsService;

    const controller = new WorkflowEventsController(service);
    const { req, res, next } = createMockReqRes(wfId);
    (res.write as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);

    let settled = false;
    const streamPromise = controller.stream(req, res, next).then(() => {
      settled = true;
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);

    res.emit("drain");
    await streamPromise;
    expect(settled).toBe(true);

    req.emit("close");
    expect(service.releaseStream).toHaveBeenCalledTimes(1);
  });
});
