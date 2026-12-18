import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import crypto from "crypto";
import { z } from "zod";
import { prisma } from "../lib/db";
import { MockProvider } from "../services/llm/providers/mock";
import { withResilience } from "../services/llm/resilience";
import { createProvider, getDefaultProvider } from "../services/llm/index";
import { LLMError } from "../services/llm/errors";
import { _resetEnvForTest } from "../config/env";

const TEST_MASTER_KEY = crypto.randomBytes(32).toString("base64");
const ORIGINAL_ENV = { ...process.env };

function setTestEnv() {
  process.env.NODE_ENV = "test";
  process.env.PORT = "0";
  process.env.DATABASE_URL = "postgresql://siteseo:siteseo@localhost:5434/siteseo";
  process.env.ADMIN_EMAIL = "admin@test.com";
  process.env.ADMIN_PASSWORD = "LongEnoughPass1!";
  process.env.JWT_SECRET = "thisisatestsecretthirtytwochars!!";
  process.env.MASTER_KEY = TEST_MASTER_KEY;
  process.env.COOKIE_SECURE = "false";
  process.env.JWT_EXPIRES_IN = "12h";
  process.env.LLM_PROVIDER = "mock";
  process.env.LLM_MODEL = "mock-model";
}

async function cleanup() {
  try {
    await prisma.llmCall.deleteMany({});
  } catch {
    // ignore
  }
  await prisma.$disconnect();
}

const JsonSchema = z.object({
  result: z.string(),
  count: z.number(),
});

function wrap(mock: MockProvider, opts: { maxRetries?: number; maxConcurrency?: number } = {}) {
  return withResilience(mock, "mock-model", opts);
}

describe("LLM Provider Abstraction", () => {
  beforeEach(() => {
    setTestEnv();
    _resetEnvForTest();
  });

  afterEach(async () => {
    await cleanup();
    process.env = { ...ORIGINAL_ENV };
    _resetEnvForTest();
    vi.resetModules();
  });

  describe("MockProvider", () => {
    it("returns scripted responses in order", async () => {
      const mock = new MockProvider([
        { text: "first" },
        { text: "second" },
      ]);
      const r1 = await mock.generate({ prompt: "p1", purpose: "test" });
      const r2 = await mock.generate({ prompt: "p2", purpose: "test" });
      expect(r1.text).toBe("first");
      expect(r2.text).toBe("second");
      expect(mock.getCallHistory()).toHaveLength(2);
    });

    it("throws when no responses configured", async () => {
      const mock = new MockProvider([]);
      await expect(mock.generate({ prompt: "p", purpose: "test" })).rejects.toThrow(LLMError);
    });
  });

  describe("withResilience", () => {
    it("retries on 429 then succeeds", async () => {
      const mock = new MockProvider([
        { fail: new LLMError("rate limited", { retryable: true, statusCode: 429 }) },
        { text: '{"result": "ok", "count": 1}' },
      ]);
      const provider = wrap(mock, { maxRetries: 3, maxConcurrency: 1 });
      const res = await provider.generate({
        prompt: "p",
        purpose: "retry-test",
        jsonSchema: JsonSchema,
      });
      expect(res.text).toBe('{"result": "ok", "count": 1}');
      expect(res.parsed).toEqual({ result: "ok", count: 1 });
      expect(mock.getCallHistory()).toHaveLength(2);
    });

    it("does not retry on 401", async () => {
      const mock = new MockProvider([
        { fail: new LLMError("unauthorized", { retryable: false, statusCode: 401 }) },
      ]);
      const provider = wrap(mock, { maxRetries: 3, maxConcurrency: 1 });
      await expect(
        provider.generate({ prompt: "p", purpose: "auth-test" })
      ).rejects.toThrow(LLMError);
      expect(mock.getCallHistory()).toHaveLength(1);
    });

    it("timeout aborts", async () => {
      const mock = new MockProvider([
        { text: "ok" },
        { fail: new LLMError("Request timed out after 50ms", { retryable: true, statusCode: 408 }) },
      ]);
      const provider = wrap(mock, { maxRetries: 1, maxConcurrency: 1 });
      const res = await provider.generate({ prompt: "p", purpose: "timeout-test", timeoutMs: 50 });
      expect(res.text).toBe("ok");
    });

    it("JSON validation failure, then repair retry succeeds", async () => {
      const mock = new MockProvider([
        { text: "not valid json" },
        { text: '{"result": "fixed", "count": 2}' },
      ]);
      const provider = wrap(mock, { maxRetries: 3, maxConcurrency: 1 });
      const res = await provider.generate({
        prompt: "p",
        purpose: "json-test",
        jsonSchema: JsonSchema,
      });
      expect(res.parsed).toEqual({ result: "fixed", count: 2 });
    });

    it("JSON validation failure twice throws non-retryable", async () => {
      const mock = new MockProvider([
        { text: "bad json 1" },
        { text: "bad json 2" },
      ]);
      const provider = wrap(mock, { maxRetries: 1, maxConcurrency: 1 });
      await expect(
        provider.generate({ prompt: "p", purpose: "json-fail-test", jsonSchema: JsonSchema })
      ).rejects.toThrow(LLMError);
    });

    it("concurrency limit respected", async () => {
      let maxConcurrent = 0;
      let currentConcurrent = 0;
      let gateResolve!: () => void;
      const gate = new Promise<void>((resolve) => { gateResolve = resolve; });

      const mock = new MockProvider([]);
      const originalGenerate = mock.generate.bind(mock);
      mock.generate = async (req: any) => {
        currentConcurrent++;
        maxConcurrent = Math.max(maxConcurrent, currentConcurrent);
        await gate;
        currentConcurrent--;
        return { text: "ok", usage: { inputTokens: 1, outputTokens: 1 }, model: "m", provider: "mock", latencyMs: 0 };
      };

      const provider = wrap(mock, { maxRetries: 0, maxConcurrency: 2 });

      const promises = [
        provider.generate({ prompt: "p1", purpose: "conc" }),
        provider.generate({ prompt: "p2", purpose: "conc" }),
        provider.generate({ prompt: "p3", purpose: "conc" }),
      ];
      gateResolve!();
      await Promise.all(promises);
      expect(maxConcurrent).toBeLessThanOrEqual(2);
      mock.generate = originalGenerate;
    });
  });

  describe("config validation", () => {
    it("rejects missing API key for openai provider", async () => {
      process.env.LLM_PROVIDER = "openai";
      delete process.env.LLM_API_KEY;
      _resetEnvForTest();
      expect(() => getDefaultProvider()).toThrow();
    });

    it("creates mock provider with defaults", async () => {
      const provider = getDefaultProvider();
      expect(provider.name).toBe("mock");
    });
  });

  describe("LlmCall logging", () => {
    it("writes LlmCall row on success", async () => {
      const mock = new MockProvider([{ text: "ok" }]);
      const provider = wrap(mock, { maxRetries: 0, maxConcurrency: 1 });
      await provider.generate({ prompt: "p", purpose: "test-purpose" });

      const calls = await prisma.llmCall.findMany();
      expect(calls).toHaveLength(1);
      expect(calls[0].provider).toBe("mock");
      expect(calls[0].model).toBe("mock-model");
      expect(calls[0].purpose).toBe("test-purpose");
      expect(calls[0].success).toBe(true);
      expect(calls[0].errorCode).toBeNull();
    });

    it("writes LlmCall row on failure", async () => {
      const mock = new MockProvider([
        { fail: new LLMError("permanent failure", { retryable: false, statusCode: 400 }) },
      ]);
      const provider = wrap(mock, { maxRetries: 0, maxConcurrency: 1 });
      await expect(
        provider.generate({ prompt: "p", purpose: "fail-purpose" })
      ).rejects.toThrow();

      const calls = await prisma.llmCall.findMany();
      expect(calls).toHaveLength(1);
      expect(calls[0].success).toBe(false);
      expect(calls[0].errorCode).toBe("400");
    });
  });

  describe("live smoke test", () => {
    it.skip("makes a live LLM call when LLM_LIVE_TEST=1", async () => {
      if (process.env.LLM_LIVE_TEST !== "1") return;
      const provider = getDefaultProvider();
      const res = await provider.generate({
        prompt: "Say hello",
        purpose: "live-smoke",
      });
      expect(res.text).toBeTruthy();
    });
  });
});
