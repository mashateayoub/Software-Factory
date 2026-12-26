-- What a task or a specification waits for while a provider's usage limit lasts.
ALTER TABLE "Task" ADD COLUMN "waiting" JSONB;
ALTER TABLE "Specification" ADD COLUMN "waiting" JSONB;
