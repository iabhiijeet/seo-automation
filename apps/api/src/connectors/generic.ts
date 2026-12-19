import crypto from "crypto";
import type {
  Capabilities,
  ImageRef,
  ItemPatch,
  ItemRef,
  NormalizedItem,
} from "@siteseo/shared";
import { BaseConnector } from "./base";
import type { ConnectorCredentials, ResolveResult, SiteConfig } from "./types";
import { assertSafeWebhookUrl, SsrfError } from "../lib/ssrf";

const TIMEOUT_MS = 10000;
const MAX_RETRIES = 3;

function hmac(secret: string, timestamp: string, body: string): string {
  return crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export interface GenericWebhook {
  url: string;
  secret: string;
}

/**
 * GenericConnector: any website without an API.
 * - Read: items populated by generic import (CSV/JSON mapping) into an in-memory store.
 * - Write: POST approved content to a configured webhook (HMAC-signed, retries, SSRF-protected),
 *   or dry-run / error when no webhook is configured (export mode is the manual path).
 */
export class GenericConnector extends BaseConnector {
  private items: Map<string, NormalizedItem>;
  private webhook?: GenericWebhook;
  private updateCalls: Array<{ externalId: string; patch: ItemPatch }> = [];
  readonly webhookCalls: Array<{ url: string; body: unknown; headers: Record<string, string> }> = [];
  readonly webhookFailures: Array<{ status?: number; error?: string }> = [];
  private timeoutMs: number;

  constructor(config: SiteConfig, credentials: ConnectorCredentials, opts: {
    items?: Map<string, NormalizedItem>;
    webhookUrl?: string;
    webhookSecret?: string;
    dryRun?: boolean;
    timeoutMs?: number;
  } = {}) {
    super(config, credentials, { dryRun: opts.dryRun });
    this.items = opts.items ?? new Map();
    if (opts.webhookUrl && opts.webhookSecret) this.webhook = { url: opts.webhookUrl, secret: opts.webhookSecret };
    this.timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  }

  protected getDefaultCapabilities(): Capabilities {
    // Read via imported data; write via webhook (or export). No direct media alt write.
    return { read: true, write: true, seo: true, imageAlt: false };
  }

  protected getDefaultWritableFields(): readonly string[] {
    return ["descriptionHtml", "shortDescription", "seoTitle", "seoDescription", "imageAlt"];
  }

  protected async doTestConnection(): Promise<boolean> {
    // No API to test; presence of items or a webhook is enough to consider it configured.
    return this.items.size > 0 || !!this.webhook;
  }

  protected async doListItems(_cursor?: string, _pageSize = 100): Promise<{ items: ItemRef[]; nextCursor?: string }> {
    return {
      items: Array.from(this.items.values()).map((i) => ({
        externalId: i.externalId,
        title: i.title,
        slug: i.slug,
        url: i.url,
        imageUrl: i.images?.[0]?.url ?? "",
        status: "publish",
      })),
    };
  }

  protected async doGetItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }> {
    const item = this.items.get(externalId);
    if (!item) throw new Error("Not found");
    return { item, raw: { externalId } };
  }

  protected async doResolveItem(urlOrSlugOrId: string): Promise<ResolveResult> {
    for (const item of this.items.values()) {
      if (item.externalId === urlOrSlugOrId || item.slug === urlOrSlugOrId || item.url === urlOrSlugOrId) {
        return {
          externalId: item.externalId,
          title: item.title,
          slug: item.slug,
          url: item.url,
          imageUrl: item.images?.[0]?.url ?? "",
          status: "publish",
        };
      }
    }
    return { kind: "notFound", reason: "Item not found" };
  }

  async isInternalItemUrl(url: string): Promise<boolean> {
    // Generic sites have no known item URL scheme; default to same-host.
    return super.isInternalItemUrl(url);
  }

  protected doGetMainImage(item: NormalizedItem): ImageRef | null {
    const first = item.images?.[0];
    if (!first) return null;
    return { ref: first.url, url: first.url, alt: first.alt ?? "" };
  }

  protected async doUpdateItem(externalId: string, patch: ItemPatch): Promise<void> {
    this.updateCalls.push({ externalId, patch });
    if (!this.webhook) {
      if (this.dryRun) return;
      throw new Error("Generic connector has no direct write; configure webhookUrl or use export mode");
    }
    await this.postToWebhook(externalId, patch);
  }

  protected async doUpdateImageAlt(imageRef: ImageRef, alt: string): Promise<void> {
    // Generic writes alt via the same webhook payload.
    await this.doUpdateItem(imageRef.ref ?? "main", { imageAlt: alt } as ItemPatch);
  }

  private async postToWebhook(externalId: string, patch: ItemPatch): Promise<void> {
    if (!this.webhook) throw new Error("No webhook configured");
    const safe = await assertSafeWebhookUrl(this.webhook.url, { allowHttpLocalhost: true });
    const body = JSON.stringify({ externalId, ...patch });
    const timestamp = Date.now().toString();
    const signature = hmac(this.webhook.secret, timestamp, body);
    const headers = {
      "Content-Type": "application/json",
      "X-SSA-Timestamp": timestamp,
      "X-SSA-Signature": signature,
      "X-SSA-Idempotency-Key": `${externalId}:${timestamp}`,
    };

    const maxAttempts = 1 + MAX_RETRIES;
    let lastErr: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const res = await fetch(safe.toString(), {
          method: "POST",
          headers,
          body,
          signal: AbortSignal.timeout(this.timeoutMs),
          redirect: "manual",
        });
        if (res.status >= 200 && res.status < 300) {
          this.webhookCalls.push({ url: safe.toString(), body: JSON.parse(body), headers });
          return;
        }
        this.webhookFailures.push({ status: res.status });
        const err = new Error(`Webhook responded ${res.status}`);
        (err as any).statusCode = res.status;
        lastErr = err;
        if (res.status >= 500 && res.status < 600) {
          await sleep(5 * (attempt + 1));
          continue;
        }
        throw err; // 4xx no retry
      } catch (err) {
        if (err instanceof SsrfError) throw err;
        const statusCode = (err as any)?.statusCode;
        if (statusCode && statusCode >= 400 && statusCode < 500) throw err; // 4xx no retry
        lastErr = err;
        if (err instanceof Error && err.name === "TimeoutError") {
          // timeout -> retry
          await sleep(5 * (attempt + 1));
          continue;
        }
        await sleep(5 * (attempt + 1));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("Webhook failed");
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
