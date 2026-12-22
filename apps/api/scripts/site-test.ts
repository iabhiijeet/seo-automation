import { PrismaClient } from "@prisma/client";
import { decryptJson } from "../src/lib/crypto";
import { defaultRegistry } from "../src/connectors/registry";
import type { SiteConfig, ConnectorCredentials } from "../src/connectors/types";

const prisma = new PrismaClient();

async function main() {
  const args = process.argv.slice(2);
  const fromEnv = args.includes("--from-env");
  const positional = args.filter((a) => !a.startsWith("--"));
  const siteIdArg = positional[0];
  const productIdArg = positional[1];

  if (fromEnv && siteIdArg) {
    console.error("Use either --from-env or <siteId>, not both");
    process.exit(1);
  }

  if (!fromEnv && !siteIdArg) {
    console.error("Usage: npm run site:test -- --from-env  OR  npm run site:test -- <siteId> [productId]");
    process.exit(1);
  }

  if (fromEnv) {
    const wcUrl = process.env.WOOCOMMERCE_URL;
    const wcConsumerKey = process.env.WOOCOMMERCE_CONSUMER_KEY;
    const wcConsumerSecret = process.env.WOOCOMMERCE_CONSUMER_SECRET;

    if (!wcUrl || !wcConsumerKey || !wcConsumerSecret) {
      console.error(
        "WOOCOMMERCE_URL, WOOCOMMERCE_CONSUMER_KEY and WOOCOMMERCE_CONSUMER_SECRET must be set"
      );
      process.exit(1);
    }

    try {
      const url = new URL(wcUrl);
      const credentials: ConnectorCredentials = {
        consumerKey: wcConsumerKey,
        consumerSecret: wcConsumerSecret,
      };

      const wpUsername = process.env.WP_USERNAME;
      const wpAppPassword = process.env.WP_APP_PASSWORD;
      if (wpUsername && wpAppPassword) {
        credentials.wpUsername = wpUsername;
        credentials.wpAppPassword = wpAppPassword;
      }

      const config: SiteConfig = {
        id: "from-env",
        baseUrl: url.origin,
        platform: "WOOCOMMERCE",
        seoPlugin: "RANKMATH",
        rateLimitPerMin: 30,
        concurrency: 2,
      };

      if (!defaultRegistry.isRegistered("WOOCOMMERCE")) {
        console.error("Connector not implemented yet for platform WOOCOMMERCE");
        process.exit(1);
      }

      const connector = defaultRegistry.build("WOOCOMMERCE", config, credentials);
      const ok = await connector.testConnection();

      console.log(JSON.stringify({
        siteId: "from-env",
        platform: "WOOCOMMERCE",
        baseUrl: url.origin,
        ok,
        status: ok ? "ACTIVE" : "ERROR",
        capabilities: connector.capabilities,
        writableFields: connector.writableFields,
      }, null, 2));

      if (ok && productIdArg) {
        const { item } = await connector.getItem(productIdArg);
        console.log(JSON.stringify({
          item: {
            externalId: item.externalId,
            title: item.title,
            slug: item.slug,
            url: item.url,
            sku: item.sku,
            seo: item.seo,
            imageCount: item.images.length,
            mainImage: item.images[0] ?? null,
          },
        }, null, 2));
      }
    } catch (err) {
      console.error("Test failed:", err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  } else {
    const site = await prisma.site.findUnique({
      where: { id: siteIdArg },
      select: {
        id: true, name: true, baseUrl: true, platform: true, seoPlugin: true,
        rateLimitPerMin: true, concurrency: true, encryptedCredentials: true,
      },
    });

    if (!site) {
      console.error(`Site not found: ${siteIdArg}`);
      process.exit(1);
    }

    if (!site.encryptedCredentials) {
      console.error(`No credentials configured for site: ${site.id}`);
      process.exit(1);
    }

    if (!defaultRegistry.isRegistered(site.platform)) {
      console.error(`Connector not implemented yet for platform "${site.platform}"`);
      process.exit(1);
    }

    let credentials: ConnectorCredentials;
    try {
      credentials = decryptJson<ConnectorCredentials>(site.encryptedCredentials);
    } catch (_err) {
      console.error("Failed to decrypt credentials");
      process.exit(1);
    }

    const config: SiteConfig = {
      id: site.id,
      baseUrl: site.baseUrl,
      platform: site.platform,
      seoPlugin: site.seoPlugin,
      rateLimitPerMin: site.rateLimitPerMin,
      concurrency: site.concurrency,
    };

    try {
      const connector = defaultRegistry.build(site.platform, config, credentials);
      const ok = await connector.testConnection();

      console.log(JSON.stringify({
        siteId: site.id,
        name: site.name,
        platform: site.platform,
        baseUrl: site.baseUrl,
        ok,
        status: ok ? "ACTIVE" : "ERROR",
        capabilities: connector.capabilities,
        writableFields: connector.writableFields,
      }, null, 2));

      if (ok && productIdArg) {
        const { item } = await connector.getItem(productIdArg);
        console.log(JSON.stringify({
          item: {
            externalId: item.externalId,
            title: item.title,
            slug: item.slug,
            url: item.url,
            sku: item.sku,
            seo: item.seo,
            imageCount: item.images.length,
            mainImage: item.images[0] ?? null,
          },
        }, null, 2));
      }
    } catch (err) {
      console.error("Test failed:", err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("Fatal:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
