/**
 * Detect pending Prisma migrations against the local prisma/migrations directory.
 * Used at API/worker startup (clear error log) and by /health (degraded status).
 */
import * as fs from "fs";
import * as path from "path";
import { prisma } from "../lib/db";

export interface MigrationCheck {
  ok: boolean;
  pending: string[];
  error?: string;
}

export const MIGRATE_DEPLOY_HINT = "Run 'npx prisma migrate deploy' to apply pending migrations.";

function localMigrationsDir(): string {
  // Works from both apps/api/src/services (tsx) and apps/api/dist/services (compiled).
  return path.resolve(__dirname, "../../../../prisma/migrations");
}

function readLocalMigrations(): string[] {
  return fs
    .readdirSync(localMigrationsDir(), { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(localMigrationsDir(), d.name, "migration.sql")))
    .map((d) => d.name)
    .sort();
}

export async function checkPendingMigrations(): Promise<MigrationCheck> {
  let local: string[];
  try {
    local = readLocalMigrations();
  } catch (err) {
    return {
      ok: false,
      pending: [],
      error: `Cannot read local Prisma migrations: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  try {
    const applied = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>>`
      SELECT "migration_name", "finished_at", "rolled_back_at" FROM "_prisma_migrations"
    `;
    const appliedOk = new Set(
      applied.filter((r) => r.finished_at !== null && r.rolled_back_at === null).map((r) => r.migration_name)
    );
    const failed = applied
      .filter((r) => r.finished_at === null || r.rolled_back_at !== null)
      .map((r) => `${r.migration_name} (not finished or rolled back)`);
    const missing = local.filter((name) => !appliedOk.has(name));
    const pending = [...new Set([...missing, ...failed])].sort();

    return { ok: pending.length === 0, pending };
  } catch (err) {
    return {
      ok: false,
      pending: local,
      error: `Cannot inspect _prisma_migrations: ${err instanceof Error ? err.message : String(err)}. ${MIGRATE_DEPLOY_HINT}`,
    };
  }
}

export function formatMigrationError(check: MigrationCheck): string {
  return check.error
    ? `DATABASE MIGRATION CHECK FAILED: ${check.error}`
    : `DATABASE MIGRATION CHECK FAILED: Pending migrations: ${check.pending.join(", ")}. ${MIGRATE_DEPLOY_HINT}`;
}
