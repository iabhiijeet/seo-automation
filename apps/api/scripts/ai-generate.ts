import { PrismaClient } from "@prisma/client";
import { decryptJson } from "../src/lib/crypto";
import { defaultRegistry } from "../src/connectors/registry";
import type { SiteConfig, ConnectorCredentials } from "../src/connectors/types";
import { GenerationService } from "../src/ai/service";

const prisma = new PrismaClient();

function parseArgs(args: string[]): {
  siteId: string;
  productId: string;
  dryRun?: boolean;
  force?: boolean;
} {
  let siteId: string | undefined;
  let productId: string | undefined;
  let dryRun = false;
  let force = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--force") force = true;
    else if (!siteId) siteId = arg;
    else if (!productId) productId = arg;
  }

  if (!siteId || !productId) {
    console.error("Usage: npm run ai:generate -- <siteId> <productId> [--dry-run] [--force]");
    process.exit(1);
  }

  return { siteId, productId, dryRun, force };
}

async function main() {
  const args = process.argv.slice(2);
  const { siteId, productId, dryRun, force } = parseArgs(args);

  const site = await prisma.site.findUnique({ where: { id: siteId } });
  if (!site) {
    console.error(`Site not found: ${siteId}`);
    process.exit(1);
  }

  const item = await prisma.item.findFirst({
    where: { siteId, externalId: productId, contentType: "product" },
  });
  if (!item) {
    console.error(`Product not found: ${productId} on site ${siteId}`);
    process.exit(1);
  }

  const snapshot = await prisma.snapshot.findFirst({
    where: { itemId: item.id },
    orderBy: { capturedAt: "asc" },
  });
  if (!snapshot) {
    console.error(`No snapshot found for product ${productId}. Run snapshot:fetch first.`);
    process.exit(1);
  }

  console.log(`AI generate for product "${productId}" on site "${site.name}" (${site.baseUrl})`);
  if (dryRun) console.log("Mode: dry-run (no LLM call)");

  try {
    const result = await new GenerationService().run({
      siteId,
      productId,
      dryRun,
      force,
    });

    if ("dryRun" in result) {
      console.log("\n=== Dry Run ===");
      console.log("System prompt:\n", result.system);
      console.log("\nUser prompt:\n", result.user);
      console.log("\nLinks:", JSON.stringify(result.links));
      console.log("\n(LLM call skipped)");
    } else {
      console.log("\n=== Generation Complete ===");
      console.log(`Status: ${result.validatorResult.passed ? "NEEDS_REVIEW" : "FAILED"}`);
      console.log(`Provider: ${result.provider} | Model: ${result.model}`);
      console.log(`Tokens: in=${result.usage.inputTokens} out=${result.usage.outputTokens}`);
      console.log(`Latency: ${result.latencyMs}ms`);
      console.log(`Validator passed: ${result.validatorResult.passed}`);
      if (result.validatorResult.errors.length) {
        console.log("Errors:", result.validatorResult.errors.join("; "));
      }
      if (result.validatorResult.warnings.length) {
        console.log("Warnings:", result.validatorResult.warnings.join("; "));
      }
      console.log("Output:", JSON.stringify(result.output, null, 2));
    }
  } catch (err) {
    console.error("Generation failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Fatal:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
