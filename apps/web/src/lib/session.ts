const SESSION_COOKIE = "ssa_session";
const SITE_COOKIE = "ssa_site";

export function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp("(?:^|; )" + encodeURIComponent(name) + "=([^;]*)"));
  return match ? decodeURIComponent(match[1]) : null;
}

export function setCookie(name: string, value: string, opts: { path?: string; maxAge?: number } = {}): void {
  if (typeof document === "undefined") return;
  const parts = [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`, `path=${opts.path ?? "/"}`];
  if (opts.maxAge) parts.push(`max-age=${opts.maxAge}`);
  document.cookie = parts.join("; ");
}

export function removeCookie(name: string, opts: { path?: string } = {}): void {
  setCookie(name, "", { ...opts, maxAge: -1 });
}

export function getSessionCookie(): string | null {
  return getCookie(SESSION_COOKIE);
}

export function getSelectedSiteId(): string | null {
  return getCookie(SITE_COOKIE);
}

export function setSelectedSiteId(siteId: string): void {
  setCookie(SITE_COOKIE, siteId, { path: "/" });
}

export function clearSelectedSiteId(): void {
  removeCookie(SITE_COOKIE, { path: "/" });
}
