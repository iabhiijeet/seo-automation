import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { prisma } from "../lib/db";
import { hashPassword } from "../lib/auth";
import { _resetEnvForTest } from "../config/env";
import { getSettings, DEFAULT_SETTINGS } from "../queue/settings";

async function login(app: any, email: string, role = "admin"): Promise<string[]> {
  const workspace = await prisma.workspace.create({ data: { name: `Settings ${Math.random()}` } });
  await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword("SettingsPass123!"),
      role,
      isActive: true,
      workspaceId: workspace.id,
    },
  });
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password: "SettingsPass123!" })
    .set("X-Requested-With", "ssa");
  const cookies = res.headers["set-cookie"];
  return Array.isArray(cookies) ? cookies : [cookies!];
}

describe("Settings API", () => {
  let app: any;

  beforeEach(async () => {
    vi.resetModules();
    _resetEnvForTest();
    const { createApp } = await import("../app.js");
    app = createApp();
  });

  afterEach(() => {
    _resetEnvForTest();
    vi.resetModules();
  });

  it("returns safe defaults with no secrets and no auto-publish flag", async () => {
    const cookies = await login(app, "settings-admin@test.com");
    const res = await request(app).get("/api/settings").set("Cookie", cookies);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject(DEFAULT_SETTINGS);
    expect(res.body.autoPublishEnabled).toBe(false);
    // Only a boolean marker is exposed — never the key itself.
    expect(typeof res.body.hasLlmKey).toBe("boolean");
    expect(JSON.stringify(res.body)).not.toMatch(/sk-[A-Za-z0-9]{16,}/);
    expect(JSON.stringify(res.body)).not.toMatch(/"api[_-]?key"\s*:/i);
  });

  it("lets an admin patch guard settings and persists them", async () => {
    const cookies = await login(app, "settings-patch@test.com");
    const res = await request(app)
      .patch("/api/settings")
      .set("Cookie", cookies)
      .set("X-Requested-With", "ssa")
      .send({ publishMaxItemsPerBatch: 25, generateCostCapUsd: 2.5 });
    expect(res.status).toBe(200);
    expect(res.body.publishMaxItemsPerBatch).toBe(25);
    expect(res.body.generateCostCapUsd).toBe(2.5);
    const stored = await getSettings();
    expect(stored.publishMaxItemsPerBatch).toBe(25);
    expect(stored.generateCostCapUsd).toBe(2.5);
  });

  it("rejects non-admin patches and invalid values", async () => {
    const cookies = await login(app, "settings-member@test.com", "member");
    expect((await request(app).patch("/api/settings").set("Cookie", cookies).set("X-Requested-With", "ssa").send({ publishMaxItemsPerBatch: 5 })).status).toBe(403);

    const adminCookies = await login(app, "settings-invalid@test.com");
    const res = await request(app)
      .patch("/api/settings")
      .set("Cookie", adminCookies)
      .set("X-Requested-With", "ssa")
      .send({ publishMaxItemsPerBatch: -5 });
    expect(res.status).toBe(400);
  });
});
