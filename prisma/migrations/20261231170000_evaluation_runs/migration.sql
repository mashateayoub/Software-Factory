-- Benchmark runs (ADR 0031). Evaluation jobs sit below real work in the queue.
ALTER TABLE "Job" ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "EvaluationRun" (
    "id" UUID NOT NULL,
    "dataset" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "checksum" TEXT,
    "request" JSONB NOT NULL,
    "cases" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "stopReason" TEXT,
    "pausedUntil" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "EvaluationRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EvaluationResult" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "caseId" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "repetition" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "tries" JSONB NOT NULL,
    "spent" JSONB NOT NULL,
    "evidence" JSONB,

    CONSTRAINT "EvaluationResult_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EvaluationResult_runId_position_key" ON "EvaluationResult"("runId", "position");

ALTER TABLE "EvaluationResult" ADD CONSTRAINT "EvaluationResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "EvaluationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
