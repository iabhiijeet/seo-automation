import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "../app";

describe("GET /health", () => {
  const app = createApp();

  it("returns 200 with status, uptime, and database check", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);

    const body = res.body;
    expect(body.status).toBe("ok");
    expect(typeof body.uptime).toBe("number");
    expect(body.timestamp).toBeDefined();
    expect(body.checks.database).toBeDefined();
    expect(["connected", "error", "disconnected"]).toContain(
      body.checks.database.status
    );
  });
});
