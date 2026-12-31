-- Corrections and suggestions about why work failed (ADR 0030). Rows are only ever added.
CREATE TABLE "CauseLabel" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "itemId" TEXT NOT NULL,
    "cause" TEXT NOT NULL,
    "previous" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CauseLabel_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CauseLabel_source_check" CHECK ("source" IN ('human', 'agent'))
);
CREATE INDEX "CauseLabel_taskId_idx" ON "CauseLabel"("taskId");
ALTER TABLE "CauseLabel" ADD CONSTRAINT "CauseLabel_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An analysis of recorded work belongs to a project only: it is no work on a task or a specification.
ALTER TABLE "AgentExecution" DROP CONSTRAINT "AgentExecution_owner_check";
ALTER TABLE "AgentExecution" ADD CONSTRAINT "AgentExecution_owner_check"
  CHECK (num_nonnulls("taskId", "specificationId") = CASE WHEN "mode" = 'analyze' THEN 0 ELSE 1 END);

-- Metrics join executions with the event that started them.
CREATE INDEX "AuditEvent_executionId_idx" ON "AuditEvent"("executionId");
