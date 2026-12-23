import { describe, it, expect, vi, afterEach } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { prisma } from "../lib/db";
import * as migrations from "../services/migrations";

describe("Pending Prisma migrations check", () => {
  const app = createApp();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports ok when all local migrations are applied", async () => {
    const check = await migrations.checkPendingMigrations();
    expect(check.ok).toBe(true);
    expect(check.pending).toEqual([]);

    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.checks.migrations).toMatchObject({ status: "ok", pending: [] });
  });

  it("reports pending migrations as an error with the migrate deploy hint", () => {
    const message = migrations.formatMigrationError({
      ok: false,
      pending: ["20261223120000_example"],
    });
    expect(message).toContain("20261223120000_example");
    expect(message).toContain("npx prisma migrate deploy");
  });

  it("detects a failed/incomplete migration row in _prisma_migrations", async () => {
    const name = "20261223120000_incomplete_test";
    await prisma.$executeRaw`
      INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
      VALUES ('incomplete-test', 'abc', NULL, ${name}, '', NULL, NOW(), 0)
    `;
    try {
      const check = await migrations.checkPendingMigrations();
      expect(check.ok).toBe(false);
      expect(check.pending.some((p) => p.startsWith(name))).toBe(true);
    } finally {
      await prisma.$executeRaw`DELETE FROM "_prisma_migrations" WHERE "migration_name" = ${name}`;
    }
  });

  it("/health returns 503 degraded when migrations are pending", async () => {
    vi.spyOn(migrations, "checkPendingMigrations").mockResolvedValue({
      ok: false,
      pending: ["20261223120000_example"],
    });
    const res = await request(app).get("/health");
    expect(res.status).toBe(503);
    expect(res.body.status).toBe("degraded");
    expect(res.body.checks.database.status).toBe("connected");
    expect(res.body.checks.migrations).toMatchObject({
      status: "pending",
      pending: ["20261223120000_example"],
    });
  });
});
