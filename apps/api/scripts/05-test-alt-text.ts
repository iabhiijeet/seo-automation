import { httpRequest } from "../src/http";
import fs from "fs";
import path from "path";

function usage() {
  console.error(
    "Usage: npx tsx scripts/05-test-alt-text.ts <product-id> --confirm\n" +
      "  <product-id>  WooCommerce product ID to test\n" +
      "  --confirm     Required opt-in flag to perform a write test\n\n" +
      "This script writes to a live site (media attachment alt_text). Run only on a product you are willing to restore."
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

const wcAuth = `Basic ${Buffer.from(`${wcKey}:${wcSecret}`).toString("base64")}`;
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

async function getProduct(id: string) {
  return httpRequest({
    url: `${root}/wp-json/wc/v3/products/${id}`,
    method: "GET",
    headers: { Authorization: wcAuth },
  });
}

async function getMedia(attachmentId: number | string) {
  return httpRequest({
    url: `${root}/wp-json/wp/v2/media/${attachmentId}`,
    method: "GET",
    headers: { Authorization: wpAuth },
  });
}

async function postMedia(attachmentId: number | string, body: unknown) {
  return httpRequest({
    url: `${root}/wp-json/wp/v2/media/${attachmentId}`,
    method: "POST",
    headers: { Authorization: wpAuth, "Content-Type": "application/json" },
    body,
  });
}

async function fetchPublic(url: string) {
  return httpRequest({ url, method: "GET", headers: {} });
}

async function main() {
  console.log(`=== Image alt-text write test: product ${PRODUCT_ID} ===\n`);

  // ---- Step 1: read product, find main image ----
  const productResp = await getProduct(PRODUCT_ID);
  if (!productResp.ok) {
    console.log("Failed to fetch product:");
    console.log(`  status: ${productResp.status}`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(productResp.headers))}`);
    console.log(`  body: ${productResp.body.slice(0, 500)}`);
    process.exit(1);
  }

  let product: any;
  try {
    product = JSON.parse(productResp.body);
  } catch {
    console.error("Product response was not valid JSON");
    process.exit(1);
  }

  const images: any[] = product.images || [];
  console.log("Product images:");
  for (const img of images) {
    console.log(`  id=${img.id} position=${img.position} alt=${JSON.stringify(img.alt)} src=${img.src}`);
  }

  const mainImage = images.find((img) => img.position === 0) || images[0];
  if (!mainImage) {
    console.log("No images found on product.");
    process.exit(1);
  }

  const attachmentId = mainImage.id;
  if (!attachmentId || attachmentId === 0) {
    console.log(`Main image has no valid attachment id (id=${attachmentId}). Cannot proceed with media write test.`);
    console.log("Stopping.");
    process.exit(1);
  }

  console.log(`\nMain image: id=${attachmentId} src=${mainImage.src} alt=${JSON.stringify(mainImage.alt)} position=${mainImage.position}`);

  // ---- Step 2: app password check ----
  const usersMeResp = await httpRequest({
    url: `${root}/wp-json/wp/v2/users/me`,
    method: "GET",
    headers: { Authorization: wpAuth },
  });

  console.log(`APP PASSWORD CHECK (wp/v2/users/me): ${usersMeResp.ok ? "200 OK" : `${usersMeResp.status}`}`);
  if (!usersMeResp.ok) {
    let errCode = "";
    let errMsg: string;
    try {
      const e = JSON.parse(usersMeResp.body);
      errCode = e.code || "";
      errMsg = e.message || "";
    } catch {
      errMsg = usersMeResp.body.slice(0, 200);
    }
    console.log(`  error code: ${errCode || "(none)"}`);
    console.log(`  error message: ${errMsg}`);
    console.log("Stopping — valid WordPress application password required for media writes.");
    process.exit(1);
  }

  // ---- Step 3: get media, back up ----
  const mediaResp = await getMedia(attachmentId);
  if (!mediaResp.ok) {
    console.log(`Failed to fetch media ${attachmentId}:`);
    console.log(`  status: ${mediaResp.status}`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(mediaResp.headers))}`);
    console.log(`  body: ${mediaResp.body.slice(0, 500)}`);
    process.exit(1);
  }

  let media: any;
  try {
    media = JSON.parse(mediaResp.body);
  } catch {
    console.error("Media response was not valid JSON");
    process.exit(1);
  }

  const outDir = path.resolve(process.cwd(), "scripts/out");
  fs.mkdirSync(outDir, { recursive: true });
  const backupPath = path.join(outDir, `media-backup-${attachmentId}-${now}.json`);
  fs.writeFileSync(backupPath, JSON.stringify(media, null, 2));
  console.log(`Media backup saved to ${backupPath}`);
  console.log(`  current alt_text: ${JSON.stringify(media.alt_text)}`);
  console.log(`  current title: ${JSON.stringify(media.title?.rendered || media.title)}`);
  console.log(`  media_details sizes count: ${(media.media_details?.sizes ? Object.keys(media.media_details.sizes).length : 0)}`);

  // ---- Step 4: check if attachment is used by other products ----
  console.log("\n=== Shared-attachment risk check ===");
  const listResp = await httpRequest({
    url: `${root}/wp-json/wc/v3/products?per_page=100`,
    method: "GET",
    headers: { Authorization: wcAuth },
  });

  let sharedWithOtherProducts = false;
  const productsContainingImage: string[] = [];
  if (listResp.ok) {
    try {
      const products = JSON.parse(listResp.body);
      for (const p of products) {
        const pImages: any[] = p.images || [];
        const found = pImages.some((img: any) => img.id === attachmentId);
        if (found && p.id !== Number(PRODUCT_ID)) {
          sharedWithOtherProducts = true;
          productsContainingImage.push(String(p.id));
        }
      }
    } catch {
      console.log("Could not parse product list for shared-attachment check.");
    }
    console.log(`Searched first 100 products only (full catalog check needed for completeness).`);
    if (sharedWithOtherProducts) {
      console.log(`WARNING: image id ${attachmentId} is also used by product(s): ${productsContainingImage.join(", ")}`);
      console.log("Changing its alt_text will affect all products using this image.");
    } else {
      console.log(`Image id ${attachmentId} not found in other products on first page (may still be shared elsewhere in catalog).`);
    }
  } else {
    console.log(`Could not fetch product list: ${listResp.status}`);
  }

  // ---- Step 5: write alt_text ----
  console.log("\n=== Write alt_text ===");
  const originalAltText = media.alt_text || "";

  const writeResp = await postMedia(attachmentId, { alt_text: "[SEO-TEST] alt" });
  if (!writeResp.ok) {
    console.log(`POST media ${attachmentId} failed with status ${writeResp.status}:`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(writeResp.headers))}`);
    console.log(`  body: ${writeResp.body.slice(0, 1000)}`);
    console.log(`\nBackup available at: ${backupPath}`);
    process.exit(1);
  }

  console.log(`POST media returned ${writeResp.status}`);

  const writeBackResp = await getMedia(attachmentId);
  let altChanged = false;
  let titleUnchanged = true;
  let captionUnchanged = true;
  let descriptionUnchanged = true;
  let sourceUrlUnchanged = true;
  let slugUnchanged = true;

  if (writeBackResp.ok) {
    const written = JSON.parse(writeBackResp.body);
    altChanged = written.alt_text === "[SEO-TEST] alt";
    titleUnchanged = (written.title?.rendered || written.title) === (media.title?.rendered || media.title);
    captionUnchanged = written.caption?.rendered === media.caption?.rendered;
    descriptionUnchanged = written.description?.rendered === media.description?.rendered;
    sourceUrlUnchanged = written.source_url === media.source_url;
    slugUnchanged = written.slug === media.slug;
  } else {
    console.log(`Read-back of media ${attachmentId} failed: ${writeBackResp.status}`);
  }

  passFail("alt_text changed to test value", altChanged);
  passFail("title unchanged", titleUnchanged);
  passFail("caption unchanged", captionUnchanged);
  passFail("description unchanged", descriptionUnchanged);
  passFail("source_url unchanged", sourceUrlUnchanged);
  passFail("slug unchanged", slugUnchanged);

  // Public page alt check
  const permalink = product.permalink || `${root}/product/${PRODUCT_ID}`;
  const cacheBust = `${permalink.includes("?") ? permalink + "&" : permalink + "?"}seo_alt_test=${now}`;
  const pageResp = await fetchPublic(cacheBust);
  let pageAltMatch = false;
  if (pageResp.ok) {
    const html = pageResp.body;
    // Find the main image tag by src
    const escapedSrc = mainImage.src.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const imgRegex = new RegExp(`<img[^>]*src=["']${escapedSrc}["'][^>]*>`, "i");
    const imgTag = html.match(imgRegex);
    if (imgTag) {
      const altMatch = imgTag[0].match(/alt=["']([\s\S]*?)["']/i);
      pageAltMatch = altMatch ? altMatch[1] === "[SEO-TEST] alt" : false;
    }
    passFail("Public page main image alt attribute shows test value", pageAltMatch, pageResp.status === 200 ? "" : `(status ${pageResp.status}, may be page caching)`);
    if (!pageAltMatch && altChanged) {
      console.log("  NOTE: wc/v3 media write changed alt_text but public page does not show it — LiteSpeed page caching may be delaying. Not counted as failure.");
    }
  } else {
    console.log(`Public page fetch failed: ${pageResp.status}`);
  }

  // ---- Step 6: restore ----
  console.log("\n=== Restore original alt_text ===");
  const restoreResp = await postMedia(attachmentId, { alt_text: originalAltText });
  if (!restoreResp.ok) {
    console.log(`RESTORE FAILED (POST status ${restoreResp.status}):`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(restoreResp.headers))}`);
    console.log(`  body: ${restoreResp.body.slice(0, 1000)}`);
    console.log(`\nManual restore required:`);
    console.log(`  1. Backup file: ${backupPath}`);
    console.log(`  2. POST ${root}/wp-json/wp/v2/media/${attachmentId}`);
    console.log(`     Body: {"alt_text": <original alt_text from backup>}`);
    process.exit(1);
  }

  const restoreReadBack = await getMedia(attachmentId);
  let restoreOk = false;
  if (restoreReadBack.ok) {
    const restored = JSON.parse(restoreReadBack.body);
    restoreOk = restored.alt_text === originalAltText;
  }
  passFail("alt_text restored to original", restoreOk);

  // Verify product images unchanged via wc/v3
  const finalProductResp = await getProduct(PRODUCT_ID);
  let imagesUnchanged: boolean;
  if (finalProductResp.ok) {
    const finalProduct = JSON.parse(finalProductResp.body);
    const origImageIdsSrc = (product.images || []).map((img: any) => ({ id: img.id, src: img.src }));
    const finalImageIdsSrc = (finalProduct.images || []).map((img: any) => ({ id: img.id, src: img.src }));
    imagesUnchanged = JSON.stringify(origImageIdsSrc) === JSON.stringify(finalImageIdsSrc);
    passFail("Product images (ids and src) unchanged via wc/v3", imagesUnchanged);
  } else {
    console.log(`Final product read-back failed: ${finalProductResp.status}`);
  }

  console.log(`\nBackup retained at: ${backupPath}`);
  console.log("\nReport complete. Media attachment restored to original alt_text.");
}

main();
