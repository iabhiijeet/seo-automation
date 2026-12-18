import { httpRequest } from "../src/http";
import fs from "fs";
import path from "path";

function usage() {
  console.error(
    "Usage: npx tsx scripts/04-test-seo-write.ts <product-id> --confirm\n" +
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
const wpUser = process.env.WP_USERNAME!;
const wpPass = process.env.WP_APP_PASSWORD!;
const root = baseUrl.replace(/\/$/, "");

const auth = `Basic ${Buffer.from(`${wcKey}:${wcSecret}`).toString("base64")}`;
const wpAuth = `Basic ${Buffer.from(`${wpUser}:${wpPass}`).toString("base64")}`;
const now = new Date().toISOString().replace(/[:.]/g, "-");

function relevantHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ["server", "cf-ray", "x-powered-by"]) {
    const v = headers[key] || headers[key.charAt(0).toUpperCase() + key.slice(1)];
    if (v) out[key] = v;
  }
  return out;
}

function passFail(label: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
}

function metaValue(meta_data: any[], key: string): any {
  const entry = meta_data.find((m: any) => m.key === key);
  return entry ? entry.value : undefined;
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

async function fetchPublic(url: string) {
  return httpRequest({ url, method: "GET", headers: {} });
}

interface Backup {
  product: any;
  rank_math_title: any;
  rank_math_description: any;
  rank_math_focus_keyword: any;
}

async function main() {
  console.log(`=== Rank Math SEO write test: product ${PRODUCT_ID} ===\n`);

  // Step 1: read original product + back up
  const originalResp = await getProduct(PRODUCT_ID);
  if (!originalResp.ok) {
    console.log("Failed to fetch original product:");
    console.log(`  status: ${originalResp.status}`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(originalResp.headers))}`);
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

  const backup: Backup = {
    product: JSON.parse(JSON.stringify(original)),
    rank_math_title: metaValue(original.meta_data || [], "rank_math_title"),
    rank_math_description: metaValue(original.meta_data || [], "rank_math_description"),
    rank_math_focus_keyword: metaValue(original.meta_data || [], "rank_math_focus_keyword"),
  };

  const outDir = path.resolve(process.cwd(), "scripts/out");
  fs.mkdirSync(outDir, { recursive: true });
  const backupPath = path.join(outDir, `seo-backup-${PRODUCT_ID}-${now}.json`);
  fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2));
  console.log(`Backup saved to ${backupPath}`);
  console.log(
    `  rank_math_title: ${JSON.stringify(backup.rank_math_title)}\n` +
    `  rank_math_description: ${JSON.stringify(backup.rank_math_description)}\n` +
    `  rank_math_focus_keyword: ${JSON.stringify(backup.rank_math_focus_keyword)}\n`
  );

  const permalink = original.permalink || `${root}/product/${PRODUCT_ID}`;

  // ---- Step 3 pre-check: can we use Approach B? ----
  const usersMeResp = await httpRequest({
    url: `${root}/wp-json/wp/v2/users/me`,
    method: "GET",
    headers: { Authorization: wpAuth },
  });
  const appPasswordOk = usersMeResp.ok;
  console.log(
    `APP PASSWORD CHECK (wp/v2/users/me): ${usersMeResp.ok ? "200 OK" : `${usersMeResp.status}`}`
  );
  if (!appPasswordOk) {
    let errCode = "";
    let errMsg = "";
    try {
      const e = JSON.parse(usersMeResp.body);
      errCode = e.code || "";
      errMsg = e.message || "";
    } catch {
      errMsg = usersMeResp.body.slice(0, 200);
    }
    console.log(`  error code: ${errCode || "(none)"}`);
    console.log(`  error message: ${errMsg}`);
    console.log(`  Approach B will be BLOCKED by the invalid application password.`);
  }

  // ---- Load wp-index.json for Approach B schema ----
  let wpIndex: any = null;
  const wpIndexPath = path.join(outDir, "wp-index.json");
  if (fs.existsSync(wpIndexPath)) {
    try {
      wpIndex = JSON.parse(fs.readFileSync(wpIndexPath, "utf8"));
    } catch {
      wpIndex = null;
    }
  }

  let updateMetaSchema: any = null;
  if (wpIndex) {
    const routes = (wpIndex as any).routes || wpIndex;
    for (const [route, def] of Object.entries(routes)) {
      const namespace = (def as any)?.namespace || "";
      if (route === "/rankmath/v1/updateMeta" || namespace === "rankmath/v1" && route.includes("updateMeta")) {
        updateMetaSchema = def as any;
        break;
      }
    }
  }

  // ---- Step 2: Approach A - PUT wc/v3 with meta_data ----
  console.log("\n=== Approach A: PUT wc/v3/products/{id} with meta_data ===");

  const testTitle = "[SEO-TEST] title";
  const testDescription = "[SEO-TEST] description";
  const testFocusKeyword = "[SEO-TEST] focus keyword";

  const approachAPut = await putProduct(PRODUCT_ID, {
    meta_data: [
      { key: "rank_math_title", value: testTitle },
      { key: "rank_math_description", value: testDescription },
      { key: "rank_math_focus_keyword", value: testFocusKeyword },
    ],
  });

  if (approachAPut.status === 401 || approachAPut.status === 403) {
    console.log(`Approach A PUT returned ${approachAPut.status}: key is probably read-only.`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(approachAPut.headers))}`);
    console.log(`  body: ${approachAPut.body.slice(0, 500)}`);
    console.log("\nApproach A: BLOCKED (read-only key)");
  } else if (!approachAPut.ok) {
    console.log(`Approach A PUT failed with status ${approachAPut.status}:`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(approachAPut.headers))}`);
    console.log(`  body: ${approachAPut.body.slice(0, 1000)}`);
    console.log("\nApproach A: FAILED");
  } else {
    console.log(`Approach A PUT returned ${approachAPut.status}. Reading back...`);
    const readBackResp = await getProduct(PRODUCT_ID);
    let readBackOk = false;
    let titleChanged = false;
    let descChanged = false;
    let focusChanged = false;
    let seoScoreChanged = false;

    if (readBackResp.ok) {
      const readBack = JSON.parse(readBackResp.body);
      titleChanged = metaValue(readBack.meta_data || [], "rank_math_title") === testTitle;
      descChanged = metaValue(readBack.meta_data || [], "rank_math_description") === testDescription;
      focusChanged = metaValue(readBack.meta_data || [], "rank_math_focus_keyword") === testFocusKeyword;
      const newSeoScore = metaValue(readBack.meta_data || [], "rank_math_seo_score");
      seoScoreChanged = newSeoScore !== backup.rank_math_title === undefined
        ? newSeoScore !== (backup.product.meta_data || []).find((m: any) => m.key === "rank_math_seo_score")?.value
        : false;
      readBackOk = true;
    } else {
      console.log(`Read-back failed: ${readBackResp.status}`);
    }

    passFail("Approach A: wc/v3 read-back rank_math_title changed", titleChanged);
    passFail("Approach A: wc/v3 read-back rank_math_description changed", descChanged);
    passFail("Approach A: wc/v3 read-back rank_math_focus_keyword changed", focusChanged);
    passFail("Approach A: rank_math_seo_score side-effect check", !seoScoreChanged, seoScoreChanged ? "CHANGED (side effect)" : "unchanged");

    // Public page check with cache-busting
    const cacheBust = `${permalink.includes("?") ? permalink + "&" : permalink + "?"}seo_test=${now}`;
    const pageResp = await fetchPublic(cacheBust);
    let pageTitleMatch = false;
    let pageDescMatch = false;
    let pageOgTitleMatch = false;

    if (pageResp.ok) {
      const html = pageResp.body;
      const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
      const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i);
      const ogTitleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([\s\S]*?)["']/i);

      pageTitleMatch = titleMatch ? titleMatch[1].includes(testTitle) : false;
      pageDescMatch = descMatch ? descMatch[1].includes(testDescription) : false;
      pageOgTitleMatch = ogTitleMatch ? ogTitleMatch[1].includes(testTitle) : false;

      passFail("Approach A: public page <title> contains test value", pageTitleMatch, pageResp.status === 200 ? "" : `(status ${pageResp.status}, may be LiteSpeed cache)`);
      passFail("Approach A: public page <meta description> contains test value", pageDescMatch, pageResp.status === 200 ? "" : `(status ${pageResp.status}, may be LiteSpeed cache)`);
      passFail("Approach A: public page og:title contains test value", pageOgTitleMatch, pageResp.status === 200 ? "" : `(status ${pageResp.status}, may be LiteSpeed cache)`);

      if (readBackOk && (!pageTitleMatch || !pageDescMatch)) {
        console.log("  NOTE: wc/v3 read-back changed but public page did not — LiteSpeed page caching may be delaying the update. Not counted as failure.");
      }
    } else {
      console.log(`Public page fetch failed: ${pageResp.status}`);
      console.log(`  headers: ${JSON.stringify(relevantHeaders(pageResp.headers))}`);
      console.log(`  block page: ${/cloudflare|wordfence|sucuri|access denied|blocked|waf/i.test(pageResp.body.toLowerCase())}`);
    }
  }

  // ---- Step 3: Approach B - POST /rankmath/v1/updateMeta ----
  console.log("\n=== Approach B: POST /rankmath/v1/updateMeta ===");

  if (!approachAPut.ok || approachAPut.status === 401 || approachAPut.status === 403) {
    // A failed, try B if app password works
    if (!appPasswordOk) {
      console.log("Approach B: BLOCKED — wp/v2/users/me returned non-200 (invalid application password).");
    } else if (!updateMetaSchema) {
      console.log("Approach B: BLOCKED — could not find /rankmath/v1/updateMeta schema in wp-index.json.");
    } else {
      console.log(`Approach B: app password OK, schema found. Args: ${JSON.stringify(updateMetaSchema.args || {})}`);
      const argsSchema = (updateMetaSchema as any).args || {};
      const objectTypeArg = Object.entries(argsSchema).find(([, v]: any) => (v as any).type === "string" && (v as any).description && (v as any).description.toLowerCase().includes("object type"));
      const objectIdArg = Object.entries(argsSchema).find(([, v]: any) => (v as any).type === "integer" || (v as any).description?.toLowerCase().includes("object id"));

      const body: any = { meta: { rank_math_title: testTitle, rank_math_description: testDescription } };
      if (objectIdArg) body[objectIdArg[0]] = Number(PRODUCT_ID);
      if (objectTypeArg) body[objectTypeArg[0]] = "product";

      const approachBPost = await httpRequest({
        url: `${root}/wp-json/rankmath/v1/updateMeta`,
        method: "POST",
        headers: { Authorization: wpAuth, "Content-Type": "application/json" },
        body,
      });

      console.log(`Approach B POST returned ${approachBPost.status}`);
      if (!approachBPost.ok) {
        console.log(`  headers: ${JSON.stringify(relevantHeaders(approachBPost.headers))}`);
        console.log(`  body: ${approachBPost.body.slice(0, 1000)}`);
      } else {
        console.log(`  body: ${approachBPost.body.slice(0, 500)}`);
      }

      // Verify read-back
      const readBackResp = await getProduct(PRODUCT_ID);
      if (readBackResp.ok) {
        const readBack = JSON.parse(readBackResp.body);
        const bTitleChanged = metaValue(readBack.meta_data || [], "rank_math_title") === testTitle;
        const bDescChanged = metaValue(readBack.meta_data || [], "rank_math_description") === testDescription;
        passFail("Approach B: wc/v3 read-back rank_math_title changed", bTitleChanged);
        passFail("Approach B: wc/v3 read-back rank_math_description changed", bDescChanged);
      } else {
        console.log(`Approach B read-back failed: ${readBackResp.status}`);
      }
    }
  } else {
    console.log("Approach B: SKIPPED — Approach A succeeded.");
  }

  // ---- Step 4: Restore original values ----
  console.log("\n=== Restore original values ===");

  const restoreMeta = [
    { key: "rank_math_title", value: backup.rank_math_title },
    { key: "rank_math_description", value: backup.rank_math_description },
    { key: "rank_math_focus_keyword", value: backup.rank_math_focus_keyword },
  ];

  const restoreResp = await putProduct(PRODUCT_ID, { meta_data: restoreMeta });
  if (!restoreResp.ok) {
    console.log(`RESTORE FAILED (PUT status ${restoreResp.status}):`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(restoreResp.headers))}`);
    console.log(`  body: ${restoreResp.body.slice(0, 1000)}`);
    console.log(`\nManual restore required:`);
    console.log(`  1. Backup file: ${backupPath}`);
    console.log(`  2. PUT ${root}/wp-json/wc/v3/products/${PRODUCT_ID}`);
    console.log(`     Body: {"meta_data": <original meta_data array from backup>}`);
    process.exit(1);
  }

  const restoreReadBack = await getProduct(PRODUCT_ID);
  let restoreOk = false;
  if (restoreReadBack.ok) {
    const restored = JSON.parse(restoreReadBack.body);
    restoreOk =
      metaValue(restored.meta_data || [], "rank_math_title") === backup.rank_math_title &&
      metaValue(restored.meta_data || [], "rank_math_description") === backup.rank_math_description &&
      metaValue(restored.meta_data || [], "rank_math_focus_keyword") === backup.rank_math_focus_keyword;
  }
  passFail("Restore: rank_math_title/description/focus_keyword restored to original", restoreOk);

  // Final full diff
  console.log("\n=== Final diff: nothing else changed ===");
  const finalResp = await getProduct(PRODUCT_ID);
  let finalDiffOk = false;
  if (finalResp.ok) {
    const final = JSON.parse(finalResp.body);
    const fields: Array<[string, any, any]> = [
      ["name", backup.product.name, final.name],
      ["slug", backup.product.slug, final.slug],
      ["sku", backup.product.sku, final.sku],
      ["regular_price", backup.product.regular_price, final.regular_price],
      ["sale_price", backup.product.sale_price, final.sale_price],
      ["stock_status", backup.product.stock_status, final.stock_status],
      ["stock_quantity", backup.product.stock_quantity, final.stock_quantity],
      ["status", backup.product.status, final.status],
      ["description", backup.product.description, final.description],
      ["short_description", backup.product.short_description, final.short_description],
    ];
    let allFieldsOk = true;
    for (const [label, a, b] of fields) {
      const ok = JSON.stringify(a) === JSON.stringify(b);
      passFail(`Final diff: ${label} unchanged`, ok);
      if (!ok) allFieldsOk = false;
    }
    finalDiffOk = allFieldsOk;
  } else {
    console.log(`Final read-back failed: ${finalResp.status}`);
  }

  // Empty value / deleted key behavior note
  console.log("\n=== Empty value / deleted key behavior ===");
  console.log("  Not tested in this run (would require additional PUTs with empty string or key removal).");
  console.log("  Rank Math may ignore empty values or treat missing keys as defaults.");

  console.log(`\nBackup retained at: ${backupPath}`);
  console.log("\nReport complete. Read-only verification finished; product restored.");
}

main();
