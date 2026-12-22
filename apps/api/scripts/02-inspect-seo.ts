import { httpRequest } from "../src/http";
import fs from "fs";
import path from "path";

const PRODUCT_ID = process.argv[2] || "186782";

function basicAuth(user: string, pass: string): string {
  return Buffer.from(`${user}:${pass}`).toString("base64");
}

function relevantHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ["server", "cf-ray", "x-powered-by"]) {
    const value = headers[key] || headers[key.charAt(0).toUpperCase() + key.slice(1)];
    if (value) out[key] = value;
  }
  return out;
}

function looksLikeBlockPage(body: string): boolean {
  const lower = body.toLowerCase();
  const indicators = [
    "cloudflare",
    "wordfence",
    "sucuri",
    "access denied",
    "blocked",
    "security check",
    "captcha",
    "your access to this site has been",
    "waf",
  ];
  return indicators.some((i) => lower.includes(i));
}

async function fetchNoAuth(url: string) {
  return httpRequest({ url, method: "GET", headers: {} });
}

async function fetchWithAuth(url: string, authHeader: string) {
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

  // 1. Fetch /wp-json/ with NO Authorization header.
  const indexResp = await fetchNoAuth(`${root}/wp-json/`);

  let routeMap: Record<string, any> | null = null;
  if (indexResp.ok) {
    const outDir = path.resolve(process.cwd(), "scripts/out");
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "wp-index.json"), indexResp.body);

    console.log(`/wp-json/ fetched OK (no auth). Raw saved to scripts/out/wp-index.json\n`);
    let routes: Record<string, any>;
    try {
      routes = JSON.parse(indexResp.body);
    } catch {
      console.error("/wp-json/ did not return valid JSON");
      process.exit(1);
    }
    routeMap = (routes as any).routes || routes;
  } else {
    console.log("/wp-json/ blocked (no auth):");
    console.log(`  status: ${indexResp.status}`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(indexResp.headers))}`);
    console.log(`  body looks like block page: ${looksLikeBlockPage(indexResp.body)}`);
    console.log(`  body preview: ${indexResp.body.slice(0, 300)}\n`);
  }

  // List rankmath/v1 and yoast routes with allowed methods.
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
  const routeListObtained = seoRoutes.length > 0;

  // 2. Product meta_data check using WooCommerce keys.
  console.log(`\n--- Product ${PRODUCT_ID} SEO meta_data (via WooCommerce keys) ---`);
  const productResp = await fetchWithAuth(
    `${root}/wp-json/wc/v3/products/${PRODUCT_ID}`,
    wcAuth
  );

  if (!productResp.ok) {
    console.log("Product fetch blocked:");
    console.log(`  status: ${productResp.status}`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(productResp.headers))}`);
    console.log(`  body looks like block page: ${looksLikeBlockPage(productResp.body)}`);
    console.log(`  body preview: ${productResp.body.slice(0, 300)}`);
  } else {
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
    console.log(`Total SEO meta entries: ${seoMeta.length}`);
  }

  // 3. Application Password check: GET /wp-json/wp/v2/users/me.
  console.log(`\n--- Application Password check (wp/v2/users/me) ---`);
  const usersMeResp = await fetchWithAuth(`${root}/wp-json/wp/v2/users/me`, wpAuth);

  console.log(`  status: ${usersMeResp.status}`);
  if (!usersMeResp.ok) {
    let errorCode = "";
    let errorMessage: string;
    try {
      const err = JSON.parse(usersMeResp.body);
      errorCode = err.code || "";
      errorMessage = err.message || "";
    } catch {
      errorMessage = usersMeResp.body.slice(0, 200);
    }
    console.log(`  error code: ${errorCode || "(none)"}`);
    console.log(`  error message: ${errorMessage}`);
    console.log(`  headers: ${JSON.stringify(relevantHeaders(usersMeResp.headers))}`);
    console.log(`  body looks like block page: ${looksLikeBlockPage(usersMeResp.body)}`);
  } else {
    let user: any;
    try {
      user = JSON.parse(usersMeResp.body);
    } catch {
      console.error("users/me response was not valid JSON");
      process.exit(1);
    }
    console.log(`  id: ${user.id}`);
    console.log(`  username: ${user.username}`);
    console.log(`  name: ${user.name || "(none)"}`);
    console.log(`  email: ${user.email || "(none)"}`);
    const roles = user.roles || [];
    console.log(`  roles: ${roles.join(", ") || "(none)"}`);
    const caps: string[] = [];
    const relevantCaps = ["edit_posts", "upload_files", "edit_pages", "publish_posts"];
    for (const cap of relevantCaps) {
      if (user.capabilities && user.capabilities[cap]) caps.push(cap);
    }
    console.log(`  relevant capabilities: ${caps.join(", ") || "(none)"}`);
    console.log(`  can edit_posts: ${user.capabilities && user.capabilities.edit_posts ? "yes" : "no"}`);
    console.log(`  can upload_files: ${user.capabilities && user.capabilities.upload_files ? "yes" : "no"}`);
  }

  console.log(`\nRoute list obtained: ${routeListObtained}`);
  console.log("\nReport complete. Read-only — nothing written to the site.");

  if (!routeListObtained) {
    process.exit(1);
  }
}

main();
