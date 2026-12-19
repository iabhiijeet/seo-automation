import dns from "dns/promises";
import net from "net";

export class SsrfError extends Error {}

type LookupFn = (host: string) => Promise<string[]>;

const defaultLookup: LookupFn = async (host) => {
  const addrs = await dns.lookup(host, { all: true, verbatim: true });
  return addrs.map((a) => a.address);
};

let lookupOverride: LookupFn | null = null;
export function setSsrfLookup(fn: LookupFn | null): void {
  lookupOverride = fn;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const p = ip.split(".").map(Number);
    if (p[0] === 10) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 127) return true;
    if (p[0] === 169 && p[1] === 254) return true; // link-local / metadata
    if (p[0] === 0) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low === "::1") return true;
    if (low.startsWith("fe80") || low.startsWith("fc") || low.startsWith("fd")) return true;
    if (low.startsWith("::ffff:")) {
      // IPv4-mapped
      const v4 = low.slice(7);
      return isPrivateIp(v4);
    }
    return false;
  }
  return false;
}

/**
 * Validate a webhook URL for SSRF.
 * - https required, except http for localhost/loopback in tests.
 * - reject credentials in URL.
 * - resolve hostname and reject private/loopback/link-local/metadata addresses.
 * - does not follow redirects (caller must not follow).
 */
export async function assertSafeWebhookUrl(url: string, opts: { allowHttpLocalhost?: boolean } = {}): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SsrfError("Invalid URL");
  }
  if (parsed.username || parsed.password) {
    throw new SsrfError("URL must not contain credentials");
  }
  const isLocalhost = ["localhost", "127.0.0.1", "::1", "[::1]"].some((h) => parsed.hostname === h || parsed.hostname === h.replace("[", "").replace("]", ""));
  if (parsed.protocol !== "https:") {
    if (!(opts.allowHttpLocalhost && isLocalhost && parsed.protocol === "http:")) {
      throw new SsrfError("Webhook URL must use https (http only allowed for localhost in tests)");
    }
  }
  const allowLoopback = opts.allowHttpLocalhost && parsed.protocol === "http:";
  const lookup = lookupOverride ?? defaultLookup;
  let addresses: string[];
  try {
    addresses = await lookup(parsed.hostname);
  } catch (err) {
    throw new SsrfError(`Could not resolve hostname: ${err instanceof Error ? err.message : String(err)}`);
  }
  for (const addr of addresses) {
    const isLoopback = addr === "127.0.0.1" || addr === "::1" || addr === "0:0:0:0:0:0:0:1";
    if (isLoopback && allowLoopback) continue;
    if (isPrivateIp(addr)) {
      throw new SsrfError(`Refusing to send webhook to private/loopback/link-local address: ${addr}`);
    }
  }
  return parsed;
}
