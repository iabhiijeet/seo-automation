-- CreateEnum
CREATE TYPE "ProcessingListStatus" AS ENUM ('IMPORTING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "ListEntryStatus" AS ENUM ('OK', 'DUPLICATE', 'UNRESOLVED');

-- CreateEnum
CREATE TYPE "ListBatchStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'DONE');

-- AlterTable
ALTER TABLE "sites" ADD COLUMN     "linkCleaningRules" JSONB;

-- CreateTable
CREATE TABLE "processing_lists" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sourceFileName" TEXT NOT NULL,
    "status" "ProcessingListStatus" NOT NULL DEFAULT 'IMPORTING',
    "totals" JSONB,
    "settings" JSONB,
    "createdBy" TEXT,
    "phase" TEXT DEFAULT 'queued',
    "cursor" TEXT,
    "startedAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "processing_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "list_entries" (
    "id" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "itemId" TEXT,
    "rowNumber" INTEGER NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "batchNumber" INTEGER,
    "status" "ListEntryStatus" NOT NULL DEFAULT 'OK',
    "reason" TEXT,
    "sourceMeta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "list_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "list_batches" (
    "id" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "status" "ListBatchStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "gate" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "list_batches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "processing_lists_workspaceId_createdAt_idx" ON "processing_lists"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "processing_lists_siteId_createdAt_idx" ON "processing_lists"("siteId", "createdAt");

-- CreateIndex
CREATE INDEX "list_entries_listId_batchNumber_idx" ON "list_entries"("listId", "batchNumber");

-- CreateIndex
CREATE INDEX "list_entries_listId_status_idx" ON "list_entries"("listId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "list_entries_listId_rowNumber_key" ON "list_entries"("listId", "rowNumber");

-- CreateIndex
CREATE UNIQUE INDEX "list_batches_listId_number_key" ON "list_batches"("listId", "number");

-- AddForeignKey
ALTER TABLE "processing_lists" ADD CONSTRAINT "processing_lists_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processing_lists" ADD CONSTRAINT "processing_lists_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "list_entries" ADD CONSTRAINT "list_entries_listId_fkey" FOREIGN KEY ("listId") REFERENCES "processing_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "list_entries" ADD CONSTRAINT "list_entries_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "list_batches" ADD CONSTRAINT "list_batches_listId_fkey" FOREIGN KEY ("listId") REFERENCES "processing_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;
