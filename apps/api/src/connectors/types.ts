import type {
  Capabilities,
  DryRunResult,
  ImageRef,
  ItemPatch,
  ItemRef,
  NormalizedItem,
} from "@siteseo/shared";

export interface SiteConfig {
  id: string;
  baseUrl: string;
  rateLimitPerMin: number;
  concurrency: number;
  platform?: string;
  seoPlugin?: string;
  webhookUrl?: string;
  webhookSecret?: string;
}

export interface ConnectorCredentials {
  [key: string]: string;
}

export interface ListItemsOptions {
  status?: string;
}

export type ResolveResult =
  | ItemRef
  | { kind: "notFound"; reason: string }
  | { kind: "ambiguous"; reason: string };

export type CapabilityStatus = "ok" | "unverified" | "failed" | "skipped";

export interface CapabilityDetail {
  name: keyof Capabilities;
  status: CapabilityStatus;
  detail: string;
}

export interface Connector {
  readonly platform: string;
  readonly capabilities: Capabilities;
  readonly writableFields: readonly string[];
  readonly dryRun: boolean;
  /** Honest, evidence-based report used by POST /api/sites/:id/test. */
  getCapabilityDetails?(): CapabilityDetail[];

  testConnection(): Promise<boolean>;
  listItems(
    cursor?: string,
    pageSize?: number,
    options?: ListItemsOptions
  ): Promise<{ items: ItemRef[]; nextCursor?: string }>;
  getItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }>;
  resolveItem(urlOrSlugOrId: string): Promise<ResolveResult>;
  /** Optional; defaults to "same host as config.baseUrl" when not implemented. */
  isInternalItemUrl?(url: string): Promise<boolean>;
  /** Test double marker; bypasses the live-publish ALLOW_LIVE_PUBLISH guard. */
  readonly isFake?: boolean;
  updateItem(externalId: string, patch: ItemPatch): Promise<void | DryRunResult>;
  getMainImage(item: NormalizedItem): ImageRef | null;
  updateImageAlt(imageRef: ImageRef, alt: string): Promise<void | DryRunResult>;
}
