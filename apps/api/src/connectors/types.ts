import type {
  Capabilities,
  DryRunResult,
  ImageRef,
  ItemPatch,
  ItemRef,
  NormalizedItem,
  SeoAdapter,
} from "@siteseo/shared";

export interface SiteConfig {
  id: string;
  baseUrl: string;
  rateLimitPerMin: number;
  concurrency: number;
}

export interface ConnectorCredentials {
  [key: string]: string;
}

export interface Connector {
  readonly platform: string;
  readonly capabilities: Capabilities;
  readonly writableFields: readonly string[];
  readonly dryRun: boolean;

  testConnection(): Promise<boolean>;
  listItems(cursor?: string, pageSize?: number): Promise<{ items: ItemRef[]; nextCursor?: string }>;
  getItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }>;
  resolveItem(urlOrSlugOrId: string): Promise<ItemRef | { kind: "notFound"; reason: string }>;
  updateItem(externalId: string, patch: ItemPatch): Promise<void | DryRunResult>;
  getMainImage(item: NormalizedItem): ImageRef | null;
  updateImageAlt(imageRef: ImageRef, alt: string): Promise<void | DryRunResult>;
}
