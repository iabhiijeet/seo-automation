-- CreateEnum
CREATE TYPE "BatchStep" AS ENUM ('FETCH', 'GENERATE', 'PUBLISH');

-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('QUEUED', 'RUNNING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED', 'STOPPED_BY_GUARD');

-- CreateEnum
CREATE TYPE "BatchItemStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "batches" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "step" "BatchStep" NOT NULL,
    "status" "BatchStatus" NOT NULL DEFAULT 'QUEUED',
    "requestedBy" TEXT,
    "totals" JSONB NOT NULL,
    "filter" JSONB,
    "maxItems" INTEGER NOT NULL,
    "costEstimate" DECIMAL(65,30),
    "costCap" DECIMAL(65,30),
    "stopReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batch_items" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "status" "BatchItemStatus" NOT NULL DEFAULT 'QUEUED',
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "batch_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "fetchMaxItemsPerBatch" INTEGER NOT NULL DEFAULT 500,
    "generateMaxItemsPerBatch" INTEGER NOT NULL DEFAULT 200,
    "publishMaxItemsPerBatch" INTEGER NOT NULL DEFAULT 50,
    "generateCostCapUsd" DECIMAL(65,30) NOT NULL DEFAULT 5.00,
    "circuitBreakerConsecutive" INTEGER NOT NULL DEFAULT 5,
    "circuitBreakerRatePct" INTEGER NOT NULL DEFAULT 30,
    "circuitBreakerMinSamples" INTEGER NOT NULL DEFAULT 10,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "batches_siteId_createdAt_idx" ON "batches"("siteId", "createdAt");

-- CreateIndex
CREATE INDEX "batches_status_createdAt_idx" ON "batches"("status", "createdAt");

-- CreateIndex
CREATE INDEX "batch_items_batchId_status_idx" ON "batch_items"("batchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "batch_items_batchId_itemId_key" ON "batch_items"("batchId", "itemId");

-- AddForeignKey
ALTER TABLE "batches" ADD CONSTRAINT "batches_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_items" ADD CONSTRAINT "batch_items_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_items" ADD CONSTRAINT "batch_items_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
