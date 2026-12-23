import type { ResolveResult } from "../types";
import type {
  Capabilities,
  ImageRef,
  ItemPatch,
  ItemRef,
  NormalizedItem,
} from "@siteseo/shared";
import { BaseConnector } from "../base";
import type { SiteConfig, ConnectorCredentials } from "../types";

export interface FakeConnectorOptions {
  items?: Map<string, NormalizedItem>;
  itemStatus?: Record<string, string>;
  ambiguousExternalId?: string;
  failOnExternalId?: string;
  failOnTestConnection?: boolean;
  failOnGetItem?: string;
  failOnUpdateItem?: string;
  failOnUpdateImageAlt?: string;
  failOnListItems?: boolean;
  dryRun?: boolean;
  updateCalls?: Array<{ externalId: string; patch: ItemPatch }>;
  updateImageAltCalls?: Array<{ imageRef: ImageRef; alt: string }>;
  totals?: Record<string, number>;
  listItemsCalls?: Array<{ cursor?: string | undefined; pageSize?: number | undefined }>;
}

export class FakeConnector extends BaseConnector {
  items: Map<string, NormalizedItem>;
  private readonly itemStatus?: Record<string, string>;
  private readonly ambiguousExternalId?: string;
  private readonly failOnExternalId?: string;
  private readonly failOnTestConnection: boolean;
  private readonly failOnGetItem?: string;
  private failOnUpdateItem?: string;
  private readonly failOnUpdateImageAlt?: string;
  private readonly failOnListItems?: boolean;
  readonly updateCalls: Array<{ externalId: string; patch: ItemPatch }>;
  readonly updateImageAltCalls: Array<{ imageRef: ImageRef; alt: string }>;
  readonly totals: Record<string, number>;
  readonly listItemsCalls: Array<{ cursor?: string | undefined; pageSize?: number | undefined }>;
  readonly isFake = true;

  constructor(
    config: SiteConfig,
    credentials: ConnectorCredentials,
    options: FakeConnectorOptions = {}
  ) {
    super(config, credentials, { dryRun: options.dryRun });
    this.capabilityEvidence = {
      read: { status: "ok", detail: "Fake connector read check succeeded." },
      write: { status: "unverified", detail: "Not verified: testConnection performs read-only checks; write is verified on the first successful write." },
      seo: { status: "ok", detail: "Fake connector SEO adapter active." },
      imageAlt: { status: "unverified", detail: "Not verified: no live WordPress users/me 200 check during this connection test (fake)." },
    };
    this.items = options.items ?? new Map();
    this.itemStatus = options.itemStatus;
    this.ambiguousExternalId = options.ambiguousExternalId;
    this.failOnExternalId = options.failOnExternalId;
    this.failOnTestConnection = options.failOnTestConnection ?? false;
    this.failOnGetItem = options.failOnGetItem;
    this.failOnUpdateItem = options.failOnUpdateItem;
    this.failOnUpdateImageAlt = options.failOnUpdateImageAlt;
    this.failOnListItems = options.failOnListItems ?? false;
    this.updateCalls = options.updateCalls ?? [];
    this.updateImageAltCalls = options.updateImageAltCalls ?? [];
    this.totals = options.totals ?? {};
    this.listItemsCalls = options.listItemsCalls ?? [];
  }

  protected getDefaultCapabilities(): Capabilities {
    return { read: true, write: true, seo: true, imageAlt: true };
  }

  protected getDefaultWritableFields(): readonly string[] {
    return ["descriptionHtml", "shortDescription", "seoTitle", "seoDescription", "imageAlt"];
  }

  protected async doTestConnection(): Promise<boolean> {
    if (this.failOnTestConnection) return false;
    return true;
  }

  protected async doListItems(
    cursor?: string,
    pageSize = 10
  ): Promise<{ items: ItemRef[]; nextCursor?: string }> {
    this.listItemsCalls.push({ cursor, pageSize });
    if (this.failOnListItems) {
      throw new Error("List items failed");
    }
    const all = Array.from(this.items.values());
    const start = cursor ? Number(cursor) : 0;
    const end = start + pageSize;
    const page = all.slice(start, end);
    return {
      items: page.map((item) => ({
        externalId: item.externalId,
        title: item.title,
        slug: item.slug,
        url: item.url,
        imageUrl: item.images[0]?.url ?? "",
      })),
      nextCursor: end < all.length ? String(end) : undefined,
    };
  }

  getTotals(): Record<string, number> {
    return { ...this.totals };
  }

  protected async doGetItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }> {
    if (this.failOnGetItem === externalId) {
      throw new Error("Not found");
    }
    const item = this.items.get(externalId);
    if (!item) {
      throw new Error("Not found");
    }
    return { item, raw: { externalId, source: "fake" } };
  }

  protected async doResolveItem(
    urlOrSlugOrId: string
  ): Promise<ResolveResult> {
    for (const item of this.items.values()) {
      if (item.externalId === urlOrSlugOrId || item.slug === urlOrSlugOrId || item.url === urlOrSlugOrId) {
        if (this.ambiguousExternalId && item.externalId === this.ambiguousExternalId) {
          return { kind: "ambiguous", reason: "Multiple items match the reference" };
        }
        return {
          externalId: item.externalId,
          title: item.title,
          slug: item.slug,
          url: item.url,
          imageUrl: item.images[0]?.url ?? "",
          status: this.itemStatus?.[item.externalId],
        };
      }
    }
    return { kind: "notFound", reason: "Item not found" };
  }

  async isInternalItemUrl(url: string): Promise<boolean> {
    return super.isInternalItemUrl(url);
  }

  protected async doUpdateItem(externalId: string, patch: ItemPatch): Promise<void> {
    if (this.failOnUpdateItem === externalId) {
      throw new Error("Update failed");
    }
    this.updateCalls.push({ externalId, patch });
    const item = this.items.get(externalId);
    if (item) {
      if (patch.descriptionHtml !== undefined) item.descriptionHtml = patch.descriptionHtml as string;
      if (patch.shortDescription !== undefined) item.shortDescription = patch.shortDescription as string;
      if (patch.seoTitle !== undefined) item.seo.title = patch.seoTitle as string;
      if (patch.seoDescription !== undefined) item.seo.description = patch.seoDescription as string;
      if (patch.imageAlt !== undefined) {
        for (const img of item.images) {
          img.alt = patch.imageAlt as string;
        }
      }
      this.items.set(externalId, item);
    }
    this.capabilityEvidence.write = {
      status: "ok",
      detail: "Verified: a fake product write succeeded on this connection.",
    };
  }

  protected doGetMainImage(item: NormalizedItem): ImageRef | null {
    const img = item.images[0];
    if (!img) return null;
    return { ref: img.ref, url: img.url, alt: img.alt };
  }

  protected async doUpdateImageAlt(imageRef: ImageRef, alt: string): Promise<void> {
    if (this.failOnUpdateImageAlt === imageRef.ref) {
      throw new Error("Alt update failed");
    }
    this.updateImageAltCalls.push({ imageRef, alt });
    this.capabilityEvidence.imageAlt = {
      status: "ok",
      detail: "Verified: a fake image alt-text write succeeded on this connection.",
    };
  }

  testAssertWritable(patch: ItemPatch): void {
    this.assertWritable(patch);
  }

  setFailOnUpdateItem(externalId: string | undefined): void {
    this.failOnUpdateItem = externalId;
  }
}
