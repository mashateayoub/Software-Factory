-- Scanner findings a person decided to live with until a date. One decision per finding and project.
CREATE TABLE "AcceptedFinding" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "finding" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "until" TEXT NOT NULL,
    "acceptedBy" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AcceptedFinding_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AcceptedFinding_projectId_fingerprint_key" ON "AcceptedFinding"("projectId", "fingerprint");

ALTER TABLE "AcceptedFinding" ADD CONSTRAINT "AcceptedFinding_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
