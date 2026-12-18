import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { loadEnv, env, EnvError, _resetEnvForTest } from "../config/env";

const originalEnv = { ...process.env };

beforeEach(() => {
  _resetEnvForTest();
  delete process.env.NODE_ENV;
  delete process.env.PORT;
  delete process.env.DATABASE_URL;
  delete process.env.REDIS_URL;
  delete process.env.LOG_LEVEL;
});

afterEach(() => {
  process.env = { ...originalEnv };
  _resetEnvForTest();
});

describe("env validation", () => {
  it("loads valid environment variables", () => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "3000";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.LOG_LEVEL = "debug";

    const loaded = loadEnv();
    expect(loaded.NODE_ENV).toBe("test");
    expect(loaded.PORT).toBe(3000);
    expect(loaded.LOG_LEVEL).toBe("debug");
    expect(loaded.DATABASE_URL).toBe("postgresql://user:pass@localhost:5432/db");
  });

  it("throws EnvError on missing DATABASE_URL", () => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "3000";
    process.env.LOG_LEVEL = "debug";
    process.env.DATABASE_URL = "not-a-url";
    _resetEnvForTest();

    expect(() => loadEnv()).toThrow(EnvError);
  });

  it("exposes env() singleton", () => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    _resetEnvForTest();

    const e = env();
    expect(e.NODE_ENV).toBeDefined();
    expect(typeof e.PORT).toBe("number");
  });
});
