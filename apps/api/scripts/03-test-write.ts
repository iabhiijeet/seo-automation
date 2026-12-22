import { httpRequest } from "../src/http";
import fs from "fs";
import path from "path";

function usage() {
  console.error(
    "Usage: npx tsx scripts/03-test-write.ts <product-id> --confirm\n" +
      "  <product-id>  WooCommerce product ID to test\n" +
      "  --confirm     Required opt-in flag to perform a write test\n\n" +
      "This script writes to a live site. Run only on a product you are willing to restore."
  );
  process.exit(1);
}

const PRODUCT_ID = process.argv[2];
const CONFIRM = process.argv.includes("--confirm");

if (!PRODUCT_ID || PRODUCT_ID.startsWith("-")) {
  console.error("Missing product ID argument.");
  usage();
}
if (!CONFIRM) {
  console.error("Refusing to run without --confirm flag.");
  usage();
}

const baseUrl = process.env.WOOCOMMERCE_URL!;
const wcKey = process.env.WOOCOMMERCE_CONSUMER_KEY!;
const wcSecret = process.env.WOOCOMMERCE_CONSUMER_SECRET!;
const root = baseUrl.replace(/\/$/, "");

const auth = `Basic ${Buffer.from(`${wcKey}:${wcSecret}`).toString("base64")}`;
const now = new Date().toISOString().replace(/[:.]/g, "-");

function relevantHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ["server", "cf-ray", "x-powered-by"]) {
    const v = headers[key] || headers[key.charAt(0).toUpperCase() + key.slice(1)];
    if (v) out[key] = v;
  }
  return out;
}

function looksLikeBlockPage(body: string): boolean {
  const lower = body.toLowerCase();
  const indicators = [
    "cloudflare", "wordfence", "sucuri", "access denied", "blocked",
    "security check", "captcha", "your access to this site has been", "waf",
  ];
  return indicators.some((i) => lower.includes(i));
}

async function getProduct(id: string) {
  return httpRequest({
    url: `${root}/wp-json/wc/v3/products/${id}`,
    method: "GET",
    headers: { Authorization: auth },
  });
}

async function putProduct(id: string, body: unknown) {
  return httpRequest({
    url: `${root}/wp-json/wc/v3/products/${id}`,
    method: "PUT",
    headers: { Authorization: auth },
    body,
  });
}

function passFail(label: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
}

function _arraysEqualUnordered(a: any[], b: any[], key: string): boolean {
  if (a.length !== b.length) return false;
  const aKeys = (a as any[]).map((x) => x[key]).sort();
  const bKeys = (b as any[]).map((x) => x[key]).sort();
  return JSON.stringify(aKeys) === JSON.stringify(bKeys);
}

interface CheckResult {
  label: string;
  ok: boolean;
  detail?: string;
}

async function main() {
  console.log(`=== Safe product write test: product ${PRODUCT_ID} ===\n`);

  // Step 0: fetch original product
  const originalResp = await getProduct(PRODUCT_ID);
  if (!originalResp.ok) {
    console.log("Failed to fetch original product:");
    console.log(`  status: ${originalResp.status}`);
    if (originalResp.status === 401 || originalResp.status === 403) {
      console.log("  The WooCommerce key is probably read-only or lacks write permission.");
    }
    console.log(`  headers: ${JSON.stringify(relevantHeaders(originalResp.headers))}`);
    console.log(`  block page: ${looksLikeBlockPage(originalResp.body)}`);
    console.log(`  body: ${originalResp.body.slice(0, 500)}`);
    process.exit(1);
  }

  let original: any;
  try {
    original = JSON.parse(originalResp.body);
  } catch {
    console.error("Original product response was not valid JSON");
    process.exit(1);
  }

  // Step 1: backup
  const outDir = path.resolve(process.cwd(), "scripts/out");
  fs.mkdirSync(outDir, { recursive: true });
  const backupPath = path.join(outDir, `backup-${PRODUCT_ID}-${now}.json`);
  fs.writeFileSync(backupPath, JSON.stringify(original, null, 2));
  console.log(`Backup saved to ${backupPath}`);

  const originalShortDescription = original.short_description || "";

  // Step 2: PUT with only short_description modified
  const testBody = { short_description: `${originalShortDescription} [SEO-TEST]` };
  const putResp = await putProduct(PRODUCT_ID, testBody);

  if (putResp.status === 401 || putResp.status === 403) {
    console.log(`PUT returned ${putResp.status}: the WooCommerce key is probably read-only or lacks write permission.`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(putResp.headers))}`);
    console.log(`  body: ${putResp.body.slice(0, 500)}`);
    console.log("\nResult: WRITE NOT SUPPORTED with current credentials.");
    console.log(`Backup available at: ${backupPath} (no changes were made to short_description)`);
    process.exit(1);
  }

  if (!putResp.ok) {
    console.log(`PUT failed with status ${putResp.status}:`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(putResp.headers))}`);
    console.log(`  block page: ${looksLikeBlockPage(putResp.body)}`);
    console.log(`  body: ${putResp.body.slice(0, 1000)}`);
    console.log(`\nBackup available at: ${backupPath} (no changes were made to short_description)`);
    process.exit(1);
  }

  let updated: any;
  try {
    updated = JSON.parse(putResp.body);
  } catch {
    console.error("PUT response was not valid JSON");
    console.log(`\nBackup available at: ${backupPath}`);
    process.exit(1);
  }

  // Step 3: diff against backup
  console.log("\n--- Diff against backup (only short_description may differ) ---");
  const checks: CheckResult[] = [];

  const fieldChecks: Array<[string, any, any]> = [
    ["name", original.name, updated.name],
    ["slug", original.slug, updated.slug],
    ["sku", original.sku, updated.sku],
    ["regular_price", original.regular_price, updated.regular_price],
    ["sale_price", original.sale_price, updated.sale_price],
    ["stock_status", original.stock_status, updated.stock_status],
    ["stock_quantity", original.stock_quantity, updated.stock_quantity],
    ["status", original.status, updated.status],
  ];

  for (const [label, a, b] of fieldChecks) {
    checks.push({ label, ok: JSON.stringify(a) === JSON.stringify(b), detail: a !== b ? `changed: ${JSON.stringify(a)} -> ${JSON.stringify(b)}` : undefined });
  }

  // images: compare ids and src
  const origImages = (original.images || []).map((img: any) => ({ id: img.id, src: img.src }));
  const updImages = (updated.images || []).map((img: any) => ({ id: img.id, src: img.src }));
  checks.push({
    label: "images (ids and src)",
    ok: JSON.stringify(origImages) === JSON.stringify(updImages),
    detail: JSON.stringify(origImages) !== JSON.stringify(updImages) ? "images changed" : undefined,
  });

  // categories
  const origCats = (original.categories || []).map((c: any) => c.id).sort();
  const updCats = (updated.categories || []).map((c: any) => c.id).sort();
  checks.push({
    label: "categories",
    ok: JSON.stringify(origCats) === JSON.stringify(updCats),
    detail: JSON.stringify(origCats) !== JSON.stringify(updCats) ? "categories changed" : undefined,
  });

  // attributes
  const origAttrs = (original.attributes || []).map((a: any) => ({ id: a.id, name: a.name, options: a.options || [] }));
  const updAttrs = (updated.attributes || []).map((a: any) => ({ id: a.id, name: a.name, options: a.options || [] }));
  checks.push({
    label: "attributes",
    ok: JSON.stringify(origAttrs) === JSON.stringify(updAttrs),
    detail: JSON.stringify(origAttrs) !== JSON.stringify(updAttrs) ? "attributes changed" : undefined,
  });

  // short_description: should differ by exactly " [SEO-TEST]"
  const shortDescChanged =
    updated.short_description === `${originalShortDescription} [SEO-TEST]`;
  checks.push({
    label: "short_description (expected change only)",
    ok: shortDescChanged,
    detail: shortDescChanged
      ? undefined
      : `got: ${JSON.stringify(updated.short_description)}`,
  });

  let allPass = true;
  for (const c of checks) {
    passFail(c.label, c.ok, c.detail);
    if (!c.ok) allPass = false;
  }

  // Step 4: restore original short_description
  console.log("\n--- Restoring original short_description ---");
  const restoreResp = await putProduct(PRODUCT_ID, { short_description: originalShortDescription });

  if (!restoreResp.ok) {
    console.log(`Restore PUT failed with status ${restoreResp.status}:`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(restoreResp.headers))}`);
    console.log(`  block page: ${looksLikeBlockPage(restoreResp.body)}`);
    console.log(`  body: ${restoreResp.body.slice(0, 1000)}`);
    console.log(`\nRESTORE FAILED. Manual restore required:`);
    console.log(`  1. Backup file: ${backupPath}`);
    console.log(`  2. PUT ${root}/wp-json/wc/v3/products/${PRODUCT_ID}`);
    console.log(`     Body: {"short_description": <original value from backup>}`);
    process.exit(1);
  }

  let restored: any;
  try {
    restored = JSON.parse(restoreResp.body);
  } catch {
    console.error("Restore response was not valid JSON");
    console.log(`\nRESTORE FAILED. Manual restore required:`);
    console.log(`  1. Backup file: ${backupPath}`);
    process.exit(1);
  }

  const restoredOk = restored.short_description === originalShortDescription;
  passFail("short_description restored to original", restoredOk);

  if (!restoredOk) {
    console.log(`\nRESTORE VERIFICATION FAILED. Manual restore required:`);
    console.log(`  1. Backup file: ${backupPath}`);
    console.log(`  2. PUT ${root}/wp-json/wc/v3/products/${PRODUCT_ID}`);
    console.log(`     Body: {"short_description": <original value from backup>}`);
    process.exit(1);
  }

  // Final read-back verification
  const finalResp = await getProduct(PRODUCT_ID);
  if (finalResp.ok) {
    const finalProduct = JSON.parse(finalResp.body);
    const finalDiffOk =
      finalProduct.short_description === originalShortDescription &&
      JSON.stringify(finalProduct.name) === JSON.stringify(original.name) &&
      JSON.stringify(finalProduct.slug) === JSON.stringify(original.slug) &&
      JSON.stringify(finalProduct.sku) === JSON.stringify(original.sku);
    passFail("final read-back matches original", finalDiffOk);
  } else {
    console.log(`Final read-back failed: ${finalResp.status}`);
  }

  console.log(`\n${allPass ? "ALL CHECKS PASSED" : "SOME CHECKS FAILED"}`);
  console.log(`Backup retained at: ${backupPath}`);
  console.log("\nReport complete. Test product restored to original short_description.");
}

main();
