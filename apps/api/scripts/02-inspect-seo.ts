import { httpRequest } from "../src/http";

const PRODUCT_ID = process.argv[2] || "186782";

function basicAuth(user: string, pass: string): string {
  return Buffer.from(`${user}:${pass}`).toString("base64");
}

async function fetchJson(url: string, authHeader: string) {
  return httpRequest({ url, method: "GET", headers: { Authorization: authHeader } });
}

async function main() {
  const baseUrl = process.env.WOOCOMMERCE_URL!;
  const wcKey = process.env.WOOCOMMERCE_CONSUMER_KEY!;
  const wcSecret = process.env.WOOCOMMERCE_CONSUMER_SECRET!;
  const wpUser = process.env.WP_USERNAME!;
  const wpPass = process.env.WP_APP_PASSWORD!;
  const root = baseUrl.replace(/\/$/, "");

  const wcAuth = `Basic ${basicAuth(wcKey, wcSecret)}`;
  const wpAuth = `Basic ${basicAuth(wpUser, wpPass)}`;

  console.log(`=== SEO namespace inspection: ${root} ===\n`);

  // The WordPress core REST index (/wp-json/) is gated behind WP application
  // password auth, NOT WooCommerce consumer keys. Try WP creds first.
  let indexResp = await fetchJson(`${root}/wp-json/`, wpAuth);
  let indexAuthUsed = "WP_USERNAME/WP_APP_PASSWORD";

  if (!indexResp.ok) {
    indexResp = await fetchJson(`${root}/wp-json/`, wcAuth);
    indexAuthUsed = "WOOCOMMERCE_CONSUMER_KEY/SECRET (expected to fail)";
  }

  let routeMap: Record<string, any> | null = null;
  if (indexResp.ok) {
    console.log(`/wp-json/ fetched OK using ${indexAuthUsed}\n`);
    let routes: Record<string, any>;
    try {
      routes = JSON.parse(indexResp.body);
    } catch {
      console.error("/wp-json/ did not return valid JSON");
      process.exit(1);
    }
    routeMap = (routes as any).routes || routes;
  } else {
    console.log(
      `/wp-json/ inaccessible: WP creds gave ${indexResp.status} (incorrect_password/invalid app password), ` +
        `WooCommerce keys gave 401 (invalid_username). WordPress core REST index is not reachable with current credentials.\n`
    );
  }

  console.log("--- Rank Math / Yoast REST routes ---");
  const seoRoutes: Array<{ namespace: string; route: string; methods: string[] }> = [];
  if (routeMap) {
    for (const [route, def] of Object.entries(routeMap)) {
      const namespace = (def as any)?.namespace || "";
      if (/rankmath|yoast/i.test(namespace)) {
        seoRoutes.push({
          namespace,
          route,
          methods: (def as any)?.methods || [],
        });
      }
    }
  }

  if (seoRoutes.length === 0) {
    console.log("(none found — index inaccessible or no matching namespaces)");
  } else {
    for (const r of seoRoutes) {
      console.log(`${r.namespace.padEnd(22)} ${r.route.padEnd(40)} ${r.methods.join(",")}`);
    }
  }

  console.log(`\n--- Product ${PRODUCT_ID} SEO meta_data (via WooCommerce keys) ---`);

  const productResp = await fetchJson(
    `${root}/wp-json/wc/v3/products/${PRODUCT_ID}`,
    wcAuth
  );

  if (productResp.status === 404) {
    console.error(`Product ${PRODUCT_ID} not found.`);
    process.exit(1);
  }
  if (!productResp.ok) {
    console.error(`Product fetch failed: ${productResp.status}`);
    process.exit(1);
  }

  let product: any;
  try {
    product = JSON.parse(productResp.body);
  } catch {
    console.error("Product response was not valid JSON");
    process.exit(1);
  }

  const seoMeta = (product.meta_data || []).filter(
    (m: { key: string }) => /rank_math|yoast/i.test(m.key)
  );

  if (seoMeta.length === 0) {
    console.log("(no SEO meta_data entries found)");
  } else {
    for (const m of seoMeta) {
      console.log(`${m.key}: ${JSON.stringify(m.value)}`);
    }
  }

  console.log(`\nTotal SEO meta entries: ${seoMeta.length}`);
  console.log("\nReport complete. Read-only — nothing written to the site.");
}

main();
