import { Prisma } from "@prisma/client";
import { prisma } from "../lib/db";
import { defaultRegistry } from "../connectors/registry";
import { getDecryptedCredentials } from "./siteCredentials";
import type { SiteConfig, ConnectorCredentials } from "../connectors/types";
import { scrubRaw, MAX_RAW_SIZE } from "./import";

export interface SnapshotResult {
  snapshotId: string;
  isOriginal: boolean;
  truncated: boolean;
  rawSize: number;
  item: any;
}

export class SnapshotService {
  private item: NonNullable<Awaited<ReturnType<typeof prisma.item.findUnique>>>;
  private itemId: string;
  private site: NonNullable<Awaited<ReturnType<typeof prisma.site.findUnique>>>;
  private connector: any;
  private config: SiteConfig;
  private credentials: ConnectorCredentials;

  constructor(itemId: string, item: any, site: any, connector: any, credentials: ConnectorCredentials) {
    this.itemId = itemId;
    this.item = item;
    this.site = site;
    this.connector = connector;
    this.credentials = credentials;
    this.config = {
      id: site.id,
      baseUrl: site.baseUrl,
      rateLimitPerMin: site.rateLimitPerMin,
      concurrency: site.concurrency,
    };
  }

  static async build(itemId: string): Promise<SnapshotService> {
    const item = await prisma.item.findUnique({
      where: { id: itemId },
      select: {
        id: true, siteId: true, externalId: true, contentType: true, title: true,
        slug: true, url: true, imageUrl: true, status: true, lastProcessedAt: true,
      },
    });
    if (!item) {
      throw new Error(`Item not found: ${itemId}`);
    }

    const site = await prisma.site.findUnique({
      where: { id: item.siteId },
      select: {
        id: true, workspaceId: true, name: true, baseUrl: true, platform: true,
        rateLimitPerMin: true, concurrency: true, encryptedCredentials: true, status: true,
      },
    });
    if (!site) {
      throw new Error(`Site not found: ${item.siteId}`);
    }

    if (!defaultRegistry.isRegistered(site.platform)) {
      throw new Error(`Connector not implemented for platform "${site.platform}"`);
    }

    let credentials: ConnectorCredentials = {};
    if (site.encryptedCredentials) {
      credentials = (await getDecryptedCredentials(item.siteId)) as ConnectorCredentials;
    }

    const connector = defaultRegistry.build(site.platform, {
      id: site.id,
      baseUrl: site.baseUrl,
      rateLimitPerMin: site.rateLimitPerMin,
      concurrency: site.concurrency,
    }, credentials);

    return new SnapshotService(itemId, item, site, connector, credentials);
  }

  async fetchAndSnapshot(options: { refresh?: boolean } = {}): Promise<SnapshotResult> {
    const { refresh = false } = options;

    const canChangeStatus = this.item.status === "PENDING" || this.item.status === "FAILED";

    if (canChangeStatus) {
      await prisma.item.update({
        where: { id: this.itemId },
        data: { status: "FETCHING" },
      });
    }

    let itemData: any;
    let raw: any;
    try {
      const result = await this.connector.getItem(this.item.externalId);
      itemData = result.item;
      raw = result.raw;
    } catch (err) {
      if (canChangeStatus) {
        await prisma.item.update({
          where: { id: this.itemId },
          data: {
            status: "FAILED",
            lastError: err instanceof Error ? err.message : String(err),
          },
        });
      }
      throw err;
    }

    const scrubbedRaw = scrubRaw(raw);
    const rawJson = JSON.stringify(scrubbedRaw);
    const truncated = rawJson.length > MAX_RAW_SIZE;

    let storedRaw: unknown = scrubbedRaw;
    if (truncated) {
      let slice = rawJson.slice(0, MAX_RAW_SIZE);
      const lastComma = slice.lastIndexOf(",");
      const lastBrace = slice.lastIndexOf("}");
      const lastBracket = slice.lastIndexOf("]");
      const cut = Math.max(lastComma, lastBrace, lastBracket);
      if (cut > 0) {
        slice = slice.slice(0, cut + 1);
        if (slice.endsWith(",")) {
          slice = slice.slice(0, -1) + "}";
        }
      } else {
        slice = "{}";
      }
      try {
        storedRaw = JSON.parse(slice);
      } catch {
        storedRaw = {};
      }
    }

    const existingOriginal = await prisma.snapshot.findFirst({
      where: { itemId: this.itemId },
      orderBy: { capturedAt: "asc" },
    });

    let isOriginal = false;
    let snapshot: any;

    if (!existingOriginal || refresh) {
      snapshot = await prisma.snapshot.create({
        data: {
          itemId: this.itemId,
          normalized: itemData as unknown as Prisma.InputJsonValue,
          raw: storedRaw as unknown as Prisma.InputJsonValue,
          capturedAt: new Date(),
        },
      });
      isOriginal = !existingOriginal;
    } else {
      snapshot = existingOriginal;
    }

    await prisma.item.update({
      where: { id: this.itemId },
      data: {
        title: itemData.title ?? this.item.title,
        slug: itemData.slug ?? this.item.slug,
        url: itemData.url ?? this.item.url,
        imageUrl: itemData.images?.[0]?.url ?? this.item.imageUrl,
        lastProcessedAt: new Date(),
        status: canChangeStatus ? "PENDING" : this.item.status,
      },
    });

    return {
      snapshotId: snapshot.id,
      isOriginal,
      truncated,
      rawSize: rawJson.length,
      item: await prisma.item.findUnique({ where: { id: this.itemId } }),
    };
  }

  async getOriginalSnapshot(): Promise<any> {
    return prisma.snapshot.findFirst({
      where: { itemId: this.itemId },
      orderBy: { capturedAt: "asc" },
    });
  }
}

export async function fetchAndSnapshot(itemId: string, options?: { refresh?: boolean }): Promise<SnapshotResult> {
  const service = await SnapshotService.build(itemId);
  return service.fetchAndSnapshot(options);
}
