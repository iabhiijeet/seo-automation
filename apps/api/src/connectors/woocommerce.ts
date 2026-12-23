import type {
  Capabilities,
  ImageRef,
  ItemPatch,
  ItemRef,
  NormalizedItem,
  SeoAdapter,
} from "@siteseo/shared";
import { BaseConnector } from "./base";
import type { ConnectorCredentials, ListItemsOptions, SiteConfig } from "./types";
import {
  AuthError,
  ConnectorError,
  NotFoundError,
  TransientError,
  ValidationError,
} from "./errors";
import { createSeoAdapter } from "./seo/rank-math";

export interface WooCommerceConnectorOptions {
  fetchFn?: typeof fetch;
  dryRun?: boolean;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  seoAdapter?: SeoAdapter;
}

interface WooImage {
  id?: number | string;
  src?: string;
  alt?: string;
  position?: number;
}

function metaArrayToMap(meta: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!Array.isArray(meta)) return out;
  for (const entry of meta) {
    if (entry && typeof entry === "object" && typeof (entry as any).key === "string") {
      out[(entry as any).key] = (entry as any).value;
    }
  }
  return out;
}

function safeString(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function mainImageFromProduct(product: any): WooImage | null {
  const images: WooImage[] = Array.isArray(product?.images) ? product.images : [];
  if (images.length === 0) return null;
  const sorted = [...images].sort((a, b) => {
    const ap = typeof a.position === "number" ? a.position : Number.MAX_SAFE_INTEGER;
    const bp = typeof b.position === "number" ? b.position : Number.MAX_SAFE_INTEGER;
    return ap - bp;
  });
  return sorted[0] ?? null;
}

/**
 * WooCommerce REST API v3 connector with a Rank Math SEO adapter.
 *
 * Authentication:
 * - WooCommerce endpoints (`/wp-json/wc/v3/...`) use consumer key/secret Basic auth.
 * - WordPress media endpoints (`/wp-json/wp/v2/...`) use the application password
 *   Basic auth (wpUsername + wpAppPassword).
 *
 * The connector never writes slug, price, stock, SKU, images or categories.
 * Only the allow-listed fields passed to `assertWritable()` are sent.
 */
export class WooCommerceConnector extends BaseConnector {
  readonly platform = "WOOCOMMERCE";
  private readonly seoAdapter: SeoAdapter | null;

  constructor(
    config: SiteConfig,
    credentials: ConnectorCredentials,
    options: WooCommerceConnectorOptions = {}
  ) {
    super(config, credentials, {
      fetchFn: options.fetchFn,
      dryRun: options.dryRun,
      maxAttempts: options.maxAttempts,
      baseDelayMs: options.baseDelayMs,
      maxDelayMs: options.maxDelayMs,
    });

    const plugin = (config.seoPlugin ?? "RANKMATH").toUpperCase();
    this.seoAdapter =
      options.seoAdapter ?? (plugin === "RANKMATH" ? createSeoAdapter(plugin) : null);
  }

  protected getDefaultCapabilities(): Capabilities {
    const seoPlugin = (this.config.seoPlugin ?? "RANKMATH").toUpperCase();
    return {
      read: true,
      write: true,
      seo: seoPlugin === "RANKMATH",
      // Image alt-text writes require a WordPress application password and are
      // only reported as available after live users/me + media GET checks pass.
      imageAlt: false,
    };
  }

  protected getDefaultWritableFields(): readonly string[] {
    const fields: string[] = ["descriptionHtml", "shortDescription"];
    const seoPlugin = (this.config.seoPlugin ?? "RANKMATH").toUpperCase();
    if (seoPlugin === "RANKMATH") {
      fields.push("seoTitle", "seoDescription");
    }
    if (this.hasWpCredentials()) {
      fields.push("imageAlt");
    }
    return fields;
  }

  private root(): string {
    return this.config.baseUrl.replace(/\/+$/, "");
  }

  private wcAuthHeader(): string {
    const key = this.credentials.consumerKey;
    const secret = this.credentials.consumerSecret;
    if (!key || !secret) {
      throw new AuthError("WooCommerce consumer credentials are not configured");
    }
    return `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}`;
  }

  private hasWpCredentials(): boolean {
    return Boolean(this.credentials.wpUsername && this.credentials.wpAppPassword);
  }

  private wpAuthHeader(): string {
    const username = this.credentials.wpUsername;
    const password = this.credentials.wpAppPassword;
    if (!username || !password) {
      throw new AuthError("WordPress application password is not configured");
    }
    return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  }

  private wcHeaders(): Record<string, string> {
    return {
      Authorization: this.wcAuthHeader(),
      Accept: "application/json",
    };
  }

  private wpHeaders(): Record<string, string> {
    return {
      Authorization: this.wpAuthHeader(),
      Accept: "application/json",
    };
  }

  private parseJson<T>(body: string): T {
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new TransientError("Invalid JSON response from upstream site");
    }
  }

  private async wcRequest(
    path: string,
    options: { method?: string; body?: unknown } = {}
  ) {
    return this.request({
      url: `${this.root()}${path}`,
      method: options.method ?? "GET",
      headers: this.wcHeaders(),
      body: options.body,
    });
  }

  private async wpRequest(
    path: string,
    options: { method?: string; body?: unknown } = {}
  ) {
    return this.request({
      url: `${this.root()}${path}`,
      method: options.method ?? "GET",
      headers: this.wpHeaders(),
      body: options.body,
    });
  }

  protected async doTestConnection(): Promise<boolean> {
    // Never inherit a previous check's evidence. testConnection is read-only,
    // so write MUST remain unverified until an actual write succeeds.
    this.capabilities.imageAlt = false;
    this.capabilityEvidence = {
      read: { status: "unverified", detail: "Not verified: WooCommerce products GET did not succeed." },
      write: { status: "unverified", detail: "Not verified: testConnection performs read-only checks; write is verified on the first successful write." },
      seo: { status: "skipped", detail: "No Rank Math SEO adapter configured for this site." },
      imageAlt: { status: "skipped", detail: "WordPress application password is not configured." },
    };

    try {
      const productsRes = await this.wcRequest("/wp-json/wc/v3/products?per_page=1");
      let products: any[] = [];
      try {
        const parsed = JSON.parse(productsRes.body);
        products = Array.isArray(parsed) ? parsed : [];
      } catch {
        return false;
      }

      this.capabilities.read = true;
      this.capabilityEvidence.read = {
        status: "ok",
        detail: "Verified: live GET /wp-json/wc/v3/products?per_page=1 succeeded.",
      };
      if (this.seoAdapter) {
        this.capabilities.seo = true;
        this.capabilityEvidence.seo = {
          status: "ok",
          detail: "Rank Math SEO adapter active (read from product meta).",
        };
      }

      if (this.hasWpCredentials()) {
        const wpCheck = await this.checkWpMediaAccess(products);
        this.capabilities.imageAlt = wpCheck.ok;
        this.capabilityEvidence.imageAlt = wpCheck.ok
          ? {
              status: "ok",
              detail: "Verified: live GET /wp-json/wp/v2/users/me with Application Password returned 200 and media is readable.",
            }
          : { status: "unverified", detail: wpCheck.reason };
      }
      return true;
    } catch (err) {
      this.capabilities.imageAlt = false;
      this.capabilityEvidence.imageAlt = {
        status: "failed",
        detail: "Not verified: WooCommerce connection check failed.",
      };
      if (err instanceof ConnectorError) return false;
      throw err;
    }
  }

  /**
   * Read-only checks for image alt editing:
   * 1. A live GET of /wp-json/wp/v2/users/me with the Application Password
   *    must return HTTP 200.
   * 2. The media endpoint must be readable (main product image, or media list).
   *
   * Passing GET checks does NOT verify write support.
   */
  private async checkWpMediaAccess(
    products: any[]
  ): Promise<{ ok: boolean; reason: string }> {
    let usersMe: Awaited<ReturnType<typeof this.wpRequest>>;
    try {
      usersMe = await this.wpRequest("/wp-json/wp/v2/users/me");
    } catch (err) {
      return {
        ok: false,
        reason: `Not verified: GET /wp-json/wp/v2/users/me with Application Password failed (${err instanceof Error ? err.message : String(err)}).`,
      };
    }
    if (usersMe.status !== 200) {
      return {
        ok: false,
        reason: `Not verified: GET /wp-json/wp/v2/users/me with Application Password returned ${usersMe.status}, expected 200.`,
      };
    }

    try {
      const mainImage = products.length > 0 ? mainImageFromProduct(products[0]) : null;
      const imageId = mainImage?.id;
      if (imageId !== undefined && imageId !== null && String(imageId) !== "") {
        await this.wpRequest(`/wp-json/wp/v2/media/${encodeURIComponent(String(imageId))}`);
      } else {
        await this.wpRequest("/wp-json/wp/v2/media?per_page=1");
      }
      return { ok: true, reason: "" };
    } catch (err) {
      return {
        ok: false,
        reason: `Not verified: WordPress media GET failed (${err instanceof Error ? err.message : String(err)}).`,
      };
    }
  }

  protected async doListItems(
    cursor?: string,
    pageSize = 100,
    options?: ListItemsOptions
  ): Promise<{ items: ItemRef[]; nextCursor?: string }> {
    const perPage = Math.min(Math.max(Math.trunc(pageSize) || 100, 1), 100);
    const page = cursor && /^\d+$/.test(cursor) ? Math.max(Number.parseInt(cursor, 10), 1) : 1;

    const params = new URLSearchParams({
      per_page: String(perPage),
      page: String(page),
    });
    if (options?.status) {
      params.set("status", options.status);
    }

    const res = await this.wcRequest(`/wp-json/wc/v3/products?${params.toString()}`);
    const parsed = this.parseJson<unknown>(res.body);
    if (!Array.isArray(parsed)) {
      throw new TransientError("Unexpected WooCommerce products response");
    }

    const items = parsed.map((product) => this.toItemRef(product as any));

    const totalPagesHeader = res.headers["x-wp-totalpages"];
    const totalPages = totalPagesHeader ? Number.parseInt(totalPagesHeader, 10) : Number.NaN;
    let nextCursor: string | undefined;
    if (Number.isFinite(totalPages)) {
      if (page < totalPages) nextCursor = String(page + 1);
    } else if (items.length === perPage) {
      nextCursor = String(page + 1);
    }

    return { items, nextCursor };
  }

  async getTotals(): Promise<Record<string, number>> {
    const statuses = ["publish", "draft", "private", "pending"];
    const out: Record<string, number> = {};
    for (const status of statuses) {
      const res = await this.wcRequest(
        `/wp-json/wc/v3/products?per_page=1&status=${encodeURIComponent(status)}`
      );
      const header = res.headers["x-wp-total"];
      const total = header ? Number.parseInt(header, 10) : Number.NaN;
      out[status] = Number.isFinite(total) ? total : 0;
    }
    return out;
  }

  protected async doGetItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }> {
    const res = await this.wcRequest(
      `/wp-json/wc/v3/products/${encodeURIComponent(externalId)}`
    );
    const raw = this.parseJson<Record<string, unknown>>(res.body);
    return { item: this.normalizeProduct(raw), raw };
  }

  protected async doResolveItem(
    urlOrSlugOrId: string
  ): Promise<ItemRef | { kind: "notFound"; reason: string }> {
    const value = urlOrSlugOrId.trim();
    if (!value) return { kind: "notFound", reason: "Empty item reference" };

    let candidateId: string | null = null;
    let slug: string | null = null;

    if (/^\d+$/.test(value)) {
      candidateId = value;
    } else {
      try {
        const url = new URL(value);
        const queryId = url.searchParams.get("p") ?? url.searchParams.get("post_id");
        if (queryId && /^\d+$/.test(queryId)) {
          candidateId = queryId;
        } else {
          const segments = url.pathname
            .split("/")
            .filter(Boolean)
            .map((segment) => decodeURIComponent(segment));
          if (segments.length > 0) slug = segments[segments.length - 1];
        }
      } catch {
        const withoutQuery = value.split(/[?#]/)[0];
        const segments = withoutQuery
          .split("/")
          .filter(Boolean)
          .map((segment) => {
            try {
              return decodeURIComponent(segment);
            } catch {
              return segment;
            }
          });
        if (segments.length > 0) slug = segments[segments.length - 1];
      }
    }

    if (candidateId) {
      try {
        const res = await this.wcRequest(
          `/wp-json/wc/v3/products/${encodeURIComponent(candidateId)}`
        );
        const raw = this.parseJson<any>(res.body);
        return this.toItemRef(raw);
      } catch (err) {
        if (err instanceof NotFoundError) {
          return { kind: "notFound", reason: "Product not found" };
        }
        throw err;
      }
    }

    if (!slug) return { kind: "notFound", reason: "Product not found" };

    const params = new URLSearchParams({ slug, per_page: "1" });
    const res = await this.wcRequest(`/wp-json/wc/v3/products?${params.toString()}`);
    const parsed = this.parseJson<unknown>(res.body);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return { kind: "notFound", reason: "Product not found" };
    }
    return this.toItemRef(parsed[0] as any);
  }

  protected async doUpdateItem(externalId: string, patch: ItemPatch): Promise<void> {
    const body: Record<string, unknown> = {};

    if (patch.descriptionHtml !== undefined) {
      body.description = String(patch.descriptionHtml);
    }
    if (patch.shortDescription !== undefined) {
      body.short_description = String(patch.shortDescription);
    }

    const seoPatch: Record<string, unknown> = {};
    if (patch.seoTitle !== undefined) seoPatch.title = String(patch.seoTitle);
    if (patch.seoDescription !== undefined) seoPatch.description = String(patch.seoDescription);

    if (Object.keys(seoPatch).length > 0) {
      if (!this.seoAdapter) {
        throw new ValidationError("SEO adapter is not configured for this site");
      }
      Object.assign(body, this.seoAdapter.buildSeoWrite(seoPatch as any));
    }

    if (Object.keys(body).length > 0) {
      await this.wcRequest(`/wp-json/wc/v3/products/${encodeURIComponent(externalId)}`, {
        method: "PUT",
        body,
      });
    }

    if (patch.imageAlt !== undefined) {
      const { item } = await this.doGetItem(externalId);
      const mainImage = this.doGetMainImage(item);
      if (!mainImage) {
        throw new ValidationError("Item has no main image for alt text update");
      }
      await this.doUpdateImageAlt(mainImage, String(patch.imageAlt));
    }

    this.capabilities.write = true;
    this.capabilityEvidence.write = {
      status: "ok",
      detail: "Verified: a WooCommerce product write succeeded on this connection.",
    };
  }

  protected doGetMainImage(item: NormalizedItem): ImageRef | null {
    if (!item.images || item.images.length === 0) return null;
    const sorted = [...item.images].sort((a, b) => a.position - b.position);
    const img = sorted[0];
    if (!img) return null;
    return { ref: img.ref, url: img.url, alt: img.alt };
  }

  protected async doUpdateImageAlt(imageRef: ImageRef, alt: string): Promise<void> {
    if (!this.hasWpCredentials()) {
      throw new AuthError("WordPress application password is not configured");
    }
    if (!imageRef.ref || !/^\d+$/.test(imageRef.ref)) {
      throw new ValidationError("Image reference has no valid media attachment id");
    }

    // Preserve the existing media description. WordPress regenerates the
    // description when alt_text is updated via /wp/v2/media/{id} (Prompt #6
    // finding); read the current raw description and include it in the write.
    // Do not swallow read failures: omitting description would allow the
    // side effect the connector is meant to prevent.
    const mediaRes = await this.wpRequest(
      `/wp-json/wp/v2/media/${encodeURIComponent(imageRef.ref)}?context=edit`
    );
    const media = this.parseJson<any>(mediaRes.body);
    let originalDescription = "";
    if (typeof media?.description === "string") {
      originalDescription = media.description;
    } else if (typeof media?.description?.raw === "string") {
      originalDescription = media.description.raw;
    } else if (typeof media?.description?.rendered === "string") {
      originalDescription = media.description.rendered;
    }

    const body: Record<string, unknown> = {
      alt_text: alt,
      description: originalDescription,
    };

    await this.wpRequest(`/wp-json/wp/v2/media/${encodeURIComponent(imageRef.ref)}`, {
      method: "POST",
      body,
    });

    this.capabilities.imageAlt = true;
    this.capabilityEvidence.imageAlt = {
      status: "ok",
      detail: "Verified: a WordPress media alt-text write succeeded on this connection.",
    };
  }

  private toItemRef(product: any): ItemRef {
    const normalized = this.normalizeProduct(product);
    const mainImage = this.doGetMainImage(normalized);
    return {
      externalId: normalized.externalId,
      title: normalized.title,
      slug: normalized.slug,
      url: normalized.url,
      imageUrl: mainImage?.url ?? "",
      status: safeString(product?.status) || undefined,
    };
  }

  private normalizeProduct(raw: any): NormalizedItem {
    const id = raw?.id !== undefined && raw?.id !== null ? String(raw.id) : "";
    const slug = safeString(raw?.slug);
    const permalink = safeString(raw?.permalink);
    const url = permalink || `${this.root()}/product/${slug}`;
    const metaMap = metaArrayToMap(raw?.meta_data);

    const images: NormalizedItem["images"] = Array.isArray(raw?.images)
      ? raw.images.map((img: WooImage, index: number) => ({
          ref: img?.id !== undefined && img?.id !== null ? String(img.id) : safeString(img?.src),
          url: safeString(img?.src),
          alt: safeString(img?.alt),
          position: typeof img?.position === "number" ? img.position : index,
        }))
      : [];

    const attributes: NormalizedItem["attributes"] = Array.isArray(raw?.attributes)
      ? raw.attributes.map((attr: any) => ({
          name: safeString(attr?.name),
          values: Array.isArray(attr?.options)
            ? attr.options.map((option: unknown) => safeString(option)).filter(Boolean)
            : [],
        }))
      : [];

    const category: string[] = Array.isArray(raw?.categories)
      ? raw.categories
          .map((c: any) =>
            typeof c === "string" ? c : safeString(c?.name ?? c?.slug)
          )
          .filter(Boolean)
      : [];

    const item: NormalizedItem = {
      externalId: id,
      contentType: "product",
      title: safeString(raw?.name),
      slug,
      url,
      descriptionHtml: safeString(raw?.description),
      shortDescription: safeString(raw?.short_description),
      category,
      brand: null,
      sku: raw?.sku ? safeString(raw.sku) : null,
      attributes,
      images,
      seo: { title: "", description: "", focusKeyword: "" },
      extra: {
        metaData: metaMap,
        type: raw?.type ?? null,
        status: raw?.status ?? null,
      },
    };

    if (this.seoAdapter) {
      item.seo = this.seoAdapter.readSeo(item);
    }

    // Keep normalized extra small and free of arbitrary product meta keys.
    item.extra = {
      type: raw?.type ?? null,
      status: raw?.status ?? null,
    };

    return item;
  }
}
