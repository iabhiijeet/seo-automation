import type { NormalizedItem, SeoAdapter } from "@siteseo/shared";

export const RANK_MATH_META_KEYS = {
  title: "rank_math_title",
  description: "rank_math_description",
  focusKeyword: "rank_math_focus_keyword",
} as const;

function asString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function metaLookup(source: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (Array.isArray(source)) {
    for (const entry of source) {
      if (entry && typeof entry === "object" && typeof (entry as any).key === "string") {
        out[(entry as any).key] = (entry as any).value;
      }
    }
  } else if (source && typeof source === "object") {
    Object.assign(out, source as Record<string, unknown>);
  }
  return out;
}

/**
 * Rank Math SEO adapter.
 *
 * Rank Math stores SEO fields in the WooCommerce/WordPress `meta_data` array:
 * - rank_math_title
 * - rank_math_description
 * - rank_math_focus_keyword
 *
 * The adapter is pure mapping logic; `buildSeoWrite` returns a patch fragment
 * (WooCommerce `meta_data` entries) that the connector sends over HTTP.
 */
export class RankMathSeoAdapter implements SeoAdapter {
  readonly name = "rankmath";

  readSeo(item: NormalizedItem): { title: string; description: string; focusKeyword: string } {
    const extra = (item.extra ?? {}) as Record<string, unknown>;
    const rawMeta = extra.metaData ?? extra.meta_data ?? extra.meta;
    if (rawMeta !== undefined) {
      const meta = metaLookup(rawMeta);
      return {
        title: asString(meta[RANK_MATH_META_KEYS.title]),
        description: asString(meta[RANK_MATH_META_KEYS.description]),
        focusKeyword: asString(meta[RANK_MATH_META_KEYS.focusKeyword]),
      };
    }

    return {
      title: asString(item.seo?.title),
      description: asString(item.seo?.description),
      focusKeyword: asString(item.seo?.focusKeyword),
    };
  }

  buildSeoWrite(seo: {
    title?: string;
    description?: string;
    focusKeyword?: string;
  }): Record<string, unknown> {
    const entries: Array<{ key: string; value: string }> = [];
    const value = seo as unknown as Record<string, unknown>;

    if (value.title !== undefined) {
      entries.push({ key: RANK_MATH_META_KEYS.title, value: asString(value.title) });
    }
    if (value.description !== undefined) {
      entries.push({ key: RANK_MATH_META_KEYS.description, value: asString(value.description) });
    }
    if (value.focusKeyword !== undefined) {
      entries.push({ key: RANK_MATH_META_KEYS.focusKeyword, value: asString(value.focusKeyword) });
    }

    return { meta_data: entries };
  }

  verifySeo(
    expected: { title: string; description: string; focusKeyword: string },
    actual: { title: string; description: string; focusKeyword: string }
  ): boolean {
    return (
      expected.title === actual.title &&
      expected.description === actual.description &&
      expected.focusKeyword === actual.focusKeyword
    );
  }
}

export function createSeoAdapter(seoPlugin?: string): SeoAdapter | null {
  const plugin = (seoPlugin ?? "RANKMATH").toUpperCase();
  if (plugin === "RANKMATH") return new RankMathSeoAdapter();
  return null;
}
