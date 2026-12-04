-- Phase 11: Failure Recovery and Independent State Verification (Additive Migration)

ALTER TYPE "VerificationStatus" ADD VALUE IF NOT EXISTS 'INCONCLUSIVE';
ALTER TYPE "VerificationStatus" ADD VALUE IF NOT EXISTS 'UNAVAILABLE';
ALTER TYPE "VerificationStatus" ADD VALUE IF NOT EXISTS 'BLOCKED';

CREATE TYPE "RecoveryDecision" AS ENUM (
  'RETRY_SAFE',
  'RECONCILE_FIRST',
  'RESUME_FROM_CHECKPOINT',
  'REQUIRE_NEW_APPROVAL',
  'REQUIRE_CLARIFICATION',
  'REPLAN_REQUIRED',
  'STOP_UNAUTHORIZED',
  'STOP_PERMANENT_FAILURE',
  'STOP_RETRY_EXHAUSTED',
  'STOP_OUTCOME_UNKNOWN',
  'CANCELLED',
  'NO_RECOVERY_NEEDED'
);

CREATE TYPE "RecoveryStatus" AS ENUM (
  'PENDING',
  'SCHEDULED',
  'IN_PROGRESS',
  'SUCCEEDED',
  'EXHAUSTED',
  'BLOCKED',
  'CANCELLED',
  'FAILED'
);

CREATE TABLE "workflow_recovery_attempts" (
  "id" UUID NOT NULL,
  "workflow_id" UUID NOT NULL,
  "execution_id" UUID NOT NULL,
  "plan_hash" TEXT NOT NULL,
  "plan_version" INTEGER NOT NULL,
  "logical_step_id" TEXT NOT NULL,
  "workflow_step_id" UUID,
  "failed_attempt_id" UUID,
  "action_id" TEXT NOT NULL,
  "attempt_number" INTEGER NOT NULL,
  "max_attempts" INTEGER NOT NULL,
  "failure_category" TEXT NOT NULL,
  "outcome_classification" TEXT NOT NULL,
  "decision" "RecoveryDecision" NOT NULL,
  "status" "RecoveryStatus" NOT NULL DEFAULT 'PENDING',
  "reason" TEXT NOT NULL,
  "reconciliation_status" TEXT,
  "reconciliation_evidence_json" JSONB,
  "claim_token" TEXT,
  "next_retry_at" TIMESTAMPTZ(6),
  "backoff_ms" INTEGER,
  "resolved_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "workflow_recovery_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workflow_recovery_attempts_workflow_id_fkey"
    FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "workflow_recovery_attempts_attempt_check"
    CHECK ("attempt_number" >= 1 AND "max_attempts" >= 1 AND "attempt_number" <= "max_attempts")
);

CREATE INDEX "workflow_recovery_attempts_workflow_id_created_at_idx"
  ON "workflow_recovery_attempts"("workflow_id", "created_at" DESC);
CREATE INDEX "workflow_recovery_attempts_execution_id_logical_step_id_idx"
  ON "workflow_recovery_attempts"("execution_id", "logical_step_id");
CREATE INDEX "workflow_recovery_attempts_status_next_retry_at_idx"
  ON "workflow_recovery_attempts"("status", "next_retry_at");

CREATE TABLE "workflow_verifications" (
  "id" UUID NOT NULL,
  "workflow_id" UUID NOT NULL,
  "execution_id" UUID NOT NULL,
  "plan_hash" TEXT NOT NULL,
  "plan_version" INTEGER NOT NULL,
  "status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
  "all_mandatory_goals_satisfied" BOOLEAN NOT NULL DEFAULT false,
  "summary" TEXT NOT NULL,
  "required_goals_json" JSONB NOT NULL,
  "verified_goals_json" JSONB NOT NULL,
  "mismatched_goals_json" JSONB NOT NULL,
  "inconclusive_checks_json" JSONB NOT NULL,
  "claim_token" TEXT,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "workflow_verifications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workflow_verifications_workflow_id_fkey"
    FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "workflow_verifications_workflow_id_created_at_idx"
  ON "workflow_verifications"("workflow_id", "created_at" DESC);
CREATE INDEX "workflow_verifications_execution_id_plan_hash_plan_version_idx"
  ON "workflow_verifications"("execution_id", "plan_hash", "plan_version");

CREATE TABLE "workflow_step_verifications" (
  "id" UUID NOT NULL,
  "verification_run_id" UUID NOT NULL,
  "workflow_id" UUID NOT NULL,
  "execution_id" UUID NOT NULL,
  "plan_hash" TEXT NOT NULL,
  "plan_version" INTEGER NOT NULL,
  "logical_step_id" TEXT NOT NULL,
  "action_id" TEXT NOT NULL,
  "strategy" TEXT NOT NULL,
  "required_goal" TEXT NOT NULL,
  "status" "VerificationStatus" NOT NULL,
  "expected_state_json" JSONB NOT NULL,
  "observed_state_json" JSONB NOT NULL,
  "operation_ref_json" JSONB,
  "explanation" TEXT NOT NULL,
  "observed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "workflow_step_verifications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workflow_step_verifications_verification_run_id_fkey"
    FOREIGN KEY ("verification_run_id") REFERENCES "workflow_verifications"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "workflow_step_verifications_verification_run_id_idx"
  ON "workflow_step_verifications"("verification_run_id");
CREATE INDEX "workflow_step_verifications_workflow_id_execution_id_idx"
  ON "workflow_step_verifications"("workflow_id", "execution_id");
