-- Migration: Add unique constraint on Site(workspaceId, baseUrl)

-- CreateIndex
CREATE UNIQUE INDEX "sites_workspaceId_baseUrl_key" ON "sites"("workspaceId", "baseUrl");
