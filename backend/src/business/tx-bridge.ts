import type { Prisma } from "../generated/prisma/client.js";

const INTERNAL_TX_MAP = new WeakMap<object, Prisma.TransactionClient>();

export function createInternalTxToken(tx: Prisma.TransactionClient): object {
  const token = Object.freeze({});
  INTERNAL_TX_MAP.set(token, tx);
  return token;
}

export function resolveInternalTx(token: unknown): Prisma.TransactionClient | undefined {
  if (typeof token !== "object" || token === null) {
    return undefined;
  }
  return INTERNAL_TX_MAP.get(token);
}

export function revokeInternalTxToken(token: unknown): void {
  if (typeof token === "object" && token !== null) {
    INTERNAL_TX_MAP.delete(token);
  }
}
