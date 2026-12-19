-- AlterTable: add allowImageAltWrite to sites
ALTER TABLE "sites" ADD COLUMN "allowImageAltWrite" BOOLEAN NOT NULL DEFAULT false;
