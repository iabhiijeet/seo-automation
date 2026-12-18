import { httpRequest } from "../src/http";
import fs from "fs";
import path from "path";

const PRODUCT_ID = process.argv[2];
if (!PRODUCT_ID) {
  console.error("Usage: npx tsx scripts/01-read-product.ts <product-id>");
  process.exit(1);
}

const baseUrl = process.env.WOOCOMMERCE_URL;
const consumerKey = process.env.WOOCOMMERCE_CONSUMER_KEY;
const consumerSecret = process.env.WOOCOMMERCE_CONSUMER_SECRET;

if (!baseUrl || !consumerKey || !consumerSecret) {
  console.error(
    "Missing required env vars: WOOCOMMERCE_URL, WOOCOMMERCE_CONSUMER_KEY, WOOCOMMERCE_CONSUMER_SECRET. Copy apps/api/.env.example to apps/api/.env and fill it in."
  );
  process.exit(1);
}

const siteUrl = baseUrl!;
const key = consumerKey!;
const secret = consumerSecret!;

async function main() {
  const url = `${siteUrl.replace(/\/$/, "")}/wp-json/wc/v3/products/${PRODUCT_ID}`;
  const auth = Buffer.from(`${key}:${secret}`).toString("base64");

  let response;
  try {
    response = await httpRequest({
      url,
      method: "GET",
      headers: { Authorization: `Basic ${auth}` },
    });
  } catch (err) {
    console.error(`Request failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const outDir = path.resolve(process.cwd(), "scripts/out");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `product-${PRODUCT_ID}.json`), response.body);

  if (response.status === 401) {
    console.error("401 Unauthorized: WooCommerce rejected the consumer key/secret. Check WOOCOMMERCE_CONSUMER_KEY and WOOCOMMERCE_CONSUMER_SECRET in .env.");
    process.exit(1);
  }

  if (response.status === 403) {
    console.error("403 Forbidden: credentials are valid but lack permission to read products. The API key may lack read access.");
    process.exit(1);
  }

  if (response.status === 404) {
    console.error(`404 Not found: product ${PRODUCT_ID} does not exist on this site.`);
    process.exit(1);
  }

  if (!response.ok) {
    console.error(`Unexpected ${response.status}: ${response.body.slice(0, 500)}`);
    process.exit(1);
  }

  let product;
  try {
    product = JSON.parse(response.body);
  } catch {
    console.error("Response was not valid JSON:");
    console.error(response.body.slice(0, 1000));
    process.exit(1);
  }

  const seoMetaKeys = (product.meta_data || [])
    .map((m: { key: string }) => m.key)
    .filter((key: string) => /rank_math|yoast/i.test(key));

  console.log(`\nProduct ${PRODUCT_ID}`);
  console.log(`  name:     ${product.name}`);
  console.log(`  slug:     ${product.slug}`);
  console.log(`  type:     ${product.type}`);
  console.log(`  sku:      ${product.sku}`);
  console.log(`  price:    ${product.price}`);
  console.log(`  categories: ${(product.categories || []).map((c: { name: string }) => c.name).join(", ") || "(none)"}`);
  console.log(`  description length: ${(product.description || "").length}`);
  console.log(`  images: ${(product.images || []).map((img: { id: number; src: string; alt: string }) => `${img.id}: ${img.src} (${img.alt || ""})`).join("; ") || "(none)"}`);
  console.log(`  seo meta keys: ${seoMetaKeys.length ? seoMetaKeys.join(", ") : "(none)"}`);
  console.log(`  raw saved to: scripts/out/product-${PRODUCT_ID}.json\n`);
}

main();
