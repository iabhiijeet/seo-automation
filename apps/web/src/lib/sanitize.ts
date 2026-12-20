const ALLOWED_TAGS = new Set(["p", "h2", "h3", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "strong", "em", "a", "br"]);
const ALLOWED_ATTRS = new Set(["href", "target", "rel"]);

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function sanitizeNode(node: Node, out: string[]): void {
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style") {
      return; // drop entirely, including children
    }
    if (!ALLOWED_TAGS.has(tag)) {
      for (const child of Array.from(el.childNodes)) sanitizeNode(child, out);
      return;
    }
    out.push(`<${tag}`);
    const attrs: Record<string, string> = {};
    for (const a of Array.from(el.attributes)) {
      const name = a.name.toLowerCase();
      if (!ALLOWED_ATTRS.has(name)) continue;
      let value = a.value;
      if (name === "href" && !/^https?:\/\//i.test(value)) continue; // only http(s) links
      if (name === "target") value = "_blank";
      if (name === "rel") value = "noopener noreferrer nofollow";
      attrs[name] = value;
    }
    for (const [name, value] of Object.entries(attrs)) out.push(` ${name}="${escapeAttr(value)}"`);
    out.push(">");
    const isVoid = ["br"].includes(tag);
    if (!isVoid) {
      for (const child of Array.from(el.childNodes)) sanitizeNode(child, out);
      out.push(`</${tag}>`);
    }
  } else if (node.nodeType === Node.TEXT_NODE) {
    out.push(escapeText(node.textContent ?? ""));
  }
}

export function sanitizeHtml(html: string): string {
  if (typeof html !== "string") return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: string[] = [];
  for (const child of Array.from(doc.body.childNodes)) sanitizeNode(child, out);
  return out.join("");
}

export function stripHtml(html: string): string {
  if (typeof html !== "string") return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  return doc.body.textContent || "";
}

export const CONTENT_LIMITS: Record<string, number> = { seoTitle: 60, metaDescription: 155 };
