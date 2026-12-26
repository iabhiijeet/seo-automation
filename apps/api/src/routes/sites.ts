import { Prisma } from "@prisma/client";
import { Request, Response } from "express";
import { z } from "zod";
import { encryptJson } from "../lib/crypto";
import { prisma } from "../lib/db";
import {
  getDecryptedCredentials,
  mergeAndSetCredentials,
  serializeSite,
} from "../services/siteCredentials";
import { defaultRegistry } from "../connectors/registry";
import type { SiteConfig, ConnectorCredentials } from "../connectors/types";
import {
  woocommerceCredentialsSchema,
  wordpressCredentialsSchema,
  shopifyCredentialsSchema,
  genericCredentialsSchema,
} from "../shared";

const siteCreateSchema = z.object({
  name: z.string().min(1, "name is required").max(100, "name must be at most 100 characters"),
  baseUrl: z.string().url("baseUrl must be a valid URL"),
  platform: z.enum(["WOOCOMMERCE", "WORDPRESS", "SHOPIFY", "GENERIC"]),
  seoPlugin: z.enum(["RANKMATH", "YOAST", "NATIVE", "NONE"]).optional(),
  rateLimitPerMin: z
    .number()
    .int()
    .min(1, "rateLimitPerMin must be at least 1")
    .max(600, "rateLimitPerMin must be at most 600")
    .optional(),
  concurrency: z
    .number()
    .int()
    .min(1, "concurrency must be at least 1")
    .max(10, "concurrency must be at most 10")
    .optional(),
  brandVoice: z.string().max(2000, "brandVoice must be at most 2000 characters").optional().nullable(),
  status: z.enum(["ACTIVE", "PAUSED", "ERROR"]).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  allowImageAltWrite: z.boolean().optional(),
  webhookUrl: z.string().url("webhookUrl must be a valid URL").nullable().optional(),
  webhookSecret: z.string().max(256, "webhookSecret is too long").nullable().optional(),
  linkCleaningRules: z.record(z.string(), z.unknown()).nullable().optional(),
});

const siteUpdateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  baseUrl: z.string().url().optional(),
  seoPlugin: z.enum(["RANKMATH", "YOAST", "NATIVE", "NONE"]).optional(),
  rateLimitPerMin: z.number().int().min(1).max(600).optional(),
  concurrency: z.number().int().min(1).max(10).optional(),
  brandVoice: z.string().max(2000).optional().nullable(),
  status: z.enum(["ACTIVE", "PAUSED", "ERROR"]).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  allowImageAltWrite: z.boolean().optional(),
  webhookUrl: z.string().url("webhookUrl must be a valid URL").nullable().optional(),
  webhookSecret: z.string().max(256, "webhookSecret is too long").nullable().optional(),
  linkCleaningRules: z.record(z.string(), z.unknown()).nullable().optional(),
});

const DEFAULT_SEO_PLUGIN_BY_PLATFORM: Record<string, string> = {
  WOOCOMMERCE: "RANKMATH",
  WORDPRESS: "YOAST",
  SHOPIFY: "NATIVE",
  GENERIC: "NONE",
};

// In-memory rate limiter for /api/sites/:id/test: key = siteId, 6 per minute
interface TestRateLimitEntry {
  count: number;
  firstAttempt: number;
}
const testRateLimitMap = new Map<string, TestRateLimitEntry>();
const TEST_RATE_LIMIT_MAX = 6;
const TEST_RATE_LIMIT_WINDOW_MS = 60 * 1000;

function checkTestRateLimit(siteId: string): { allowed: boolean; resetAt: number } {
  const now = Date.now();
  const entry = testRateLimitMap.get(siteId);

  if (!entry || now - entry.firstAttempt > TEST_RATE_LIMIT_WINDOW_MS) {
    testRateLimitMap.set(siteId, { count: 1, firstAttempt: now });
    return { allowed: true, resetAt: now + TEST_RATE_LIMIT_WINDOW_MS };
  }

  if (entry.count >= TEST_RATE_LIMIT_MAX) {
    return { allowed: false, resetAt: entry.firstAttempt + TEST_RATE_LIMIT_WINDOW_MS };
  }

  entry.count++;
  return { allowed: true, resetAt: entry.firstAttempt + TEST_RATE_LIMIT_WINDOW_MS };
}

function normalizeBaseUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("Invalid baseUrl");
  }

  const isLocalhost =
    u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "::1";
  if (u.protocol !== "https:" && !isLocalhost) {
    throw new Error("baseUrl must use https unless it is localhost");
  }

  if (u.username || u.password) {
    throw new Error("baseUrl must not contain credentials");
  }

  // Reject URLs with a path (must be just origin, no path, no query)
  if (u.pathname !== "/" && u.pathname !== "") {
    throw new Error("baseUrl must not contain a path");
  }

  // Normalize: remove trailing slash
  return u.origin;
}

function defaultSeoPlugin(platform: string): string {
  return DEFAULT_SEO_PLUGIN_BY_PLATFORM[platform] ?? "NONE";
}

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

async function writeAuditLog(
  workspaceId: string | null,
  userId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> | null,
  _ip: string | undefined
) {
  await prisma.auditLog.create({
    data: {
      workspaceId,
      userId,
      action,
      entityType,
      entityId,
      details: details ? (details as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
  });
}

const siteSelect = {
  id: true,
  workspaceId: true,
  name: true,
  baseUrl: true,
  platform: true,
  seoPlugin: true,
  rateLimitPerMin: true,
  concurrency: true,
  brandVoice: true,
  status: true,
  allowImageAltWrite: true,
  webhookUrl: true,
  linkCleaningRules: true,
  encryptedCredentials: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function createSiteHandler(req: Request, res: Response) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const parseResult = siteCreateSchema.safeParse(req.body);
  if (!parseResult.success) {
    return res.status(400).json({
      error: "Invalid request",
      issues: parseResult.error.flatten().fieldErrors,
    });
  }

  const { name, baseUrl, platform, seoPlugin, rateLimitPerMin, concurrency, brandVoice, status, credentials, allowImageAltWrite, webhookUrl, webhookSecret, linkCleaningRules } =
    parseResult.data;

  let normalizedBaseUrl: string;
  try {
    normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }

  if (platform !== "GENERIC" && !defaultRegistry.isRegistered(platform)) {
    return res.status(400).json({
      error: `Connector not implemented yet for platform "${platform}"`,
    });
  }

  if (credentials && Object.keys(credentials).length > 0) {
    try {
      getSchemaForPlatform(platform).parse(credentials);
    } catch (err) {
      return res.status(400).json({
        error: "Invalid credentials",
        issues: (err as z.ZodError).flatten().fieldErrors,
      });
    }
  }

  const existing = await prisma.site.findFirst({
    where: { workspaceId: user.workspaceId, baseUrl: normalizedBaseUrl },
  });
  if (existing) {
    return res.status(409).json({
      error: "A site with this baseUrl already exists in your workspace",
    });
  }

  let encryptedCredentials: string | null = null;
  if (credentials && Object.keys(credentials).length > 0) {
    encryptedCredentials = encryptJson(credentials);
  }

  const site = await prisma.site.create({
    data: {
      workspaceId: user.workspaceId,
      name,
      baseUrl: normalizedBaseUrl,
      platform,
      seoPlugin: (seoPlugin ?? defaultSeoPlugin(platform)) as any,
      rateLimitPerMin: rateLimitPerMin ?? 30,
      concurrency: concurrency ?? 2,
      brandVoice: brandVoice ?? null,
      status: status ?? "ACTIVE",
      encryptedCredentials,
      allowImageAltWrite: allowImageAltWrite ?? false,
      webhookUrl: webhookUrl ?? null,
      linkCleaningRules: (linkCleaningRules ?? null) as any,
      ...(webhookSecret ? { webhookSecretEnc: encryptJson(webhookSecret) } : {}),
    },
    select: siteSelect,
  });

  await writeAuditLog(
    user.workspaceId,
    user.id,
    "site.created",
    "Site",
    site.id,
    { name, platform, baseUrl: normalizedBaseUrl },
    req.ip
  );

  return res.status(201).json(serializeSite(site as any));
}

export async function listSitesHandler(req: Request, res: Response) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const sites = await prisma.site.findMany({
    where: { workspaceId: user.workspaceId },
    select: {
      ...siteSelect,
      _count: { select: { items: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  const itemCounts = await prisma.item.groupBy({
    by: ["siteId", "status"],
    where: { siteId: { in: sites.map((s) => s.id) } },
    _count: { id: true },
  });

  const itemCountBySite: Record<string, Record<string, number>> = {};
  for (const entry of itemCounts) {
    if (!itemCountBySite[entry.siteId]) {
      itemCountBySite[entry.siteId] = {};
    }
    itemCountBySite[entry.siteId][entry.status] = entry._count.id;
  }

  const results = sites.map((site) => {
    const siteWithCount = site as any;
    return serializeSite(siteWithCount, itemCountBySite[site.id]);
  });

  return res.json({ sites: results });
}

export async function getSiteHandler(req: Request, res: Response) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const { id } = req.params;

  // Rate limit: 6 per minute per site
  const testRateLimit = checkTestRateLimit(id);
  if (!testRateLimit.allowed) {
    return res.status(429).json({
      error: "Too many test requests. Please try again later.",
      retryAfter: Math.ceil((testRateLimit.resetAt - Date.now()) / 1000),
    });
  }

  const site = await prisma.site.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: siteSelect,
  });

  if (!site) {
    return res.status(404).json({ error: "Site not found" });
  }

  return res.json(serializeSite(site as any));
}

export async function updateSiteHandler(req: Request, res: Response) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { id } = req.params;
  const parseResult = siteUpdateSchema.safeParse(req.body);
  if (!parseResult.success) {
    return res.status(400).json({
      error: "Invalid request",
      issues: parseResult.error.flatten().fieldErrors,
    });
  }

  const { name, baseUrl, seoPlugin, rateLimitPerMin, concurrency, brandVoice, status, credentials, allowImageAltWrite, webhookUrl, webhookSecret, linkCleaningRules } =
    parseResult.data;

  const existing = await prisma.site.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: { id: true, name: true, baseUrl: true, platform: true, seoPlugin: true, status: true, allowImageAltWrite: true, webhookUrl: true, webhookSecretEnc: true, encryptedCredentials: true },
  });
  if (!existing) {
    return res.status(404).json({ error: "Site not found" });
  }

  const changedFields: string[] = [];
  const updateData: Record<string, unknown> = {};

  if (name !== undefined && name !== existing.name) {
    changedFields.push("name");
    updateData.name = name;
  }
  if (baseUrl !== undefined) {
    let normalized: string;
    try {
      normalized = normalizeBaseUrl(baseUrl);
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }
    if (normalized !== existing.baseUrl) {
      const dup = await prisma.site.findFirst({
        where: {
          workspaceId: user.workspaceId,
          baseUrl: normalized,
          id: { not: id },
        },
      });
      if (dup) {
        return res.status(409).json({
          error: "A site with this baseUrl already exists in your workspace",
        });
      }
      changedFields.push("baseUrl");
      updateData.baseUrl = normalized;
    }
  }
  if (seoPlugin !== undefined && seoPlugin !== existing.seoPlugin) {
    changedFields.push("seoPlugin");
    updateData.seoPlugin = seoPlugin;
  }
  if (rateLimitPerMin !== undefined) {
    changedFields.push("rateLimitPerMin");
    updateData.rateLimitPerMin = rateLimitPerMin;
  }
  if (concurrency !== undefined) {
    changedFields.push("concurrency");
    updateData.concurrency = concurrency;
  }
  if (brandVoice !== undefined) {
    changedFields.push("brandVoice");
    updateData.brandVoice = brandVoice;
  }
  if (status !== undefined && status !== existing.status) {
    changedFields.push("status");
    updateData.status = status;
  }
  if (allowImageAltWrite !== undefined && allowImageAltWrite !== existing.allowImageAltWrite) {
    changedFields.push("allowImageAltWrite");
    updateData.allowImageAltWrite = allowImageAltWrite;
  }
  if (webhookUrl !== undefined && webhookUrl !== existing.webhookUrl) {
    changedFields.push("webhookUrl");
    updateData.webhookUrl = webhookUrl;
  }
  if (webhookSecret !== undefined) {
    changedFields.push("webhookSecret");
    updateData.webhookSecretEnc = webhookSecret ? encryptJson(webhookSecret) : null;
  }
  if (linkCleaningRules !== undefined) {
    changedFields.push("linkCleaningRules");
    updateData.linkCleaningRules = linkCleaningRules;
  }

  if (credentials !== undefined) {
    if (Object.keys(credentials).length > 0) {
      try {
        await mergeAndSetCredentials(id, existing.platform, credentials as Record<string, unknown>);
      } catch (err) {
        return res.status(400).json({
          error: "Invalid credentials",
          issues: (err as z.ZodError).flatten().fieldErrors,
        });
      }
    } else {
      await prisma.site.update({
        where: { id },
        data: { encryptedCredentials: null },
      });
    }
    changedFields.push("credentials");
  }

  if (Object.keys(updateData).length > 0) {
    await prisma.site.update({ where: { id }, data: updateData });
  }

  await writeAuditLog(
    user.workspaceId,
    user.id,
    "site.updated",
    "Site",
    id,
    { changedFields },
    req.ip
  );

  const updated = await prisma.site.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: siteSelect,
  });

  if (!updated) {
    return res.status(404).json({ error: "Site not found" });
  }

  return res.json(serializeSite(updated as any));
}

export async function deleteSiteHandler(req: Request, res: Response) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { id } = req.params;

  const site = await prisma.site.findFirst({
    where: { id, workspaceId: user.workspaceId },
    include: { _count: { select: { items: true } } },
  }) as any;
  if (!site) {
    return res.status(404).json({ error: "Site not found" });
  }

  const itemCount = (site as any)._count?.items ?? 0;
  if (itemCount > 0) {
    return res.status(409).json({
      error: "Cannot delete site with existing items. Pause the site instead.",
    });
  }

  await prisma.site.delete({ where: { id } });

  await writeAuditLog(
    user.workspaceId,
    user.id,
    "site.deleted",
    "Site",
    id,
    { name: site.name },
    req.ip
  );

  return res.json({ ok: true });
}

interface TestConnectionResult {
  ok: boolean;
  status: "ACTIVE" | "ERROR";
  capabilities?: { read: boolean; write: boolean; seo: boolean; imageAlt: boolean };
  writableFields?: readonly string[];
  error?: string;
}

export async function testSiteConnectionHandler(req: Request, res: Response) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { id } = req.params;

  // Rate limit: 6 per minute per site
  const testRateLimit = checkTestRateLimit(id);
  if (!testRateLimit.allowed) {
    return res.status(429).json({
      error: "Too many test requests. Please try again later.",
      retryAfter: Math.ceil((testRateLimit.resetAt - Date.now()) / 1000),
    });
  }

  const site = await prisma.site.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: {
      id: true,
      name: true,
      baseUrl: true,
      platform: true,
      seoPlugin: true,
      rateLimitPerMin: true,
      concurrency: true,
      encryptedCredentials: true,
      status: true,
    },
  });
  if (!site) {
    return res.status(404).json({ error: "Site not found" });
  }

  if (!site.encryptedCredentials) {
    return res.status(400).json({ error: "No credentials configured for this site" });
  }

  if (!defaultRegistry.isRegistered(site.platform)) {
    return res.status(400).json({
      error: `Connector not implemented yet for platform "${site.platform}"`,
    });
  }

  let credentials: ConnectorCredentials;
  try {
    credentials = (await getDecryptedCredentials(site.id)) as ConnectorCredentials;
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }

  const config: SiteConfig = {
    id: site.id,
    baseUrl: site.baseUrl,
    rateLimitPerMin: site.rateLimitPerMin,
    concurrency: site.concurrency,
    seoPlugin: site.seoPlugin,
  };

  let connector;
  try {
    connector = defaultRegistry.build(site.platform, config, credentials);
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }

  let result: TestConnectionResult;
  let capabilitiesDetail: Array<{ name: string; status: string; detail: string }>;
  try {
    const ok = await connector.testConnection();
    capabilitiesDetail = connector.getCapabilityDetails
      ? connector.getCapabilityDetails()
      : (["read", "write", "seo", "imageAlt"] as const).map((name) => ({
          name,
          status: connector.capabilities[name] ? "ok" : "unverified",
          detail: connector.capabilities[name]
            ? "Supported and verified."
            : `Capability "${name}" not verified.`,
        }));
    const capsFromDetail: Record<string, boolean> = {};
    for (const d of capabilitiesDetail) capsFromDetail[d.name] = d.status === "ok";
    result = {
      ok,
      status: ok ? "ACTIVE" : "ERROR",
      capabilities: capsFromDetail as TestConnectionResult["capabilities"],
      writableFields: connector.writableFields,
    };
  } catch (_err) {
    result = {
      ok: false,
      status: "ERROR",
      error: "Connection test failed",
    };
    capabilitiesDetail = (["read", "write", "seo", "imageAlt"] as const).map((name) => ({
      name,
      status: "failed",
      detail: "Connection test failed",
    }));
  }

  await prisma.site.update({
    where: { id },
    data: { status: result.status },
  });

  await writeAuditLog(
    user.workspaceId,
    user.id,
    "site.tested",
    "Site",
    id,
    { status: result.status, ok: result.ok },
    req.ip
  );

  return res.json({
    siteId: site.id,
    platform: site.platform,
    status: result.status,
    ok: result.ok,
    capabilities: result.capabilities,
    capabilitiesDetail,
    writableFields: result.writableFields,
    ...(result.error && { error: result.error }),
  });
}
