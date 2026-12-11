-- CreateTable
CREATE TABLE "FactorySetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "version" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "FactorySetting_pkey" PRIMARY KEY ("key")
);
