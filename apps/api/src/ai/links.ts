/**
 * Pure parsing/normalization helpers for internal link targets. No I/O, no connector.
 */

const MAX_LINKS_PER_ITEM = 50;

/** Split a raw cell on line breaks, commas and whitespace; keep only http(s) URLs. */
export function parseLinkCell(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const tokens = raw.split(/[\r\n,]+|\s+/).map((t) => t.trim()).filter(Boolean);
  return tokens.filter((t) => /^https?:\/\//i.test(t));
}

/**
 * Normalize a URL: lowercase host, strip query and hash, normalize trailing slash.
 * Returns null if the URL is not a valid http(s) URL or is on a different host than siteBaseUrl.
 * Does not hardcode "/product/" — the generic layer only enforces same-host.
 */
export function normalizeLinkUrl(url: string, siteBaseUrl: string): string | null {
  let target: URL;
  let base: URL;
  try {
    target = new URL(url.trim());
    base = new URL(siteBaseUrl);
  } catch {
    return null;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return null;
  if (target.host.toLowerCase() !== base.host.toLowerCase()) return null;

  target.hostname = target.hostname.toLowerCase();
  target.hash = "";
  target.search = "";
  let pathname = target.pathname;
  if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.replace(/\/+$/, "");
  target.pathname = pathname;
  return target.toString();
}

export interface BuildLinkTargetsResult {
  links: string[];
  dropped: number;
  droppedReasons: string[];
}

/**
 * Build a deduped list of normalized same-host targets from a raw link cell,
 * removing the item's own URL and capping at MAX_LINKS_PER_ITEM.
 */
export function buildLinkTargets(
  raw: string | null | undefined,
  siteBaseUrl: string,
  itemUrl: string | null | undefined
): BuildLinkTargetsResult {
  const parsed = parseLinkCell(raw);
  const reasons: string[] = [];
  const seen = new Set<string>();
  const self = itemUrl ? normalizeLinkUrl(itemUrl, siteBaseUrl) : null;
  const links: string[] = [];
  let dropped = 0;

  for (const rawUrl of parsed) {
    const norm = normalizeLinkUrl(rawUrl, siteBaseUrl);
    if (!norm) {
      dropped++;
      reasons.push(`not same host or invalid: ${rawUrl}`);
      continue;
    }
    if (self && norm === self) {
      dropped++;
      reasons.push("self link removed");
      continue;
    }
    if (seen.has(norm)) continue;
    seen.add(norm);
    links.push(norm);
  }

  const capped = links.slice(0, MAX_LINKS_PER_ITEM);
  if (links.length > MAX_LINKS_PER_ITEM) {
    dropped += links.length - MAX_LINKS_PER_ITEM;
    reasons.push(`capped at ${MAX_LINKS_PER_ITEM} links`);
  }

  return { links: capped, dropped, droppedReasons: reasons };
}

export const CSV_IDENTIFIER_HEADERS = new Set([
  "url", "slug", "id", "product_id", "product_url", "permalink",
]);

export function detectIdentifierColumn(headers: string[]): number | null {
  const normalized = headers.map((h) => h.trim().toLowerCase());
  for (let i = 0; i < normalized.length; i++) {
    if (CSV_IDENTIFIER_HEADERS.has(normalized[i])) return i;
  }
  return null;
}

export function looksLikeHeader(firstLine: string[]): boolean {
  if (firstLine.length === 0) return true;
  const joined = firstLine.join(" ").toLowerCase();
  const identifierWords = ["url", "slug", "id", "product", "permalink"];
  return identifierWords.some((w) => joined.includes(w));
}

export function parseColArg(arg: string, headers: string[] | null): number | null {
  if (/^\d+$/.test(arg)) return Number(arg) - 1; // 1-based index
  if (headers) {
    const normalized = headers.map((h) => h.trim().toLowerCase());
    const idx = normalized.findIndex((h) => h === arg.toLowerCase());
    if (idx !== -1) return idx;
  }
  return null;
}

export function colToIndex(col: string): number | null {
  let n = 0;
  for (const ch of col.toUpperCase()) {
    if (ch < "A" || ch > "Z") return null;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

export { MAX_LINKS_PER_ITEM };
