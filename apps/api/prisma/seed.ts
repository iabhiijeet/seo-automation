import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/lib/auth";
import { encryptJson } from "../src/lib/crypto";

const prisma = new PrismaClient();

async function main() {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;

  if (!adminEmail || !adminPassword) {
    console.log("ADMIN_EMAIL or ADMIN_PASSWORD not set, skipping admin user creation");
    return;
  }

  // Idempotent: create one Workspace if none exists
  let workspace = await prisma.workspace.findFirst();
  if (!workspace) {
    workspace = await prisma.workspace.create({
      data: {
        name: "Default Workspace",
      },
    });
    console.log(`Created workspace: ${workspace.id} (${workspace.name})`);
  } else {
    console.log(`Workspace already exists: ${workspace.id} (${workspace.name})`);
  }

  // Idempotent: create or update admin User
  const existingAdmin = await prisma.user.findUnique({
    where: { email: adminEmail },
  });

  const passwordHash = await hashPassword(adminPassword);

  if (existingAdmin) {
    await prisma.user.update({
      where: { id: existingAdmin.id },
      data: {
        passwordHash,
        isActive: true,
        role: "admin",
      },
    });
    console.log(`Updated admin user: ${existingAdmin.id} (${adminEmail})`);
  } else {
    const admin = await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash,
        role: "admin",
        isActive: true,
        workspaceId: workspace.id,
      },
    });
    console.log(`Created admin user: ${admin.id} (${adminEmail})`);
  }

  // Idempotent: seed WooCommerce site from env vars if all required are set
  const wcUrl = process.env.WOOCOMMERCE_URL;
  const wcConsumerKey = process.env.WOOCOMMERCE_CONSUMER_KEY;
  const wcConsumerSecret = process.env.WOOCOMMERCE_CONSUMER_SECRET;
  const wpUsername = process.env.WP_USERNAME;
  const wpAppPassword = process.env.WP_APP_PASSWORD;

  if (wcUrl && wcConsumerKey && wcConsumerSecret) {
    try {
      const url = new URL(wcUrl);
      const hostname = url.hostname;
      const siteName = hostname;

      const credentials: Record<string, string> = {
        consumerKey: wcConsumerKey,
        consumerSecret: wcConsumerSecret,
      };

      if (wpUsername && wpAppPassword) {
        credentials.wpUsername = wpUsername;
        credentials.wpAppPassword = wpAppPassword;
      }

      const encrypted = encryptJson(credentials);

      const existingSite = await prisma.site.findFirst({
        where: {
          workspaceId: workspace.id,
          baseUrl: url.origin,
        },
      });

      if (existingSite) {
        await prisma.site.update({
          where: { id: existingSite.id },
          data: {
            name: siteName,
            platform: "WOOCOMMERCE",
            seoPlugin: "RANKMATH",
            encryptedCredentials: encrypted,
          },
        });
        console.log(`Upserted WooCommerce site: ${existingSite.id} (${siteName})`);
      } else {
        const site = await prisma.site.create({
          data: {
            workspaceId: workspace.id,
            name: siteName,
            baseUrl: url.origin,
            platform: "WOOCOMMERCE",
            seoPlugin: "RANKMATH",
            rateLimitPerMin: 30,
            concurrency: 2,
            status: "ACTIVE",
            encryptedCredentials: encrypted,
          },
        });
        console.log(`Created WooCommerce site: ${site.id} (${siteName})`);
      }
    } catch (err) {
      console.error("Failed to seed WooCommerce site:", err instanceof Error ? err.message : String(err));
    }
  } else {
    console.log("WooCommerce env vars not fully set, skipping WooCommerce site seed");
  }
}

main()
  .catch((e) => {
    console.error("Seed failed:", e instanceof Error ? e.message : String(e));
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
