import { Prisma } from "@prisma/client";
import { encryptJson, decryptJson } from "../lib/crypto";
import { prisma } from "../lib/db";
import type { Site } from "@prisma/client";
import {
  woocommerceCredentialsSchema,
  wordpressCredentialsSchema,
  shopifyCredentialsSchema,
  genericCredentialsSchema,
  type WooCommerceCredentials,
  type WordPressCredentials,
  type ShopifyCredentials,
  type GenericCredentials,
} from "@siteseo/shared";

const CREDENTIAL_FIELDS_BY_PLATFORM: Record<string, string[]> = {
  WOOCOMMERCE: ["consumerKey", "consumerSecret", "wpUsername", "wpAppPassword"],
  WORDPRESS: ["appPassword"],
  SHOPIFY: ["accessToken"],
  GENERIC: [],
};

function getSchemaForPlatform(platform: string) {
  switch (platform) {
    case "WOOCOMMERCE":
      return woocommerceCredentialsSchema;
    case "WORDPRESS":
      return wordpressCredentialsSchema;
    case "SHOPIFY":
      return shopifyCredentialsSchema;
    case "GENERIC":
      return genericCredentialsSchema;
    default:
      throw new Error(`Unknown platform: ${platform}`);
  }
}

export function credentialStatus(site: Site): Record<string, boolean> {
  if (!site.encryptedCredentials) {
    const fields = CREDENTIAL_FIELDS_BY_PLATFORM[site.platform] ?? [];
    return Object.fromEntries(fields.map((f) => [f, false]));
  }

  let decrypted: Record<string, unknown>;
  try {
    decrypted = decryptJson<Record<string, unknown>>(site.encryptedCredentials);
  } catch {
    const fields = CREDENTIAL_FIELDS_BY_PLATFORM[site.platform] ?? [];
    return Object.fromEntries(fields.map((f) => [f, false]));
  }

  const fields = CREDENTIAL_FIELDS_BY_PLATFORM[site.platform] ?? [];
  return Object.fromEntries(
    fields.map((f) => [f, decrypted[f] !== undefined && decrypted[f] !== null && decrypted[f] !== ""])
  );
}

export interface SetCredentialsInput {
  siteId: string;
  credentials: Record<string, unknown>;
  platform: string;
}

export async function setCredentials(input: SetCredentialsInput): Promise<void> {
  const { siteId, credentials, platform } = input;

  const schema = getSchemaForPlatform(platform);
  schema.parse(credentials);

  const encrypted = encryptJson(credentials);

  await prisma.site.update({
    where: { id: siteId },
    data: { encryptedCredentials: encrypted },
  });
}

export async function getDecryptedCredentials(siteId: string): Promise<Record<string, unknown>> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, encryptedCredentials: true, platform: true },
  });

  if (!site) {
    throw new Error(`Site not found: ${siteId}`);
  }

  if (!site.encryptedCredentials) {
    throw new Error(`No credentials configured for site: ${siteId}`);
  }

  try {
    return decryptJson<Record<string, unknown>>(site.encryptedCredentials);
  } catch {
    throw new Error(`Failed to decrypt credentials for site: ${siteId}`);
  }
}

export async function mergeAndSetCredentials(
  siteId: string,
  platform: string,
  partialCredentials: Record<string, unknown>
): Promise<void> {
  const existing = await getDecryptedCredentials(siteId).catch(() => ({}));

  const merged: Record<string, unknown> = { ...existing };

  for (const [key, value] of Object.entries(partialCredentials)) {
    if (value === null || value === undefined) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }

  await setCredentials({ siteId, credentials: merged, platform });
}

export type SiteResponse = {
  id: string;
  workspaceId: string;
  name: string;
  baseUrl: string;
  platform: string;
  seoPlugin: string;
  rateLimitPerMin: number;
  concurrency: number;
  brandVoice: string | null;
  status: string;
  allowImageAltWrite: boolean;
  webhookUrl: string | null;
  credentialStatus: Record<string, boolean>;
  itemCount: number;
  itemCountByStatus: Record<string, number>;
  createdAt: string;
  updatedAt: string;
};

export function serializeSite(
  site: Site & {
    _count?: { items: number };
    items?: Array<{ status: string }>;
  },
  itemCountByStatus?: Record<string, number>
): SiteResponse {
  return {
    id: site.id,
    workspaceId: site.workspaceId,
    name: site.name,
    baseUrl: site.baseUrl,
    platform: site.platform,
    seoPlugin: site.seoPlugin,
    rateLimitPerMin: site.rateLimitPerMin,
    concurrency: site.concurrency,
    brandVoice: site.brandVoice,
    status: site.status,
    allowImageAltWrite: site.allowImageAltWrite ?? false,
    webhookUrl: site.webhookUrl ?? null,
    credentialStatus: credentialStatus(site),
    itemCount: site._count?.items ?? site.items?.length ?? 0,
    itemCountByStatus: itemCountByStatus ?? {},
    createdAt: site.createdAt.toISOString(),
    updatedAt: site.updatedAt.toISOString(),
  };
}
