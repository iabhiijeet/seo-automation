export const PLATFORMS = ["WOOCOMMERCE", "WORDPRESS", "SHOPIFY", "GENERIC"] as const;
export const SEO_PLUGINS = ["RANKMATH", "YOAST", "NATIVE", "NONE"] as const;
export const SITE_STATUSES = ["ACTIVE", "PAUSED", "ERROR"] as const;

export type Platform = (typeof PLATFORMS)[number];

export interface CapRow {
  name: string;
  status: "ok" | "unverified" | "failed" | "skipped";
  detail: string;
}

export interface TestResult {
  ok: boolean;
  capabilitiesDetail: CapRow[];
}

export interface CredentialField {
  key: string;
  label: string;
  secret?: boolean;
}

export const CREDENTIAL_FIELDS: Record<Platform, CredentialField[]> = {
  WOOCOMMERCE: [
    { key: "consumer_key", label: "Consumer key" },
    { key: "consumer_secret", label: "Consumer secret", secret: true },
    { key: "wp_username", label: "WordPress username" },
    { key: "wp_application_password", label: "Application password", secret: true },
  ],
  WORDPRESS: [
    { key: "consumer_key", label: "Consumer key" },
    { key: "consumer_secret", label: "Consumer secret", secret: true },
    { key: "wp_username", label: "WordPress username" },
    { key: "wp_application_password", label: "Application password", secret: true },
  ],
  SHOPIFY: [{ key: "access_token", label: "Access token", secret: true }],
  GENERIC: [{ key: "webhook_secret", label: "Webhook secret", secret: true }],
};

export interface FormState {
  name: string;
  baseUrl: string;
  platform: Platform;
  seoPlugin: string;
  rateLimitPerMin: string;
  concurrency: string;
  brandVoice: string;
  allowImageAltWrite: boolean;
  webhookUrl: string;
  credentials: Record<string, string>;
  removedCredentials: string[];
}

export function emptyForm(): FormState {
  return {
    name: "",
    baseUrl: "",
    platform: "WOOCOMMERCE",
    seoPlugin: "RANKMATH",
    rateLimitPerMin: "60",
    concurrency: "1",
    brandVoice: "",
    allowImageAltWrite: false,
    webhookUrl: "",
    credentials: {},
    removedCredentials: [],
  };
}

export function validateSitesForm(f: FormState): string | null {
  if (!f.name.trim()) return "Name is required.";
  if (!f.baseUrl.trim()) return "Base URL is required.";
  if (!/^https:\/\//i.test(f.baseUrl.trim())) return "Base URL must use https://.";
  const rl = Number(f.rateLimitPerMin);
  if (!Number.isInteger(rl) || rl < 1 || rl > 600) return "Rate limit per minute must be 1–600.";
  const conc = Number(f.concurrency);
  if (!Number.isInteger(conc) || conc < 1 || conc > 10) return "Concurrency must be 1–10.";
  if (f.webhookUrl.trim() && !/^https:\/\//i.test(f.webhookUrl.trim())) {
    return "Webhook URL must use https://.";
  }
  return null;
}

export function buildSitePayload(
  f: FormState,
  isEdit: boolean,
  credentialFields: CredentialField[] = CREDENTIAL_FIELDS[f.platform]
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: f.name.trim(),
    baseUrl: f.baseUrl.trim(),
    platform: f.platform,
    seoPlugin: f.seoPlugin,
    rateLimitPerMin: Number(f.rateLimitPerMin),
    concurrency: Number(f.concurrency),
    allowImageAltWrite: f.allowImageAltWrite,
  };
  if (f.brandVoice.trim() !== "") payload.brandVoice = f.brandVoice.trim();
  else if (isEdit) delete payload.brandVoice;
  else payload.brandVoice = "";

  const webhook = f.webhookUrl.trim();
  if (webhook !== "") payload.webhookUrl = webhook;
  else if (!isEdit) payload.webhookUrl = null;

  const credentials: Record<string, unknown> = {};
  for (const fld of credentialFields) {
    if (f.removedCredentials.includes(fld.key)) credentials[fld.key] = null;
    else if (f.credentials[fld.key] !== undefined && f.credentials[fld.key] !== "") {
      credentials[fld.key] = f.credentials[fld.key];
    }
  }
  if (Object.keys(credentials).length > 0) payload.credentials = credentials;

  return payload;
}
