import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  // Idempotent: create one Workspace if none exists
  const existing = await prisma.workspace.findFirst();
  if (existing) {
    console.log(`Workspace already exists: ${existing.id} (${existing.name})`);
    return;
  }

  const workspace = await prisma.workspace.create({
    data: {
      name: "Default Workspace",
    },
  });

  console.log(`Seeded workspace: ${workspace.id} (${workspace.name})`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
