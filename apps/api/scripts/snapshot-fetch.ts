import { PrismaClient } from "@prisma/client";
import { fetchAndSnapshot as fetchAndSnapshotHelper } from "../src/services/snapshot";
import {
  countItemsWithoutOriginalSnapshot,
  selectItemsWithoutOriginalSnapshot,
} from "../src/services/itemSelection";

const prisma = new PrismaClient();

function parseArgs(args: string[]): { itemId?: string; siteId?: string; limit?: number } {
  let itemId: string | undefined;
  let siteId: string | undefined;
  let limit: number | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--item") {
      itemId = args[++i];
    } else if (arg.startsWith("--item=")) {
      itemId = arg.slice("--item=".length);
    } else if (arg === "--site") {
      siteId = args[++i];
    } else if (arg.startsWith("--site=")) {
      siteId = arg.slice("--site=".length);
    } else if (arg === "--limit") {
      limit = Number(args[++i]);
    } else if (arg.startsWith("--limit=")) {
      limit = Number(arg.slice("--limit=".length));
    }
  }

  if (!itemId && !siteId) {
    console.error("Usage: npm run snapshot:fetch -- --item <itemId> | --site <siteId> [--limit N]");
    process.exit(1);
  }
  if (limit !== undefined && (!Number.isFinite(limit) || limit < 1)) {
    console.error("--limit must be a positive integer");
    process.exit(1);
  }

  return { itemId, siteId, limit };
}

async function main() {
  const args = process.argv.slice(2);
  const { itemId, siteId, limit } = parseArgs(args);

  if (siteId) {
    // NOT EXISTS before ORDER BY / LIMIT so --limit applies only to items without an original snapshot.
    const itemsWithoutSnapshot = await selectItemsWithoutOriginalSnapshot(siteId, limit);

    console.log(`Snapshot fetch for site ${siteId}: ${itemsWithoutSnapshot.length} items without snapshots`);

    for (const id of itemsWithoutSnapshot) {
      try {
        const result = await fetchAndSnapshotHelper(id);
        console.log(`  ${id}: snapshot ${result.snapshotId} (original: ${result.isOriginal}, truncated: ${result.truncated}, size: ${result.rawSize})`);
      } catch (err) {
        console.log(`  ${id}: FAILED - ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const stillRemaining = await countItemsWithoutOriginalSnapshot(siteId);
    if (stillRemaining === 0) {
      console.log("Nothing else remains: all items have an original snapshot.");
    } else {
      console.log(`${stillRemaining} item(s) without snapshots remain.`);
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
