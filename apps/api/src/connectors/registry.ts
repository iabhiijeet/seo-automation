import type { Connector, SiteConfig, ConnectorCredentials } from "./types";
import type { Capabilities, ItemPatch, ItemRef, NormalizedItem, DryRunResult, ImageRef } from "@siteseo/shared";
import { NotFoundError } from "./errors";
import { WooCommerceConnector } from "./woocommerce";
import { GenericConnector } from "./generic";
import { decrypt } from "../lib/crypto";
import { prisma } from "../lib/db";

export class ConnectorRegistry {
  private readonly connectors = new Map<string, (config: SiteConfig, credentials: ConnectorCredentials) => Connector>();

  register(platform: string, factory: (config: SiteConfig, credentials: ConnectorCredentials) => Connector): void {
    this.connectors.set(platform, factory);
  }

  build(platform: string, config: SiteConfig, credentials: ConnectorCredentials): Connector {
    const factory = this.connectors.get(platform);
    if (!factory) {
      throw new Error(`Unknown or unregistered platform: "${platform}"`);
    }
    const runtimeConfig: SiteConfig = {
      ...config,
      platform: config.platform ?? platform,
    };
    return factory(runtimeConfig, credentials);
  }

  isRegistered(platform: string): boolean {
    return this.connectors.has(platform);
  }

  getRegisteredPlatforms(): string[] {
    return Array.from(this.connectors.keys());
  }
}

export const defaultRegistry = new ConnectorRegistry();

// Registered platform connectors. Connector implementations are stateless
// factories; credentials are decrypted by the service layer and passed in.
defaultRegistry.register(
  "WOOCOMMERCE",
  (config, credentials) => new WooCommerceConnector(config, credentials)
);

defaultRegistry.register(
  "GENERIC",
  (config, credentials) => new GenericConnector(config, credentials)
);

/** Build a GenericConnector with the site's webhook (URL + encrypted secret) when configured. */
export async function buildGenericConnectorWithWebhook(siteId: string): Promise<GenericConnector | null> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, baseUrl: true, platform: true, seoPlugin: true, rateLimitPerMin: true, concurrency: true, webhookUrl: true, webhookSecretEnc: true },
  });
  if (!site || site.platform !== "GENERIC") return null;
  const webhookSecret = site.webhookSecretEnc ? decrypt(site.webhookSecretEnc) : undefined;
  return new GenericConnector(
    {
      id: site.id,
      baseUrl: site.baseUrl,
      platform: "GENERIC",
      seoPlugin: site.seoPlugin ?? "NONE",
      rateLimitPerMin: site.rateLimitPerMin,
      concurrency: site.concurrency,
      webhookUrl: site.webhookUrl ?? undefined,
      webhookSecret,
    },
    {}
  );
}
