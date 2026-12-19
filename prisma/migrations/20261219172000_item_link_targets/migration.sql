-- CreateEnum
CREATE TYPE "public"."LinkTargetStatus" AS ENUM ('PENDING', 'RESOLVED', 'UNRESOLVED', 'EXCLUDED');

-- AlterTable: add sourceMeta to items
ALTER TABLE "items" ADD COLUMN "sourceMeta" JSON;

-- CreateTable: item_link_targets
CREATE TABLE "item_link_targets" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "targetUrl" TEXT NOT NULL,
    "targetExternalId" TEXT,
    "targetTitle" TEXT,
    "position" INTEGER NOT NULL,
    "status" "public"."LinkTargetStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "source" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "item_link_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "item_link_targets_itemId_targetUrl_key" ON "item_link_targets"("itemId", "targetUrl");

-- CreateIndex
CREATE INDEX "item_link_targets_itemId_status_idx" ON "item_link_targets"("itemId", "status");

-- AddForeignKey
ALTER TABLE "item_link_targets" ADD CONSTRAINT "item_link_targets_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
