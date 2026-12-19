import { PrismaClient } from "@prisma/client";
import { decryptJson } from "../src/lib/crypto";
import { defaultRegistry } from "../src/connectors/registry";
import type { SiteConfig, ConnectorCredentials } from "../src/connectors/types";
import { ImportService } from "../src/services/import";

const prisma = new PrismaClient();

function parseArgs(args: string[]): { siteId: string; status?: string; limit?: number; resume?: boolean } {
  let siteId: string | undefined;
  let status: string | undefined;
  let limit: number | undefined;
  let resume = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--resume") {
      resume = true;
    } else if (arg === "--status") {
      status = args[++i];
    } else if (arg.startsWith("--status=")) {
      status = arg.slice("--status=".length);
    } else if (arg === "--limit") {
      limit = Number(args[++i]);
    } else if (arg.startsWith("--limit=")) {
      limit = Number(arg.slice("--limit=".length));
    } else if (!arg.startsWith("--") && !siteId) {
      siteId = arg;
    }
  }

  if (!siteId) {
    console.error("Usage: npm run import:all -- <siteId> [--status publish] [--limit N] [--resume]");
    process.exit(1);
  }
  if (limit !== undefined && (!Number.isFinite(limit) || limit < 1)) {
    console.error("--limit must be a positive integer");
    process.exit(1);
  }

  return { siteId, status, limit, resume };
}

async function main() {
  const args = process.argv.slice(2);
  const { siteId, status, limit, resume } = parseArgs(args);

  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: {
      id: true, name: true, baseUrl: true, platform: true, seoPlugin: true,
      rateLimitPerMin: true, concurrency: true, encryptedCredentials: true,
    },
  });

  if (!site) {
    console.error(`Site not found: ${siteId}`);
    process.exit(1);
  }

  if (!defaultRegistry.isRegistered(site.platform)) {
    console.error(`Connector not implemented for platform "${site.platform}"`);
    process.exit(1);
  }

  let credentials: ConnectorCredentials = {};
  if (site.encryptedCredentials) {
    try {
      credentials = decryptJson<ConnectorCredentials>(site.encryptedCredentials);
    } catch {
      console.error("Failed to decrypt credentials");
      process.exit(1);
    }
  }

  const config: SiteConfig = {
    id: site.id,
    baseUrl: site.baseUrl,
    platform: site.platform,
    seoPlugin: site.seoPlugin,
    rateLimitPerMin: site.rateLimitPerMin,
    concurrency: site.concurrency,
  };

  const connector = defaultRegistry.build(site.platform, config, credentials);
  const service = new ImportService(siteId, site, connector, credentials);

  let cancelled = false;
  const shutdown = () => {
    cancelled = true;
    service.cancel();
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  try {
    console.log(`Importing from listing for site "${site.name}" (${site.baseUrl})`);
    if (status) console.log(`Status filter: ${status}`);
    if (limit) console.log(`Limit: ${limit}`);
    if (resume) console.log("Resume: enabled");

    const result = await service.importFromListing({ status, limit, resume });

    console.log("\n=== Import Complete ===");
    console.log(`Import run: ${result.importRunId}`);
    console.log(`Status: ${result.status}`);
    console.log(`Imported: ${result.imported}`);
    console.log(`Updated: ${result.updated}`);
    console.log(`Cursor: ${result.cursor ?? "none"}`);
  } catch (err) {
    console.error("Import failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  } finally {
    process.removeListener("SIGINT", shutdown);
    process.removeListener("SIGTERM", shutdown);
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Fatal:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
