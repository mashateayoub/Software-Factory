-- CreateTable
CREATE TABLE "Pattern" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "detector" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "taskIds" TEXT[],
    "size" JSONB NOT NULL,
    "confidence" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "dismissedBy" TEXT,
    "dismissReason" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pattern_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Pattern_projectId_signature_key" ON "Pattern"("projectId", "signature");
