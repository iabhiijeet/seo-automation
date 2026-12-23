import { PrismaClient } from "@prisma/client";
import { GenerationService } from "../src/ai/service";
import { selectItemsNeedingGeneration } from "../src/services/itemSelection";

const prisma = new PrismaClient();

function parseArgs(args: string[]): {
  siteId: string;
  limit?: number;
  status?: string;
} {
  let siteId: string | undefined;
  let limit: number | undefined;
  let status: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--limit") limit = Number(args[++i]);
    else if (arg.startsWith("--limit=")) limit = Number(arg.slice("--limit=".length));
    else if (arg === "--status") status = args[++i];
    else if (arg.startsWith("--status=")) status = arg.slice("--status=".length);
    else if (!siteId) siteId = arg;
  }

  if (!siteId) {
    console.error("Usage: npm run ai:batch -- <siteId> [--limit N] [--status publish]");
    process.exit(1);
  }
  if (limit !== undefined && (!Number.isFinite(limit) || limit < 1)) {
    console.error("--limit must be a positive integer");
    process.exit(1);
  }

  return { siteId, status, limit };
}

async function main() {
  const args = process.argv.slice(2);
  const { siteId, status, limit } = parseArgs(args);

  const site = await prisma.site.findUnique({ where: { id: siteId } });
  if (!site) {
    console.error(`Site not found: ${siteId}`);
    process.exit(1);
  }

  // EXISTS (original snapshot) and NOT EXISTS (generated content) before LIMIT,
  // so --limit applies only to items actually needing generation.
  const itemIds = await selectItemsNeedingGeneration(siteId, { status, limit });
  const items = await prisma.item.findMany({
    where: { id: { in: itemIds } },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
  });

  console.log(`AI batch for site "${site.name}" (${site.baseUrl}): ${items.length} product(s)`);
  if (status) console.log(`Status filter: ${status}`);
  if (limit) console.log(`Limit: ${limit}`);

  let done = 0;
  let failed = 0;
  let skipped = 0;

  for (const item of items) {
    const snapshot = await prisma.snapshot.findFirst({
      where: { itemId: item.id },
      orderBy: { capturedAt: "asc" },
    });
    if (!snapshot) {
      console.log(`  ${item.externalId}: SKIPPED (no snapshot)`);
      skipped++;
      continue;
    }
    try {
      const result = await new GenerationService().run({
        siteId,
        productId: item.externalId,
      });
      console.log(
        `  ${item.externalId}: ${result.validatorResult.passed ? "NEEDS_REVIEW" : "FAILED"} (${result.provider}/${result.model})`
      );
      done++;
    } catch (err) {
      console.log(`  ${item.externalId}: FAILED - ${err instanceof Error ? err.message : String(err)}`);
      failed++;
    }
  }

  console.log(`\n=== Batch Complete ===`);
  console.log(`Processed: ${done} | Failed: ${failed} | Skipped (no snapshot): ${skipped}`);

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("Fatal:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
