/**
 * Shared "items still needing X" selection queries.
 *
 * Filtering happens in SQL (EXISTS / NOT EXISTS) before ORDER BY and LIMIT,
 * so a --limit can never be consumed by items that are already done.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/db";

/** Items with no original snapshot yet (earliest snapshot per item), oldest first. */
export async function selectItemsWithoutOriginalSnapshot(
  siteId: string,
  limit?: number
): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT i."id"
    FROM "items" i
    WHERE i."siteId" = ${siteId}
      AND NOT EXISTS (
        SELECT 1 FROM "snapshots" s WHERE s."itemId" = i."id"
      )
    ORDER BY i."createdAt" ASC, i."id" ASC
    ${limit !== undefined ? Prisma.sql`LIMIT ${limit}` : Prisma.empty}
  `);
  return rows.map((r) => r.id);
}

export async function countItemsWithoutOriginalSnapshot(siteId: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT COUNT(*)::bigint AS count
    FROM "items" i
    WHERE i."siteId" = ${siteId}
      AND NOT EXISTS (
        SELECT 1 FROM "snapshots" s WHERE s."itemId" = i."id"
      )
  `);
  return Number(rows[0]?.count ?? 0);
}

/**
 * Product items that have an original snapshot but no generated content yet.
 * Used by ai:batch so --limit applies to items actually needing generation.
 */
export async function selectItemsNeedingGeneration(
  siteId: string,
  opts: { status?: string; limit?: number } = {}
): Promise<string[]> {
  const statusClause = opts.status
    ? Prisma.sql`AND i."status" = ${opts.status}::"ItemStatus"`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT i."id"
    FROM "items" i
    WHERE i."siteId" = ${siteId}
      AND i."contentType" = 'product'
      ${statusClause}
      AND EXISTS (
        SELECT 1 FROM "snapshots" s WHERE s."itemId" = i."id"
      )
      AND NOT EXISTS (
        SELECT 1 FROM "generated_content" g WHERE g."itemId" = i."id"
      )
    ORDER BY i."updatedAt" ASC, i."id" ASC
    ${opts.limit !== undefined ? Prisma.sql`LIMIT ${opts.limit}` : Prisma.empty}
  `);
  return rows.map((r) => r.id);
}
