import { PrismaClient } from "@prisma/client";
import { fetchAndSnapshot as fetchAndSnapshotHelper } from "../src/services/snapshot";

const prisma = new PrismaClient();

function parseArgs(args: string[]): { itemId?: string; siteId?: string; limit?: number } {
  const itemId = args.find((a) => a.startsWith("--item="))?.split("=")[1];
  const siteId = args.find((a) => a.startsWith("--site="))?.split("=")[1];
  const limitArg = args.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : undefined;

  if (!itemId && !siteId) {
    console.error("Usage: npm run snapshot:fetch -- --item <itemId> | --site <siteId> [--limit N]");
    process.exit(1);
  }

  return { itemId, siteId, limit };
}

async function main() {
  const args = process.argv.slice(2);
  const { itemId, siteId, limit } = parseArgs(args);

  if (siteId) {
    const items = await prisma.item.findMany({
      where: { siteId },
      select: { id: true, status: true },
      orderBy: { updatedAt: "asc" },
      take: limit,
    });

    const noSnapshot = await prisma.item.findMany({
      where: { siteId },
      select: { id: true },
      orderBy: { updatedAt: "asc" },
      take: limit,
    });

    // Filter to items without snapshots
    const itemsWithoutSnapshot: string[] = [];
    for (const item of noSnapshot) {
      const existing = await prisma.snapshot.findFirst({ where: { itemId: item.id } });
      if (!existing) itemsWithoutSnapshot.push(item.id);
      if (limit && itemsWithoutSnapshot.length >= limit) break;
    }

    console.log(`Snapshot fetch for site ${siteId}: ${itemsWithoutSnapshot.length} items without snapshots`);

    for (const id of itemsWithoutSnapshot) {
      try {
        const result = await fetchAndSnapshotHelper(id);
        console.log(`  ${id}: snapshot ${result.snapshotId} (original: ${result.isOriginal}, truncated: ${result.truncated}, size: ${result.rawSize})`);
      } catch (err) {
        console.log(`  ${id}: FAILED - ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } else if (itemId) {
    try {
      const result = await fetchAndSnapshotHelper(itemId);
      console.log(`Item ${itemId}: snapshot ${result.snapshotId} (original: ${result.isOriginal}, truncated: ${result.truncated}, size: ${result.rawSize})`);
    } catch (err) {
      console.error(`Snapshot fetch failed: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("Fatal:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
