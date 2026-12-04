-- CreateEnum
CREATE TYPE "ClarificationStatus" AS ENUM ('OPEN', 'PARTIALLY_ANSWERED', 'RESOLVED', 'EXPIRED', 'CANCELLED', 'INVALIDATED');

-- AlterEnum
ALTER TYPE "ApprovalStatus" ADD VALUE 'INVALIDATED';

-- AlterTable
ALTER TABLE "operation_confirmations" ADD COLUMN     "execution_id" UUID,
ADD COLUMN     "workflow_id" UUID;

-- AlterTable
ALTER TABLE "workflow_approvals" ADD COLUMN     "consumed_by_attempt_id" UUID,
ADD COLUMN     "consumed_by_execution_id" UUID,
ADD COLUMN     "decision_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "result_json" JSONB,
ADD COLUMN     "workflow_step_id" UUID;

-- AlterTable
ALTER TABLE "workflow_executions" ADD COLUMN     "claim_token" TEXT NOT NULL DEFAULT gen_random_uuid()::text;

-- AlterTable
ALTER TABLE "workflow_step_attempts" ADD COLUMN     "claim_token" TEXT,
ADD COLUMN     "completeness" TEXT;

-- CreateTable
CREATE TABLE "workflow_clarifications" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "status" "ClarificationStatus" NOT NULL DEFAULT 'OPEN',
    "original_objective" TEXT NOT NULL,
    "reference_timestamp_iso" TEXT NOT NULL,
    "partial_intent_json" JSONB NOT NULL,
    "questions_json" JSONB NOT NULL,
    "answers_json" JSONB NOT NULL,
    "missing_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "resolved_intent_json" JSONB,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workflow_clarifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workflow_clarifications_workflow_id_status_idx" ON "workflow_clarifications"("workflow_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_clarifications_workflow_id_revision_key" ON "workflow_clarifications"("workflow_id", "revision");

-- AddForeignKey
ALTER TABLE "workflow_clarifications" ADD CONSTRAINT "workflow_clarifications_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
