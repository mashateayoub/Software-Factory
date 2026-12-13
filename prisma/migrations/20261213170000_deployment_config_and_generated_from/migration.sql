-- The environment settings a deployment was checked with. A deployment from before has none: it no longer
-- matches its environment, so it needs a new request.
ALTER TABLE "Deployment" ADD COLUMN "config" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Deployment" ALTER COLUMN "config" DROP DEFAULT;

-- The files a generated change was made from.
ALTER TABLE "Task" ADD COLUMN "generatedFrom" JSONB;
