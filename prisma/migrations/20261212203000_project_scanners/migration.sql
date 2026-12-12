-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "scanners" JSONB NOT NULL DEFAULT '{"dependencies":{"mode":"off","minSeverity":"high"},"staticAnalysis":{"mode":"off","minSeverity":"high"}}';
