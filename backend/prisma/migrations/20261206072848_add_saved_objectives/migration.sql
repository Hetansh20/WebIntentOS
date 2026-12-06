-- AlterTable
ALTER TABLE "workflow_executions" ALTER COLUMN "claim_token" DROP DEFAULT;

-- CreateTable
CREATE TABLE "saved_objectives" (
    "id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "objective_text" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "saved_objectives_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_objectives_owner_user_id_created_at_idx" ON "saved_objectives"("owner_user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "saved_objectives" ADD CONSTRAINT "saved_objectives_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
