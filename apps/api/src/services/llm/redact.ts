const MAX_DEBUG_BYTES = 20 * 1024;

const SECRET_PATTERNS = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bsk-[A-Za-z0-9_-]{12,}/g,
  /\b(?:api[_-]?key|consumer[_-]?secret|app[_-]?password|access[_-]?token|secret|password|authorization)\s*[:=]\s*"?[A-Za-z0-9._~+/=-]{8,}"?/gi,
];

/** Scrub credential-like substrings so debug data never leaks keys or prompts with keys. */
export function scrubSecrets(text: string): string {
  let out = text;
  // Redact exact runtime secrets if they happen to be echoed in a provider response.
  for (const name of [
    "LLM_API_KEY",
    "WOOCOMMERCE_CONSUMER_SECRET",
    "WOOCOMMERCE_CONSUMER_KEY",
    "WP_APP_PASSWORD",
    "JWT_SECRET",
    "MASTER_KEY",
    "ADMIN_PASSWORD",
  ]) {
    const value = process.env[name];
    if (value && value.length >= 8) {
      out = out.split(value).join("[REDACTED]");
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, "[REDACTED]");
  }
  return out;
}

/** Truncate raw failed model output to 20 KB (by bytes) and scrub secrets. */
export function toDebugOutput(text: string | undefined | null, maxBytes = MAX_DEBUG_BYTES): string | null {
  if (!text) return null;
  let truncated = text;
  if (Buffer.byteLength(truncated, "utf8") > maxBytes) {
    // Cut by bytes without splitting multi-byte characters.
    const buf = Buffer.from(truncated, "utf8").subarray(0, maxBytes);
    truncated = buf.toString("utf8").replace(/\uFFFD+$/, "") + "\n[TRUNCATED]";
  }
  return scrubSecrets(truncated);
}
