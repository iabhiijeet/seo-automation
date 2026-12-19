import { PrismaClient } from "@prisma/client";
import { decryptJson } from "../src/lib/crypto";
import { defaultRegistry } from "../src/connectors/registry";
import type { SiteConfig, ConnectorCredentials } from "../src/connectors/types";
import { ImportService } from "../src/services/import";
import * as fs from "fs";
import * as path from "path";

const prisma = new PrismaClient();

function stripBom(str: string): string {
  if (str.charCodeAt(0) === 0xFEFF) return str.slice(1);
  return str;
}

function parseCsvContent(content: string): string[][] {
  const lines: string[][] = [];
  let i = 0;
  const len = content.length;

  while (i < len) {
    const fields: string[] = [];
    let field = "";
    let inQuotes = false;

    while (i < len) {
      const ch = content[i];

      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < len && content[i + 1] === '"') {
            field += '"';
            i += 2;
          } else {
            inQuotes = false;
            i++;
          }
        } else {
          field += ch;
          i++;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
          i++;
        } else if (ch === ",") {
          fields.push(field);
          field = "";
          i++;
        } else if (ch === "\r") {
          i++;
          if (i < len && content[i] === "\n") i++;
          fields.push(field);
          lines.push(fields);
          field = "";
          break;
        } else if (ch === "\n") {
          fields.push(field);
          lines.push(fields);
          field = "";
          i++;
          break;
        } else {
          field += ch;
          i++;
        }
      }
    }

    if (field !== "" || fields.length > 0) {
      fields.push(field);
      lines.push(fields);
    }

    if (i >= len) break;
  }

  return lines;
}

const CSV_IDENTIFIER_HEADERS = new Set([
  "url", "slug", "id", "product_id", "product_url", "permalink",
]);

function detectIdentifierColumn(headers: string[]): number | null {
  const normalized = headers.map((h) => h.trim().toLowerCase());
  for (let i = 0; i < normalized.length; i++) {
    if (CSV_IDENTIFIER_HEADERS.has(normalized[i])) return i;
  }
  return null;
}

function looksLikeHeader(firstLine: string[]): boolean {
  if (firstLine.length === 0) return true;
  const joined = firstLine.join(" ").toLowerCase();
  const identifierWords = ["url", "slug", "id", "product", "permalink"];
  return identifierWords.some((w) => joined.includes(w));
}

function parseArgs(args: string[]): { siteId: string; file: string } {
  const siteId = args[0];
  const file = args[1];
  if (!siteId || !file) {
    console.error("Usage: npm run import:csv -- <siteId> <file.csv>");
    process.exit(1);
  }
  return { siteId, file };
}

async function main() {
  const args = process.argv.slice(2);
  const { siteId, file } = parseArgs(args);

  const filePath = path.resolve(file);
  if (!fs.existsSync(filePath)) {
    console.error(`File not found: ${filePath}`);
    process.exit(1);
  }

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

  console.log(`Importing CSV "${filePath}" for site "${site.name}"`);

  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    console.error(`Failed to read file: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  content = stripBom(content);
  const lines = parseCsvContent(content);
  if (lines.length === 0) {
    console.log("Empty file. Nothing to import.");
    await prisma.$disconnect();
    return;
  }

  let dataLines: string[][];
  let identifierCol: number | null = null;

  const headerCol = detectIdentifierColumn(lines[0]);
  if (headerCol !== null) {
    dataLines = lines.slice(1);
    identifierCol = headerCol;
  } else if (lines.length === 1 && lines[0].length === 1 && !looksLikeHeader(lines[0])) {
    dataLines = lines;
    identifierCol = 0;
  } else if (lines[0].length === 1 && !looksLikeHeader(lines[0])) {
    dataLines = lines;
    identifierCol = 0;
  } else {
    console.error("No identifiable column found. Use a header named url, slug, id, product_id, product_url, or permalink.");
    process.exit(1);
  }

  const rows = dataLines.map((fields, idx) => {
    const val = fields[identifierCol!] ?? "";
    return { value: val, row: idx + 2 };
  }).filter((r) => r.value.trim().length > 0);

  console.log(`Found ${rows.length} data rows`);

  const result = await service.importFromRows(rows);

  console.log("\n=== Import Summary ===");
  console.log(`Total rows: ${result.total}`);
  console.log(`Imported: ${result.imported}`);
  console.log(`Duplicate: ${result.duplicate}`);
  console.log(`Unresolved: ${result.unresolved}`);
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
    siteId,
  }, null, 2));
  console.log(`\nResults written to ${resultsFile}`);

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("Fatal:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
