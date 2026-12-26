-- AlterTable
ALTER TABLE "batches" ADD COLUMN     "listId" TEXT,
ADD COLUMN     "listBatchNumber" INTEGER;

-- CreateIndex
CREATE INDEX "batches_listId_listBatchNumber_idx" ON "batches"("listId", "listBatchNumber");
