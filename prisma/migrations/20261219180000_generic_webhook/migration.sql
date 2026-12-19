-- AlterTable: add webhook fields to sites
ALTER TABLE "sites" ADD COLUMN "webhookUrl" TEXT;
ALTER TABLE "sites" ADD COLUMN "webhookSecretEnc" TEXT;
