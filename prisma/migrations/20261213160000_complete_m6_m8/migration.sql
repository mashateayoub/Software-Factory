-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "quality" JSONB NOT NULL DEFAULT '{"architecture":{"mode":"off","rules":[]},"tests":{"matrix":[],"weakened":"warn"},"risk":{"mode":"advise","extra":{"low":{"tests":[],"scans":[],"operationalPlan":false},"medium":{"tests":[],"scans":[],"operationalPlan":false},"high":{"tests":[],"scans":[],"operationalPlan":false},"critical":{"tests":[],"scans":[],"operationalPlan":false}}}}';

-- AlterTable
ALTER TABLE "Specification" ADD COLUMN     "designReview" TEXT NOT NULL DEFAULT 'auto';

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "acceptedTests" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "operationalPlan" JSONB,
ADD COLUMN     "planRef" TEXT,
ADD COLUMN     "weakenedTests" JSONB NOT NULL DEFAULT '[]';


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
