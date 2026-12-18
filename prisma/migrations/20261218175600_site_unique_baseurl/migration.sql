// Migration: Add unique constraint on Site(workspaceId, baseUrl)

-- CreateIndex
CREATE UNIQUE INDEX "Site_workspaceId_baseUrl_key" ON "Site"("workspaceId", "baseUrl");
