import { spawnSync } from "node:child_process";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { resolveTestDatabaseUrl } from "./testDatabaseUrl";

export default async function setup(): Promise<void> {
  const testUrl = resolveTestDatabaseUrl();
  process.env.DATABASE_URL = testUrl;

  const parsed = new URL(testUrl);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  const adminUrl = new URL(testUrl);
  adminUrl.pathname = "/postgres";

  const admin = new PrismaClient({
    datasources: { db: { url: adminUrl.toString() } },
  });

  try {
    const rows = await admin.$queryRawUnsafe<Array<{ datname: string }>>(
      "SELECT datname FROM pg_database WHERE datname = $1",
      dbName
    );
    if (rows.length === 0) {
      const quoted = `"${dbName.replace(/"/g, '""')}"`;
      await admin.$executeRawUnsafe(`CREATE DATABASE ${quoted}`);
    }
  } finally {
    await admin.$disconnect();
  }

  const schemaPath = path.resolve(process.cwd(), "../../prisma/schema.prisma");
  const result = spawnSync(
    "npx",
    ["prisma", "migrate", "deploy", "--schema", schemaPath],
    {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: testUrl },
      stdio: "inherit",
    }
  );

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `prisma migrate deploy failed on test database with exit code ${result.status}`
    );
  }
}
