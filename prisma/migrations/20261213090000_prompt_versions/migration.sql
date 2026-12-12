-- AlterTable
ALTER TABLE "AgentExecution" ADD COLUMN     "prompts" JSONB;

-- CreateTable
CREATE TABLE "PromptTemplate" (
    "id" TEXT NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "PromptTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromptVersion" (
    "template" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "variables" JSONB NOT NULL,
    "content" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromptVersion_pkey" PRIMARY KEY ("template","version")
);

-- CreateTable
CREATE TABLE "PromptPin" (
    "ownerId" UUID NOT NULL,
    "runNumber" INTEGER NOT NULL,
    "pins" JSONB NOT NULL,

    CONSTRAINT "PromptPin_pkey" PRIMARY KEY ("ownerId","runNumber")
);

-- CreateIndex
CREATE UNIQUE INDEX "PromptVersion_template_checksum_key" ON "PromptVersion"("template", "checksum");

-- AddForeignKey
ALTER TABLE "PromptVersion" ADD CONSTRAINT "PromptVersion_template_fkey" FOREIGN KEY ("template") REFERENCES "PromptTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Not expressible in the Prisma schema:

ALTER TABLE "PromptVersion" ADD CONSTRAINT "PromptVersion_status_check"
  CHECK ("status" IN ('candidate', 'active', 'retired'));

-- At most one active version per template.
CREATE UNIQUE INDEX "PromptVersion_one_active" ON "PromptVersion"("template") WHERE "status" = 'active';

-- Past executions refer to these versions: their text can never change or disappear.
CREATE FUNCTION prompt_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'prompt versions cannot be deleted (% v%)', OLD."template", OLD."version";
  END IF;
  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'prompt versions cannot be changed (% v%)', OLD."template", OLD."version";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER prompt_version_immutable BEFORE UPDATE OR DELETE ON "PromptVersion"
  FOR EACH ROW EXECUTE FUNCTION prompt_version_immutable();
