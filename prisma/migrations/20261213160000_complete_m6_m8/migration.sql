-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "delivery" JSONB NOT NULL DEFAULT '{"build":[],"artifacts":[],"environments":[]}',
ADD COLUMN     "quality" JSONB NOT NULL DEFAULT '{"architecture":{"mode":"off","rules":[]},"tests":{"matrix":[],"weakened":"warn"},"risk":{"mode":"advise","extra":{"low":{"tests":[],"scans":[],"operationalPlan":false},"medium":{"tests":[],"scans":[],"operationalPlan":false},"high":{"tests":[],"scans":[],"operationalPlan":false},"critical":{"tests":[],"scans":[],"operationalPlan":false}}}}';

-- AlterTable
ALTER TABLE "Specification" ADD COLUMN     "designReview" TEXT NOT NULL DEFAULT 'auto',
ADD COLUMN     "intake" JSONB,
ADD COLUMN     "sources" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "acceptedTests" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "checks" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "generated" JSONB,
ADD COLUMN     "generatedFrom" JSONB,
ADD COLUMN     "materials" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "operationalPlan" JSONB,
ADD COLUMN     "planRef" TEXT,
ADD COLUMN     "weakenedTests" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "workflow" JSONB;

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "subjectId" UUID;

-- AlterTable
ALTER TABLE "KnowledgeEntry" ADD COLUMN     "confirmedAt" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "reviewAt" TIMESTAMP(3),
ADD COLUMN     "skill" JSONB,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "KnowledgeVersion" (
    "entryId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "content" JSONB,
    "checksum" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeVersion_pkey" PRIMARY KEY ("entryId","version")
);

-- CreateTable
CREATE TABLE "Release" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "version" TEXT NOT NULL,
    "previousVersion" TEXT,
    "state" TEXT NOT NULL,
    "fromSha" TEXT,
    "sha" TEXT NOT NULL,
    "changelog" TEXT NOT NULL,
    "rollback" TEXT NOT NULL,
    "artifacts" JSONB NOT NULL,
    "evidence" JSONB,
    "readiness" JSONB NOT NULL,
    "reason" TEXT,
    "createdBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Release_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Deployment" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "releaseId" UUID NOT NULL,
    "environment" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "state" TEXT NOT NULL,
    "readiness" JSONB NOT NULL,
    "previousReleaseId" UUID,
    "log" TEXT NOT NULL,
    "reason" TEXT,
    "requestedBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Deployment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Release_projectId_createdAt_idx" ON "Release"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "Deployment_projectId_environment_createdAt_idx" ON "Deployment"("projectId", "environment", "createdAt");

-- AddForeignKey
ALTER TABLE "KnowledgeVersion" ADD CONSTRAINT "KnowledgeVersion_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "KnowledgeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Release" ADD CONSTRAINT "Release_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_previousReleaseId_fkey" FOREIGN KEY ("previousReleaseId") REFERENCES "Release"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Not expressible in the Prisma schema:

-- The audit trail is append-only, enforced here and not only by the code.
CREATE FUNCTION audit_event_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit events cannot be changed or deleted';
END $$;
CREATE TRIGGER audit_event_append_only BEFORE UPDATE OR DELETE ON "AuditEvent"
  FOR EACH ROW EXECUTE FUNCTION audit_event_append_only();
CREATE TRIGGER audit_event_no_truncate BEFORE TRUNCATE ON "AuditEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_event_append_only();

-- A job belongs to exactly one task, specification, or release/deployment.
ALTER TABLE "Job" DROP CONSTRAINT "Job_owner_check";
ALTER TABLE "Job" ADD CONSTRAINT "Job_owner_check"
  CHECK (num_nonnulls("taskId", "specificationId", "subjectId") = 1);

-- One running deployment per environment.
CREATE UNIQUE INDEX "Deployment_one_running" ON "Deployment"("projectId", "environment") WHERE "state" = 'DEPLOYING';


-- Entries from before versions existed: what they say now is version 1.
INSERT INTO "KnowledgeVersion" ("entryId", "version", "content", "checksum", "author", "reason", "createdAt")
SELECT "id", 1,
  jsonb_build_object('kind', "kind", 'title', "title", 'body', "body", 'appliesTo', "appliesTo", 'roles', "roles",
    'taskKinds', "taskKinds", 'tags', "tags", 'skill', NULL),
  encode(sha256(convert_to("body", 'UTF8')), 'hex'), "createdBy", 'text when versions were introduced', "updatedAt"
FROM "KnowledgeEntry";
