-- AlterTable
ALTER TABLE "reports" ADD COLUMN     "required_permissions" TEXT[] DEFAULT ARRAY[]::TEXT[];
