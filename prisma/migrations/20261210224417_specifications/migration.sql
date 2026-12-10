-- AlterTable
ALTER TABLE "AgentExecution" ADD COLUMN     "specificationId" UUID,
ALTER COLUMN "taskId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "specificationId" UUID,
ALTER COLUMN "taskId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "requirementIds" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "specificationId" UUID;

-- CreateTable
CREATE TABLE "Specification" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "idea" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'DRAFTING',
    "runNumber" INTEGER NOT NULL DEFAULT 1,
    "authorProvider" TEXT,
    "criticProvider" TEXT,
    "stages" JSONB NOT NULL DEFAULT '{}',
    "outcome" JSONB NOT NULL DEFAULT '{}',
    "createdTaskIds" JSONB NOT NULL DEFAULT '[]',
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Specification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Specification_projectId_state_idx" ON "Specification"("projectId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "Specification_projectId_key_key" ON "Specification"("projectId", "key");

-- CreateIndex
CREATE INDEX "AgentExecution_specificationId_startedAt_idx" ON "AgentExecution"("specificationId", "startedAt");

-- AddForeignKey
ALTER TABLE "Specification" ADD CONSTRAINT "Specification_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_specificationId_fkey" FOREIGN KEY ("specificationId") REFERENCES "Specification"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentExecution" ADD CONSTRAINT "AgentExecution_specificationId_fkey" FOREIGN KEY ("specificationId") REFERENCES "Specification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_specificationId_fkey" FOREIGN KEY ("specificationId") REFERENCES "Specification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An execution or job belongs to exactly one task or one specification.
ALTER TABLE "AgentExecution" ADD CONSTRAINT "AgentExecution_owner_check"
  CHECK (num_nonnulls("taskId", "specificationId") = 1);
ALTER TABLE "Job" ADD CONSTRAINT "Job_owner_check"
  CHECK (num_nonnulls("taskId", "specificationId") = 1);
