import crypto from "node:crypto";
import { BUSINESS_ERROR_CODES } from "@intentflow/shared";
import { AppError } from "../errors/app-error.js";
import type {
  ConfirmationOperationType,
  Prisma,
  PrismaClient,
} from "../generated/prisma/client.js";
import type { BusinessAuthorizationContext } from "./authorization-context.js";

const DEFAULT_CONFIRMATION_TTL_SECONDS = 600;

export function canonicalJsonHash(value: unknown): string {
  const canonical = JSON.stringify(value, (_key, val) => {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(val as Record<string, unknown>).sort()) {
        sorted[k] = (val as Record<string, unknown>)[k];
      }
      return sorted;
    }
    return val;
  });
  return crypto
    .createHash("sha256")
    .update(canonical ?? "", "utf8")
    .digest("hex");
}

export class OperationConfirmationService {
  private readonly prisma: PrismaClient;
  private readonly defaultTtlSeconds: number;

  constructor(prisma: PrismaClient, defaultTtlSeconds = DEFAULT_CONFIRMATION_TTL_SECONDS) {
    this.prisma = prisma;
    this.defaultTtlSeconds = defaultTtlSeconds;
  }

  async createPendingConfirmation<TPreview extends Prisma.InputJsonValue>(params: {
    ctx: BusinessAuthorizationContext;
    operationType: ConfirmationOperationType;
    payload: unknown;
    snapshot: unknown;
    preview: TPreview;
    ttlSeconds?: number;
  }): Promise<{ confirmationId: string; expiresAt: Date }> {
    const ttl = params.ttlSeconds ?? this.defaultTtlSeconds;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttl * 1000);

    const created = await this.prisma.operationConfirmation.create({
      data: {
        userId: params.ctx.actor.userId,
        sessionId: params.ctx.actor.sessionId,
        operationType: params.operationType,
        payloadHash: canonicalJsonHash(params.payload),
        snapshotHash: canonicalJsonHash(params.snapshot),
        previewJson: params.preview,
        status: "PENDING",
        workflowId: params.ctx.workflowId ?? null,
        executionId: params.ctx.executionId ?? null,
        expiresAt,
      },
      select: {
        id: true,
        expiresAt: true,
      },
    });

    return {
      confirmationId: created.id,
      expiresAt: created.expiresAt,
    };
  }

  async executeWithConfirmation<TResult extends Prisma.InputJsonValue>(params: {
    ctx: BusinessAuthorizationContext;
    operationType: ConfirmationOperationType;
    confirmationId: string;
    tx?: Prisma.TransactionClient;
    expectedWorkflowId?: string;
    verifyAndApply: (
      tx: Prisma.TransactionClient,
      record: {
        id: string;
        payloadHash: string;
        snapshotHash: string;
        previewJson: Prisma.JsonValue;
      },
    ) => Promise<TResult>;
  }): Promise<{ idempotentReplay: boolean; result: TResult }> {
    const { ctx, operationType, confirmationId, verifyAndApply, expectedWorkflowId } = params;
    const idempotencyKey = ctx.idempotencyKey;

    const runInTx = async (tx: Prisma.TransactionClient) => {
      if (idempotencyKey) {
        const existingIdemp = await tx.operationConfirmation.findUnique({
          where: {
            userId_operationType_idempotencyKey: {
              userId: ctx.actor.userId,
              operationType,
              idempotencyKey,
            },
          },
        });

        if (existingIdemp) {
          if (existingIdemp.sessionId !== ctx.actor.sessionId) {
            throw new AppError(
              403,
              BUSINESS_ERROR_CODES.CONFIRMATION_INVALID,
              "Confirmation is bound to a different login session.",
            );
          }
          if (
            existingIdemp.id === confirmationId &&
            existingIdemp.status === "CONSUMED" &&
            existingIdemp.resultJson !== null
          ) {
            return {
              idempotentReplay: true,
              result: existingIdemp.resultJson as TResult,
            };
          }
          throw new AppError(
            409,
            BUSINESS_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            "Idempotency key was already used for a different confirmation request.",
          );
        }
      }

      const now = new Date();
      const claimed = await tx.operationConfirmation.updateMany({
        where: {
          id: confirmationId,
          userId: ctx.actor.userId,
          ...(expectedWorkflowId
            ? { workflowId: expectedWorkflowId }
            : { workflowId: null, sessionId: ctx.actor.sessionId }),
          operationType,
          status: "PENDING",
          expiresAt: { gt: now },
        },
        data: {
          status: "CONSUMED",
          consumedAt: now,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
      });

      if (claimed.count === 0) {
        const existing = await tx.operationConfirmation.findUnique({
          where: { id: confirmationId },
        });

        if (!existing || existing.userId !== ctx.actor.userId) {
          throw new AppError(
            404,
            BUSINESS_ERROR_CODES.NOT_FOUND,
            "Confirmation request was not found.",
          );
        }
        if (existing.operationType !== operationType) {
          throw new AppError(
            409,
            BUSINESS_ERROR_CODES.CONFIRMATION_INVALID,
            "Confirmation does not match this operation type.",
          );
        }
        if (!expectedWorkflowId && existing.workflowId !== null) {
          throw new AppError(
            403,
            BUSINESS_ERROR_CODES.CONFIRMATION_INVALID,
            "Workflow-owned confirmation requires workflow approval and cannot be consumed manually.",
          );
        }
        if (expectedWorkflowId && existing.workflowId !== expectedWorkflowId) {
          throw new AppError(
            403,
            BUSINESS_ERROR_CODES.CONFIRMATION_INVALID,
            "Confirmation does not belong to this workflow.",
          );
        }
        if (!expectedWorkflowId && existing.sessionId !== ctx.actor.sessionId) {
          throw new AppError(
            403,
            BUSINESS_ERROR_CODES.CONFIRMATION_INVALID,
            "Confirmation is bound to a different login session.",
          );
        }
        if (existing.status === "CONSUMED") {
          throw new AppError(
            409,
            BUSINESS_ERROR_CODES.CONFIRMATION_ALREADY_CONSUMED,
            "This confirmation has already been consumed.",
          );
        }
        if (existing.status === "EXPIRED" || existing.expiresAt.getTime() <= now.getTime()) {
          if (existing.status === "PENDING") {
            await this.prisma.operationConfirmation.updateMany({
              where: { id: existing.id, status: "PENDING" },
              data: { status: "EXPIRED" },
            });
          }
          throw new AppError(
            410,
            BUSINESS_ERROR_CODES.CONFIRMATION_EXPIRED,
            "Confirmation preview has expired. Request a fresh preview.",
          );
        }
        throw new AppError(
          409,
          BUSINESS_ERROR_CODES.CONFIRMATION_INVALID,
          "Confirmation is no longer valid.",
        );
      }

      const lockedRecord = await tx.operationConfirmation.findUniqueOrThrow({
        where: { id: confirmationId },
      });

      const appliedResult = await verifyAndApply(tx, {
        id: lockedRecord.id,
        payloadHash: lockedRecord.payloadHash,
        snapshotHash: lockedRecord.snapshotHash,
        previewJson: lockedRecord.previewJson,
      });

      await tx.operationConfirmation.update({
        where: { id: confirmationId },
        data: { resultJson: appliedResult },
      });

      return {
        idempotentReplay: false,
        result: appliedResult,
      };
    };

    if (params.tx) {
      return runInTx(params.tx);
    }
    return this.prisma.$transaction(runInTx);
  }
}
