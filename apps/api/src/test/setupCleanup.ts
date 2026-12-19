import { afterEach } from "vitest";
import { prisma } from "../lib/db";

const TABLES = [
  "llm_calls",
  "audit_logs",
  "publishing_logs",
  "generated_content",
  "prompt_templates",
  "content_types",
  "import_runs",
  "snapshots",
  "items",
  "sites",
  "users",
  "workspaces",
];

afterEach(async () => {
  const tableList = TABLES.map((t) => `"${t}"`).join(", ");
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`
  );
});
