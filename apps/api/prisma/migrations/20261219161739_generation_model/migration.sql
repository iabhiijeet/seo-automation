-- CreateEnum
CREATE TYPE "public"."GenerationStatus" AS ENUM ('QUEUED', 'RUNNING', 'NEEDS_REVIEW', 'FAILED');

-- CreateTable
CREATE TABLE "generations" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "status" "public"."GenerationStatus" NOT NULL DEFAULT 'QUEUED',
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "promptVersion" INTEGER NOT NULL,
    "inputHash" TEXT NOT NULL,
    "output" JSON,
    "validatorResult" JSON,
    "tokensIn" INTEGER,
    "tokensOut" INTEGER,
    "costEstimate" DOUBLE PRECISION,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "generations_siteId_status_idx" ON "generations"("siteId", "status");

-- CreateIndex
CREATE INDEX "generations_itemId_snapshotId_promptVersion_inputHash_idx" ON "generations"("itemId", "snapshotId", "promptVersion", "inputHash");

-- AddForeignKey
ALTER TABLE "generations" ADD CONSTRAINT "generations_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generations" ADD CONSTRAINT "generations_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generations" ADD CONSTRAINT "generations_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "snapshots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
