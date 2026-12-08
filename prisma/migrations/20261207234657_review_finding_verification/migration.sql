-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "verification" JSONB;

-- AlterTable
ALTER TABLE "ReviewFinding" ADD COLUMN     "verification" TEXT;
