import { PrismaClient } from "@prisma/client";
import { countByStatus as countByStatusHelper } from "../src/services/import";

const prisma = new PrismaClient();

function parseArgs(args: string[]): string {
  const siteId = args.find((a) => !a.startsWith("--"));
  if (!siteId) {
    console.error("Usage: npm run site:counts -- <siteId>");
    process.exit(1);
  }
  return siteId;
}

async function main() {
  const args = process.argv.slice(2);
  const siteId = parseArgs(args);

  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, name: true, baseUrl: true, platform: true },
  });

  if (!site) {
    console.error(`Site not found: ${siteId}`);
    process.exit(1);
  }

  try {
    const counts = await countByStatusHelper(siteId);

    console.log(`Counts for site "${site.name}" (${site.baseUrl}, platform: ${site.platform}):`);
    if (Object.keys(counts).length === 0) {
      console.log("  No count data available for this platform.");
    } else {
      for (const [status, count] of Object.entries(counts)) {
        console.log(`  ${status}: ${count}`);
      }
    }
  } catch (err) {
    console.error("Failed to get counts:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Fatal:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
