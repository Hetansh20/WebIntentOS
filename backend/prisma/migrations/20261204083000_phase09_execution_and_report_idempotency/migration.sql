-- CreateEnum
CREATE TYPE "ExecutionStatus" AS ENUM ('CLAIMED', 'RUNNING', 'PAUSED_FOR_APPROVAL', 'AWAITING_VERIFICATION', 'CANCELLED', 'FAILED', 'OUTCOME_UNKNOWN');

-- CreateEnum
CREATE TYPE "ExecutionOutcome" AS ENUM ('NOT_EXECUTED', 'SUCCEEDED', 'FAILED_CONFIRMED_NO_EFFECT', 'COMMITTED_OUTPUT_INVALID', 'OUTCOME_UNKNOWN');

-- AlterTable
ALTER TABLE "reports" ADD COLUMN     "idempotency_key" TEXT,
ADD COLUMN     "request_hash" TEXT;

-- CreateTable
CREATE TABLE "workflow_executions" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "triggered_by_user_id" UUID NOT NULL,
    "idempotency_key" TEXT,
    "plan_hash" TEXT NOT NULL,
    "plan_version" INTEGER NOT NULL,
    "status" "ExecutionStatus" NOT NULL DEFAULT 'CLAIMED',
    "current_step_index" INTEGER,
    "paused_at_step_id" TEXT,
    "cancel_requested_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "lease_owner" TEXT NOT NULL,
    "lease_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "deadline_at" TIMESTAMPTZ(6) NOT NULL,
    "failure_category" TEXT,
    "failure_code" TEXT,
    "failure_message" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workflow_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_step_attempts" (
    "id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "workflow_step_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "action_id" TEXT NOT NULL,
    "status" "StepStatus" NOT NULL DEFAULT 'RUNNING',
    "outcome" "ExecutionOutcome" NOT NULL DEFAULT 'NOT_EXECUTED',
    "resolved_input_json" JSONB NOT NULL,
    "output_json" JSONB,
    "error_code" TEXT,
    "error_category" TEXT,
    "error_message" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "duration_ms" INTEGER,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "workflow_step_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workflow_executions_workflow_id_created_at_idx" ON "workflow_executions"("workflow_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "workflow_executions_status_lease_expires_at_idx" ON "workflow_executions"("status", "lease_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_executions_workflow_id_idempotency_key_key" ON "workflow_executions"("workflow_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "workflow_step_attempts_workflow_step_id_attempt_number_idx" ON "workflow_step_attempts"("workflow_step_id", "attempt_number");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_step_attempts_execution_id_workflow_step_id_attemp_key" ON "workflow_step_attempts"("execution_id", "workflow_step_id", "attempt_number");

-- CreateIndex
CREATE UNIQUE INDEX "reports_owner_user_id_idempotency_key_key" ON "reports"("owner_user_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_step_attempts" ADD CONSTRAINT "workflow_step_attempts_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "workflow_executions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_step_attempts" ADD CONSTRAINT "workflow_step_attempts_workflow_step_id_fkey" FOREIGN KEY ("workflow_step_id") REFERENCES "workflow_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
