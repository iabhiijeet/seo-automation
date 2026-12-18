import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";

const originalEnv = { ...process.env };

function setTestEnv() {
  process.env.NODE_ENV = "test";
  process.env.PORT = "0";
  process.env.DATABASE_URL = "postgresql://siteseo:siteseo@localhost:5434/siteseo";
  process.env.ADMIN_EMAIL = "admin@test.com";
  process.env.ADMIN_PASSWORD = "LongEnoughPass1!";
  process.env.JWT_SECRET = "thisisatestsecretthirtytwochars!!";
  process.env.MASTER_KEY = require("crypto").randomBytes(32).toString("base64");
  process.env.COOKIE_SECURE = "false";
  process.env.JWT_EXPIRES_IN = "12h";
}

beforeEach(() => {
  setTestEnv();
  vi.resetModules();
});

afterEach(() => {
  process.env = { ...originalEnv };
  vi.resetModules();
});

describe("Auth", () => {
  it("protected route returns 401 without cookie", async () => {
    const { createApp: createAppFresh } = await import("../app.js");
    const app = createAppFresh();
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Unauthorized");
  });

  it("login succeeds with seeded admin and sets httpOnly cookie", async () => {
    const { createApp: createAppFresh } = await import("../app.js");
    const app = createAppFresh();

    const { prisma } = await import("../lib/db.js");
    const { hashPassword } = await import("../lib/auth.js");

    // Clean up any existing test admin
    await prisma.user.deleteMany({ where: { email: process.env.ADMIN_EMAIL } });

    const workspace = await prisma.workspace.create({
      data: { name: "Test Workspace" },
    });

    const hash = await hashPassword(process.env.ADMIN_PASSWORD!);
    await prisma.user.create({
      data: {
        email: process.env.ADMIN_EMAIL!,
        passwordHash: hash,
        role: "admin",
        isActive: true,
        workspaceId: workspace.id,
      },
    });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD })
      .set("X-Requested-With", "ssa")
      .set("Content-Type", "application/json");

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(process.env.ADMIN_EMAIL);
    expect(res.body.user.role).toBe("admin");

    const setCookie = res.headers["set-cookie"];
    expect(setCookie).toBeDefined();
    const cookieStr = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    expect(cookieStr).toContain("ssa_session=");
    expect(cookieStr).toContain("HttpOnly");
    expect(cookieStr).toContain("Path=/");

    // Cleanup
    await prisma.user.deleteMany({ where: { email: process.env.ADMIN_EMAIL } });
    await prisma.workspace.deleteMany({ where: { id: workspace.id } });
    await prisma.$disconnect();
  });

  it("wrong password and unknown email give identical response", async () => {
    const { createApp: createAppFresh } = await import("../app.js");
    const app = createAppFresh();

    const res1 = await request(app)
      .post("/api/auth/login")
      .send({ email: "nonexistent@test.com", password: "whatever123456!" })
      .set("X-Requested-With", "ssa")
      .set("Content-Type", "application/json");

    expect(res1.status).toBe(401);
    expect(res1.body.error).toBe("Invalid email or password");

    const res2 = await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@test.com", password: "wrongpassword12345!" })
      .set("X-Requested-With", "ssa")
      .set("Content-Type", "application/json");

    expect(res2.status).toBe(401);
    expect(res2.body.error).toBe("Invalid email or password");

    // Bodies should be identical
    expect(JSON.stringify(res1.body)).toBe(JSON.stringify(res2.body));
  });

  it("missing CSRF header is rejected on POST", async () => {
    const { createApp: createAppFresh } = await import("../app.js");
    const app = createAppFresh();

    const res = await request(app)
      .post("/api/auth/login")
      .send("email=a@b.com&password=password12345!")
      .set("Content-Type", "application/x-www-form-urlencoded");

    // Should be rejected due to missing CSRF header (403)
    expect(res.status).toBe(403);
  });

  it("rate limit triggers after 5 attempts", async () => {
    const { createApp: createAppFresh } = await import("../app.js");
    const app = createAppFresh();

    // Make 5 failed login attempts from same IP+email
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post("/api/auth/login")
        .send({ email: "ratelimit@test.com", password: "wrong123456!" })
        .set("X-Requested-With", "ssa")
        .set("Content-Type", "application/json");
      expect(res.status).toBe(401);
    }

    // 6th attempt should be rate limited
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "ratelimit@test.com", password: "wrong123456!" })
      .set("X-Requested-With", "ssa")
      .set("Content-Type", "application/json");

    expect(res.status).toBe(429);
  });
});
