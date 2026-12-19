export type ContentType = string;

export interface NormalizedItem {
  externalId: string;
  contentType: string;
  title: string;
  slug: string;
  url: string;
  descriptionHtml: string;
  shortDescription: string;
  category: string[];
  brand: string | null;
  sku: string | null;
  attributes: Array<{ name: string; values: string[] }>;
  images: Array<{ ref: string; url: string; alt: string; position: number }>;
  seo: { title: string; description: string; focusKeyword: string };
  extra: Record<string, unknown>;
}

export type WritableField =
  | "descriptionHtml"
  | "shortDescription"
  | "seoTitle"
  | "seoDescription"
  | "imageAlt";

export type WritableFields = readonly WritableField[];

export type ItemPatch = Partial<Record<WritableField, unknown>>;

export interface Capabilities {
  read: boolean;
  write: boolean;
  seo: boolean;
  imageAlt: boolean;
}

export interface ItemRef {
  externalId: string;
  title: string;
  slug: string;
  url: string;
  imageUrl: string;
  /** Optional publication status when the platform exposes one (e.g. "publish", "draft"). */
  status?: string;
}

export interface ImageRef {
  ref: string;
  url: string;
  alt: string;
}

export interface SeoAdapter {
  name: string;
  readSeo(item: NormalizedItem): { title: string; description: string; focusKeyword: string };
  buildSeoWrite(seo: { title: string; description: string; focusKeyword: string }): Record<string, unknown>;
  verifySeo(
    expected: { title: string; description: string; focusKeyword: string },
    actual: { title: string; description: string; focusKeyword: string }
  ): boolean;
}

export interface DryRunResult {
  wouldSend: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: unknown;
  };
}
