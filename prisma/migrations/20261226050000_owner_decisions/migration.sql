-- Decisions of the owner (constraints, answers, notes of a rerun), numbered and kept across runs.
ALTER TABLE "Specification" ADD COLUMN "decisions" JSONB NOT NULL DEFAULT '[]';
