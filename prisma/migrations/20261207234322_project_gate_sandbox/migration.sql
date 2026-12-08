-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "sandbox" JSONB NOT NULL DEFAULT '{"mode":"host","image":"node:20-bookworm","memoryMb":2048,"cpus":2,"pidsLimit":512}';
