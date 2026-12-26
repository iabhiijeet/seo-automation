-- CreateEnum
CREATE TYPE "ImportSource" AS ENUM ('CSV', 'LISTING');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "import_runs" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "source" "ImportSource" NOT NULL,
    "status" "ImportStatus" NOT NULL DEFAULT 'RUNNING',
    "cursor" TEXT,
    "totals" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "lastError" TEXT,

    CONSTRAINT "import_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "import_runs_siteId_startedAt_idx" ON "import_runs"("siteId", "startedAt");

-- CreateIndex
CREATE INDEX "snapshots_itemId_capturedAt_idx" ON "snapshots"("itemId", "capturedAt");

-- AddForeignKey
ALTER TABLE "import_runs" ADD CONSTRAINT "import_runs_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
