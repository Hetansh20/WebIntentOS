-- CreateEnum
CREATE TYPE "ConfirmationOperationType" AS ENUM ('PRICE_UPDATE', 'PURCHASE_ORDER_DRAFT', 'INVENTORY_ADJUSTMENT');

-- CreateEnum
CREATE TYPE "ConfirmationStatus" AS ENUM ('PENDING', 'CONSUMED', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "operation_confirmations" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "operation_type" "ConfirmationOperationType" NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "snapshot_hash" TEXT NOT NULL,
    "preview_json" JSONB NOT NULL,
    "status" "ConfirmationStatus" NOT NULL DEFAULT 'PENDING',
    "idempotency_key" TEXT,
    "result_json" JSONB,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operation_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "operation_confirmations_user_id_session_id_status_idx" ON "operation_confirmations"("user_id", "session_id", "status");

-- CreateIndex
CREATE INDEX "operation_confirmations_expires_at_idx" ON "operation_confirmations"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "operation_confirmations_user_id_operation_type_idempotency__key" ON "operation_confirmations"("user_id", "operation_type", "idempotency_key");

-- AddForeignKey
ALTER TABLE "operation_confirmations" ADD CONSTRAINT "operation_confirmations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operation_confirmations" ADD CONSTRAINT "operation_confirmations_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "auth_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Domain invariant CHECK constraint
ALTER TABLE "operation_confirmations"
  ADD CONSTRAINT "operation_confirmations_expiry_check" CHECK ("expires_at" > "created_at");
