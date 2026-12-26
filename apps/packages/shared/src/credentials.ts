import { z } from "zod";

// WooCommerce credentials schema
export const woocommerceCredentialsSchema = z.object({
  consumerKey: z.string().min(1, "consumerKey is required"),
  consumerSecret: z.string().min(1, "consumerSecret is required"),
  wpUsername: z.string().optional(),
  wpAppPassword: z.string().optional(),
}).refine(
  (data) => {
    const hasUsername = !!data.wpUsername;
    const hasPassword = !!data.wpAppPassword;
    return hasUsername === hasPassword;
  },
  {
    message: "wpUsername and wpAppPassword must both be set or both be absent",
    path: ["wpAppPassword"],
  }
);

export type WooCommerceCredentials = z.infer<typeof woocommerceCredentialsSchema>;

// WordPress credentials schema (placeholder - connector not implemented)
export const wordpressCredentialsSchema = z.object({
  appPassword: z.string().optional(),
});

export type WordPressCredentials = z.infer<typeof wordpressCredentialsSchema>;

// Shopify credentials schema (placeholder - connector not implemented)
export const shopifyCredentialsSchema = z.object({
  accessToken: z.string().optional(),
});

export type ShopifyCredentials = z.infer<typeof shopifyCredentialsSchema>;

// Generic credentials schema (placeholder - connector not implemented)
// Allowed with empty credentials object
export const genericCredentialsSchema = z.record(z.string(), z.string()).optional();

export type GenericCredentials = z.infer<typeof genericCredentialsSchema>;

// Get the right schema for a platform
export function getCredentialsSchema(platform: string) {
  switch (platform) {
    case "WOOCOMMERCE":
      return woocommerceCredentialsSchema;
    case "WORDPRESS":
      return wordpressCredentialsSchema;
    case "SHOPIFY":
      return shopifyCredentialsSchema;
    case "GENERIC":
      return genericCredentialsSchema;
    default:
      throw new Error(`Unknown platform: ${platform}`);
  }
}

export type SiteCredentialsInput = Record<string, unknown>;
