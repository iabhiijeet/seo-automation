import { PrismaClient } from "@prisma/client";
import { decryptJson } from "../src/lib/crypto";
import { defaultRegistry } from "../src/connectors/registry";
import type { SiteConfig, ConnectorCredentials } from "../src/connectors/types";
import { ImportService } from "../src/services/import";
import { parseCsv, planCsvRows, mapPlannedCsvRows } from "../src/services/csv";
import * as fs from "fs";
import * as path from "path";

const prisma = new PrismaClient();

interface Options {
  siteId: string;
  file: string;
  urlCol?: string;
  linksCols: string[];
  header: boolean;
  headerExplicit: boolean;
}

function parseArgs(args: string[]): Options {
  const positionals: string[] = [];
  const opts: Options = { siteId: "", file: "", linksCols: [], header: true, headerExplicit: false };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--header") opts.header = true;
    else if (arg === "--no-header") { opts.header = false; opts.headerExplicit = true; }
    else if (arg === "--url-col") opts.urlCol = args[++i];
    else if (arg.startsWith("--url-col=")) opts.urlCol = arg.slice("--url-col=".length);
    else if (arg === "--links-col") opts.linksCols.push(args[++i]);
    else if (arg.startsWith("--links-col=")) opts.linksCols.push(arg.slice("--links-col=".length));
    else if (!arg.startsWith("--")) positionals.push(arg);
  }

  if (positionals.length >= 2) {
    opts.siteId = positionals[0];
    opts.file = positionals[1];
  }

  if (!opts.siteId || !opts.file) {
    console.error("Usage: npm run import:csv -- <siteId> <file.csv> [--url-col <name|index>] [--links-col <name|index|range>]... [--header|--no-header]");
    process.exit(1);
  }
  return opts;
}

async function main() {
  const args = process.argv.slice(2);
  const opts = parseArgs(args);

  const filePath = path.resolve(opts.file);
  if (!fs.existsSync(filePath)) {
    console.error(`File not found: ${filePath}`);
    process.exit(1);
  }

  const site = await prisma.site.findUnique({
    where: { id: opts.siteId },
    select: {
      id: true, name: true, baseUrl: true, platform: true, seoPlugin: true,
      rateLimitPerMin: true, concurrency: true, encryptedCredentials: true,
    },
  });

  if (!site) {
    console.error(`Site not found: ${opts.siteId}`);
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
  const service = new ImportService(opts.siteId, site, connector, credentials);

  console.log(`Importing CSV "${filePath}" for site "${site.name}"`);

  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    console.error(`Failed to read file: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const allRows = parseCsv(content);
  if (allRows.length === 0) {
    console.log("Empty file. Nothing to import.");
    await prisma.$disconnect();
    return;
  }

  const { plan, error } = planCsvRows(allRows, {
    urlCol: opts.urlCol,
    linksCols: opts.linksCols,
    header: opts.header,
    headerExplicit: opts.headerExplicit,
  });
  if (error) {
    console.error(error);
    process.exit(1);
  }
  if (!plan) {
    console.error("Could not plan CSV columns.");
    process.exit(1);
  }

  const rows = mapPlannedCsvRows(plan);

  console.log(`Found ${rows.length} data rows`);

  const result = await service.importFromRowsMapped(rows);

  console.log("\n=== Import Summary ===");
  console.log(`Total rows: ${result.total}`);
  console.log(`Imported: ${result.imported}`);
  console.log(`Duplicate: ${result.duplicate}`);
  console.log(`Unresolved: ${result.unresolved}`);
  console.log(`Links stored: ${result.linksStored}`);
  console.log(`Truncated: ${result.truncated}`);

  if (result.unresolvedRows.length > 0) {
    console.log(`\nUnresolved rows (showing ${result.unresolvedRows.length}):`);
    for (const u of result.unresolvedRows) {
      console.log(`  Row ${u.row ?? "?"}: "${u.value}" - ${u.reason}`);
    }
  }

  const resultsFile = filePath + ".results.json";
  fs.writeFileSync(resultsFile, JSON.stringify({
    ...result,
    sourceFile: filePath,
    siteId: opts.siteId,
  }, null, 2));
  console.log(`\nResults written to ${resultsFile}`);

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("Fatal:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
