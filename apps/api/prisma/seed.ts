import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/lib/auth";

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
}

main()
  .catch((e) => {
    console.error("Seed failed:", e instanceof Error ? e.message : String(e));
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
