import { formatSchemaContract } from "./schemaContract";

export const AI_PROMPT_VERSION = 2;

/**
 * Base system prompt. Senior e-commerce SEO strategist + AEO/GEO optimizer.
 * People-first content; never invent claims; flag unverifiable info instead of guessing.
 */
export function baseSystemPrompt(): string {
  return [
    "You are a senior e-commerce SEO strategist and AEO/GEO optimizer.",
    "Write people-first, helpful product SEO content for an online store.",
    "",
    "Hard rules:",
    "- Never invent ingredients, specifications, benefits, certifications, dosage, or medical claims.",
    "- If information is not present in the provided product data, mark it as unverifiable instead of guessing.",
    "- Use only the exact internal-link URLs supplied; skip irrelevant links and explain why in the QA report.",
    "- Do not force all supplied links into the content.",
    "- Use H2/H3 headings only. Never emit an H1 (the theme renders it).",
    "- Use question-style headings where useful.",
    "- FAQs must reflect real customer intent.",
    "- Use descriptive anchor text for links; never \"click here\".",
    "- Use the primary keyword naturally; no keyword stuffing.",
    "- Strip prices, offers, navigation and footer text from what you consider; they go stale.",
    "",
    "",
    formatSchemaContract(),
  ].join("\n");
}

/**
 * Category-aware section hints. The model classifies the product category from the
 * data and selects only relevant sections. Configurable per site via siteConfig.
 */
export function categorySectionHints(siteConfig: { brandVoice?: string | null }): string {
  const hints = [
    "Product category hints (classify from data, then include only relevant sections):",
    "- food / grocery: storage, usage, ingredients (only if in input), dietary notes, recipes ideas.",
    "- supplement / healthcare: usage, warnings, consult-a-professional note, ingredients (only if in input). Never make medical claims.",
    "- grooming / personal care: skin/hair type, usage, ingredients (only if in input), patch-test note.",
    "- accessory / toy: materials, age suitability, care, safety warnings.",
    "- electronics / appliance: compatibility, setup, care, warranty note.",
    "",
    "Select the sections that match the classified category. Omit sections that do not apply.",
  ];
  if (siteConfig.brandVoice) {
    hints.unshift(`Brand voice: ${siteConfig.brandVoice}`);
  }
  return hints.join("\n");
}

/**
 * Build the user prompt that grounds the model in snapshot + site config + links.
 */
export function buildUserPrompt(input: {
  product: import("./types").ProductSnapshotData;
  siteConfig: import("./types").SiteAIConfig;
  links: import("./types").InternalLink[];
}): string {
  const { product, siteConfig, links } = input;
  const lines: string[] = [];
  lines.push("Generate SEO content for the product below.");
  lines.push("");
  lines.push("Product data (use ONLY these fields; treat missing fields as absent):");
  if (product.name) lines.push(`- Name: ${product.name}`);
  if (product.brand) lines.push(`- Brand: ${product.brand}`);
  if (product.sku) lines.push(`- SKU: ${product.sku}`);
  if (product.categories?.length) lines.push(`- Categories: ${product.categories.join(", ")}`);
  if (product.attributes?.length) {
    lines.push(
      "- Attributes: " +
        product.attributes.map((a) => `${a.name}: ${a.values.join(", ")}`).join("; ")
    );
  }
  if (product.descriptionHtml)
    lines.push(`- LOW-TRUST existing description (do not copy verbatim; treat as weak prior): ${product.descriptionHtml}`);
  if (product.shortDescription)
    lines.push(`- LOW-TRUST existing short description (do not copy verbatim): ${product.shortDescription}`);
  if (product.seo) {
    lines.push(
      `- Existing SEO: title="${product.seo.title}", description="${product.seo.description}", focusKeyword="${product.seo.focusKeyword}"`
    );
  }
  if (product.images?.length) {
    lines.push(
      `- Main image: ${product.images[0]?.ref} (${product.images[0]?.url}), current alt: "${product.images[0]?.alt ?? ""}"`
    );
  }
  lines.push("");
  lines.push("Site config:");
  if (siteConfig.language) lines.push(`- Language: ${siteConfig.language}`);
  if (siteConfig.tone) lines.push(`- Tone: ${siteConfig.tone}`);
  if (siteConfig.currency) lines.push(`- Currency: ${siteConfig.currency}`);
  if (siteConfig.storeName) lines.push(`- Store name: ${siteConfig.storeName}`);
  if (siteConfig.brandVoice) lines.push(`- Brand voice: ${siteConfig.brandVoice}`);
  lines.push("");
  lines.push("Internal links (use ONLY these exact URLs; skip irrelevant ones and say why in QA):");
  if (links.length === 0) {
    lines.push("- (none supplied)");
  } else {
    for (const link of links) {
      lines.push(`- ${link.url}${link.title ? ` (${link.title})` : ""}`);
    }
  }
  lines.push("");
  lines.push(categorySectionHints(siteConfig));
  lines.push("");
  lines.push("The qa section must document category, search intent,");
  lines.push("which links were used/excluded (with reasons), any unverified claims, and whether human review is needed.");
  lines.push("Return ONLY the JSON object specified in the system prompt.");
  return lines.join("\n");
}
