-- AlterTable
ALTER TABLE "Specification" ADD COLUMN     "edit" JSONB,
ADD COLUMN     "editCheck" JSONB,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0;

