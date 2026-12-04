-- AlterTable
ALTER TABLE "workflow_approvals" ADD COLUMN     "action_version" INTEGER,
ADD COLUMN     "confirmation_id" UUID,
ADD COLUMN     "execution_id" UUID,
ADD COLUMN     "logical_step_id" TEXT,
ADD COLUMN     "plan_hash" TEXT,
ADD COLUMN     "plan_version" INTEGER;

-- AlterTable
ALTER TABLE "workflow_executions" ADD COLUMN     "request_hash" TEXT;

-- AlterTable
ALTER TABLE "workflow_step_attempts" ADD COLUMN     "action_version" INTEGER,
ADD COLUMN     "attempt_state" TEXT NOT NULL DEFAULT 'RESERVED',
ADD COLUMN     "operation_ref_json" JSONB,
ADD COLUMN     "plan_hash" TEXT,
ADD COLUMN     "plan_version" INTEGER,
ADD COLUMN     "reconciliation_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "scope_id" TEXT;

-- AlterTable
ALTER TABLE "workflow_steps" ADD COLUMN     "last_execution_id" UUID,
ADD COLUMN     "last_outcome" "ExecutionOutcome" NOT NULL DEFAULT 'NOT_EXECUTED';
