import crypto from "crypto";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { loadEnv, env, EnvError, _resetEnvForTest } from "../config/env";

const TEST_MASTER_KEY = crypto.randomBytes(32).toString("base64");

const originalEnv = { ...process.env };

beforeEach(() => {
  _resetEnvForTest();
  delete process.env.NODE_ENV;
  delete process.env.PORT;
  delete process.env.DATABASE_URL;
  delete process.env.REDIS_URL;
  delete process.env.LOG_LEVEL;
  delete process.env.ADMIN_EMAIL;
  delete process.env.ADMIN_PASSWORD;
  delete process.env.JWT_SECRET;
  delete process.env.MASTER_KEY;
  delete process.env.COOKIE_SECURE;
  delete process.env.JWT_EXPIRES_IN;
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
    process.env.ADMIN_EMAIL = "admin@test.com";
    process.env.ADMIN_PASSWORD = "LongEnoughPass1!";
    process.env.JWT_SECRET = "thisisatestsecretthirtytwochars!!";
    process.env.MASTER_KEY = TEST_MASTER_KEY;
    process.env.LOG_LEVEL = "debug";

    const loaded = loadEnv();
    expect(loaded.NODE_ENV).toBe("test");
    expect(loaded.PORT).toBe(3000);
    expect(loaded.LOG_LEVEL).toBe("debug");
    expect(loaded.DATABASE_URL).toBe("postgresql://user:pass@localhost:5432/db");
    expect(loaded.ADMIN_EMAIL).toBe("admin@test.com");
    expect(loaded.JWT_SECRET).toBe("thisisatestsecretthirtytwochars!!");
  });

  it("throws EnvError on missing DATABASE_URL", () => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "3000";
    process.env.DATABASE_URL = "not-a-url";
    process.env.ADMIN_EMAIL = "admin@test.com";
    process.env.ADMIN_PASSWORD = "LongEnoughPass1!";
    process.env.JWT_SECRET = "thisisatestsecretthirtytwochars!!";
    process.env.MASTER_KEY = TEST_MASTER_KEY;
    _resetEnvForTest();

    expect(() => loadEnv()).toThrow(EnvError);
  });

  it("throws EnvError on short ADMIN_PASSWORD", () => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "3000";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.ADMIN_EMAIL = "admin@test.com";
    process.env.ADMIN_PASSWORD = "short";
    process.env.JWT_SECRET = "thisisatestsecretthirtytwochars!!";
    process.env.MASTER_KEY = TEST_MASTER_KEY;
    _resetEnvForTest();

    expect(() => loadEnv()).toThrow(EnvError);
  });

  it("throws EnvError on short JWT_SECRET", () => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "3000";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.ADMIN_EMAIL = "admin@test.com";
    process.env.ADMIN_PASSWORD = "LongEnoughPass1!";
    process.env.JWT_SECRET = "short";
    process.env.MASTER_KEY = TEST_MASTER_KEY;
    _resetEnvForTest();

    expect(() => loadEnv()).toThrow(EnvError);
  });

  it("exposes env() singleton", () => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.ADMIN_EMAIL = "admin@test.com";
    process.env.ADMIN_PASSWORD = "LongEnoughPass1!";
    process.env.JWT_SECRET = "thisisatestsecretthirtytwochars!!";
    process.env.MASTER_KEY = TEST_MASTER_KEY;
    _resetEnvForTest();

    const e = env();
    expect(e.NODE_ENV).toBeDefined();
    expect(typeof e.PORT).toBe("number");
  });
});
