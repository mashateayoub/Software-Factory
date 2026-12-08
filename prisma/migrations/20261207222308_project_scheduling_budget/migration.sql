-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "budget" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "scheduling" JSONB NOT NULL DEFAULT '{"autoRun":false}';
