import crypto from "crypto";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { loadEnv, env, EnvError, _resetEnvForTest } from "../config/env";

const TEST_MASTER_KEY = crypto.randomBytes(32).toString("base64");

function validSource(overrides: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: "test",
    PORT: "3000",
    DATABASE_URL: "postgresql://user:pass@localhost:5432/siteseo_test",
    ADMIN_EMAIL: "admin@test.com",
    ADMIN_PASSWORD: "LongEnoughPass1!",
    JWT_SECRET: "thisisatestsecretthirtytwochars!!",
    MASTER_KEY: TEST_MASTER_KEY,
    ...overrides,
  } as NodeJS.ProcessEnv;
}

beforeEach(() => {
  _resetEnvForTest();
});

afterEach(() => {
  _resetEnvForTest();
});

describe("env validation", () => {
  it("loads valid environment variables", () => {
    const loaded = loadEnv(validSource({ LOG_LEVEL: "debug" }));
    expect(loaded.NODE_ENV).toBe("test");
    expect(loaded.PORT).toBe(3000);
    expect(loaded.LOG_LEVEL).toBe("debug");
    expect(loaded.DATABASE_URL).toBe(
      "postgresql://user:pass@localhost:5432/siteseo_test"
    );
    expect(loaded.ADMIN_EMAIL).toBe("admin@test.com");
    expect(loaded.JWT_SECRET).toBe("thisisatestsecretthirtytwochars!!");
  });

  it("throws EnvError on missing DATABASE_URL", () => {
    const source = validSource({
      DATABASE_URL: "not-a-url",
    });
    expect(() => loadEnv(source)).toThrow(EnvError);
  });

  it("throws EnvError on short ADMIN_PASSWORD", () => {
    expect(() => loadEnv(validSource({ ADMIN_PASSWORD: "short" }))).toThrow(
      EnvError
    );
  });

  it("throws EnvError on short JWT_SECRET", () => {
    expect(() => loadEnv(validSource({ JWT_SECRET: "short" }))).toThrow(
      EnvError
    );
  });

  it("exposes env() singleton from process environment", () => {
    const e = env();
    expect(e.NODE_ENV).toBe("test");
    expect(typeof e.PORT).toBe("number");
    expect(e.DATABASE_URL).toContain("_test");
  });
});
