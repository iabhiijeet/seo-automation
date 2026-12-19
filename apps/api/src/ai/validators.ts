import type { AiGenerationOutput } from "@siteseo/shared";
import type { InternalLink, ProductSnapshotData } from "./types";

const ALLOWED_TAGS = new Set([
  "p",
  "h2",
  "h3",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "strong",
  "em",
  "a",
  "br",
]);

const RISKY_CLAIM_PATTERNS = [
  /\bcures?\b/i,
  /\btreats?\b/i,
  /\bguaranteed?\b/i,
  /\b100%\s*safe\b/i,
  /\bclinically\s*proven\b/i,
  /\bdoctor\s*recommended\b/i,
];

const DOSAGE_PATTERN = /\b\d+(?:\.\d+)?\s*(?:mg|g|mcg|ml|%|percent|tablet|capsule|pill)\b/gi;
const PERCENT_PATTERN = /\b\d+(?:\.\d+)?\s*%\b/g;
const SIZE_PATTERN = /\b\d+(?:\.\d+)?\s*(?:mm|cm|m|inch|in|ft|kg|lb|oz|g)\b/gi;

interface ValidatorResult {
  passed: boolean;
  errors: string[];
  warnings: string[];
  unverified: string[];
}

function addError(result: ValidatorResult, message: string): void {
  result.passed = false;
  result.errors.push(message);
}

function addWarning(result: ValidatorResult, message: string): void {
  result.warnings.push(message);
}

function titleLengthValidator(output: AiGenerationOutput): ValidatorResult {
  const result: ValidatorResult = { passed: true, errors: [], warnings: [], unverified: [] };
  if (output.seoTitle.length > 60) {
    addError(result, `seoTitle exceeds 60 characters (${output.seoTitle.length})`);
  }
  if (output.metaDescription.length > 155) {
    addError(result, `metaDescription exceeds 155 characters (${output.metaDescription.length})`);
  }
  return result;
}

function primaryKeywordInTitleValidator(output: AiGenerationOutput): ValidatorResult {
  const result: ValidatorResult = { passed: true, errors: [], warnings: [], unverified: [] };
  const title = output.seoTitle.toLowerCase();
  const keyword = output.primaryKeyword.toLowerCase();
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const count = (title.match(new RegExp(escaped, "g")) ?? []).length;
  if (count === 0) {
    addError(result, "primaryKeyword must appear in seoTitle");
  } else if (count > 1) {
    addError(result, "primaryKeyword must appear exactly once in seoTitle");
  }
  return result;
}

function parseHtmlTags(html: string): { tag: string; attrs: Record<string, string> }[] {
  const tags: { tag: string; attrs: Record<string, string> }[] = [];
  const tagRe = /<([a-zA-Z][a-zA-Z0-9]*)(\s[^>]*)?>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html))) {
    const tagName = match[1].toLowerCase();
    const attrStr = match[2] || "";
    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z][a-zA-Z0-9:-]*)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrStr))) {
      attrs[am[1].toLowerCase()] = am[2] ?? am[3] ?? am[4] ?? "";
    }
    tags.push({ tag: tagName, attrs });
  }
  return tags;
}

function htmlSanitizerValidator(output: AiGenerationOutput): ValidatorResult {
  const result: ValidatorResult = { passed: true, errors: [], warnings: [], unverified: [] };
  const htmlFields = [
    output.descriptionHtml,
    output.shortDescriptionHtml,
  ].filter((h): h is string => Boolean(h));
  for (const html of htmlFields) {
    const tags = parseHtmlTags(html);
    for (const t of tags) {
      if (!ALLOWED_TAGS.has(t.tag)) {
        addError(result, `Disallowed HTML tag <${t.tag}>`);
        continue;
      }
      if (t.attrs.style) {
        addError(result, `Inline style attribute not allowed on <${t.tag}>`);
      }
      if (/\bon(click|load|error|mouse)\b/i.test(JSON.stringify(t.attrs))) {
        addError(result, `Event handler attribute not allowed on <${t.tag}>`);
      }
    }
    if (/<script/i.test(html) || /<\/script>/i.test(html)) {
      addError(result, "Script tags not allowed");
    }
    if (/<h1\b/i.test(html) || /<\/h1>/i.test(html)) {
      addError(result, "H1 heading not allowed (theme renders H1)");
    }
  }
  return result;
}

function linkAllowlistValidator(
  output: AiGenerationOutput,
  links: InternalLink[]
): ValidatorResult {
  const result: ValidatorResult = { passed: true, errors: [], warnings: [], unverified: [] };
  const allowed = new Set(links.map((l) => l.url));
  const htmlFields = [
    output.descriptionHtml,
    output.shortDescriptionHtml,
  ].filter((h): h is string => Boolean(h));
  for (const html of htmlFields) {
    const hrefRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
    let match: RegExpExecArray | null;
    while ((match = hrefRe.exec(html))) {
      const href = match[1];
      if (!allowed.has(href)) {
        addError(result, `Link not in supplied list: ${href}`);
      }
    }
  }
  return result;
}

function extractUsedLinks(output: AiGenerationOutput, links: InternalLink[]): string[] {
  const allowed = new Set(links.map((l) => l.url));
  const used = new Set<string>();
  const htmlFields = [
    output.descriptionHtml,
    output.shortDescriptionHtml,
  ].filter((h): h is string => Boolean(h));
  const hrefRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
  for (const html of htmlFields) {
    let match: RegExpExecArray | null;
    while ((match = hrefRe.exec(html))) {
      if (allowed.has(match[1])) used.add(match[1]);
    }
  }
  return Array.from(used);
}

function riskyClaimsValidator(output: AiGenerationOutput, product: ProductSnapshotData): ValidatorResult {
  const result: ValidatorResult = { passed: true, errors: [], warnings: [], unverified: [] };
  const text = [
    output.seoTitle,
    output.metaDescription,
    output.descriptionHtml,
    output.shortDescriptionHtml,
    ...output.faqs.map((f) => f.question + " " + f.answer),
  ]
    .filter(Boolean)
    .join(" ");
  for (const pattern of RISKY_CLAIM_PATTERNS) {
    if (pattern.test(text)) {
      addWarning(result, `Risky claim pattern matched: ${pattern.source}`);
    }
  }
  const inputText = [
    product.name,
    product.brand,
    product.descriptionHtml,
    product.shortDescription,
    ...(product.attributes?.flatMap((a) => [a.name, ...a.values]) ?? []),
  ]
    .filter(Boolean)
    .join(" ");
  for (const match of text.match(DOSAGE_PATTERN) ?? []) {
    if (!inputText.includes(match)) {
      addWarning(result, `Dosage/size not present in input: ${match}`);
      result.unverified.push(`Dosage/size not present in input: ${match}`);
    }
  }
  return result;
}

function numbersCheckValidator(output: AiGenerationOutput, product: ProductSnapshotData): ValidatorResult {
  const result: ValidatorResult = { passed: true, errors: [], warnings: [], unverified: [] };
  const inputText = [
    product.name,
    product.brand,
    product.descriptionHtml,
    product.shortDescription,
    ...(product.attributes?.flatMap((a) => [a.name, ...a.values]) ?? []),
    ...(product.categories ?? []),
  ]
    .filter(Boolean)
    .join(" ");
  const text = [
    output.seoTitle,
    output.metaDescription,
    output.descriptionHtml,
    output.shortDescriptionHtml,
    ...output.faqs.map((f) => f.question + " " + f.answer),
  ]
    .filter(Boolean)
    .join(" ");
  for (const match of [...(text.match(PERCENT_PATTERN) ?? []), ...(text.match(SIZE_PATTERN) ?? [])]) {
    if (!inputText.includes(match)) {
      addWarning(result, `Number/measure not present in input: ${match}`);
      result.unverified.push(`Number not present in input: ${match}`);
    }
  }
  return result;
}

export interface ValidationOptions {
  output: AiGenerationOutput;
  links: InternalLink[];
  product: ProductSnapshotData;
}

export function validateGeneration(opts: ValidationOptions): {
  passed: boolean;
  errors: string[];
  warnings: string[];
  qa: AiGenerationOutput["qa"];
} {
  const result: ValidatorResult = { passed: true, errors: [], warnings: [], unverified: [] };

  const validators = [
    titleLengthValidator(opts.output),
    primaryKeywordInTitleValidator(opts.output),
    htmlSanitizerValidator(opts.output),
    linkAllowlistValidator(opts.output, opts.links),
    riskyClaimsValidator(opts.output, opts.product),
    numbersCheckValidator(opts.output, opts.product),
  ];

  for (const v of validators) {
    result.errors.push(...v.errors);
    result.warnings.push(...v.warnings);
    result.unverified.push(...v.unverified);
    if (!v.passed) result.passed = false;
  }

  const used = extractUsedLinks(opts.output, opts.links);
  const usedSet = new Set(used);
  const qa: AiGenerationOutput["qa"] = {
    category: opts.output.qa.category,
    searchIntent: opts.output.qa.searchIntent,
    sourcesUsed: opts.output.qa.sourcesUsed,
    linksUsed: used,
    linksExcluded: opts.links
      .filter((l) => !usedSet.has(l.url))
      .map((l) => ({ url: l.url, reason: "Not relevant to generated content" })),
    unverified: [...opts.output.qa.unverified, ...result.unverified],
    needsHumanReview: [...opts.output.qa.needsHumanReview],
  };

  if (
    qa.unverified.length > 0 ||
    result.warnings.length > 0 ||
    !result.passed
  ) {
    qa.needsHumanReview.push("Validator flags require human review");
  }

  return { passed: result.passed, errors: result.errors, warnings: result.warnings, qa };
}
