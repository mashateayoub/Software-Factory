-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "integration" JSONB NOT NULL DEFAULT '{"mode":"local-merge","remote":"origin","draft":true}';

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "pullRequestNumber" INTEGER,
ADD COLUMN     "pullRequestUrl" TEXT;
