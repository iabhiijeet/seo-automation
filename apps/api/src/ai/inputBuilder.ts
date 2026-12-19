import type { NormalizedItem } from "@siteseo/shared";
import {
  AI_PROMPT_VERSION,
  baseSystemPrompt,
  buildUserPrompt,
} from "./templates";
import type {
  BuildInputResult,
  InternalLink,
  ProductSnapshotData,
  SiteAIConfig,
} from "./types";

const PRICE_PATTERN = /(?:^|\s)(?:₹|Rs\.?|INR|USD|\$|€|£)\s?\d[\d,]*(\.\d+)?/g;
const OFFER_WORDS = /\b(sale|offer|discount|deal|coupon|free shipping|limited time)\b/gi;

function stripHtmlNoise(html: string): string {
  if (!html) return "";
  let cleaned = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
    .replace(/<nav[\s\S]*?<\/nav>/gi, "")
    .replace(/<footer[\s\S]*?<\/footer>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  cleaned = cleaned.replace(PRICE_PATTERN, "").replace(OFFER_WORDS, "").replace(/\s+/g, " ").trim();
  return cleaned;
}

function toProductSnapshotData(item: NormalizedItem): ProductSnapshotData {
  const seo = item.seo ?? { title: "", description: "", focusKeyword: "" };
  return {
    externalId: item.externalId,
    name: item.title || undefined,
    brand: item.brand || undefined,
    categories: item.category ?? [],
    attributes: item.attributes ?? [],
    descriptionHtml: item.descriptionHtml || undefined,
    shortDescription: item.shortDescription || undefined,
    seo: {
      title: seo.title ?? "",
      description: seo.description ?? "",
      focusKeyword: seo.focusKeyword ?? "",
    },
    images: (item.images ?? []).map((img) => ({
      ref: img.ref,
      url: img.url,
      alt: img.alt,
      position: img.position,
    })),
    sku: item.sku || undefined,
  };
}

export function buildInput(
  item: NormalizedItem,
  siteConfig: SiteAIConfig,
  links: InternalLink[] = []
): BuildInputResult {
  const product = toProductSnapshotData(item);
  if (product.descriptionHtml) {
    product.descriptionHtml = stripHtmlNoise(product.descriptionHtml);
  }
  if (product.shortDescription) {
    product.shortDescription = stripHtmlNoise(product.shortDescription);
  }

  const system = `AI prompt version: ${AI_PROMPT_VERSION}\n\n${baseSystemPrompt()}`;
  const user = buildUserPrompt({ product, siteConfig, links });

  return { system, user, links, product };
}
