import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aiGenerationOutputSchema } from "../../shared/ai";
import { aiGenerationOutputExample, aiGenerationOutputJsonSchema } from "../schemaContract";
import { OpenAICompatibleProvider, _resetJsonSchemaFallbackForTest } from "../../services/llm/providers/openai-compatible";
import { AnthropicProvider } from "../../services/llm/providers/anthropic";
import { GeminiProvider } from "../../services/llm/providers/gemini";
import { MockProvider, _resetMockJsonSchemaFallbackForTest } from "../../services/llm/providers/mock";
import { withResilience, validateStructuredText } from "../../services/llm/resilience";
import { llmEndpointPath, normalizeLlmBaseUrl, _resetEndpointLogForTest } from "../../services/llm/endpoint";
import { LLMError } from "../../services/llm/errors";
import { scrubSecrets, toDebugOutput } from "../../services/llm/redact";
import { GenerationService } from "../service";
import { estimateCost } from "../cost";
import { prisma } from "../../lib/db";

interface RecordedRequest {
  method?: string;
  url?: string;
  body: any;
  auth?: string;
}

const VALID = aiGenerationOutputExample;

// Recorded bad shapes from the #30.6 live pilot.
const MISSING_REQUIRED = {
  seoTitle: "Drools Focus Super Premium Puppy Dog Dry Food",
  metaDescription: "Shop Drools puppy food online.",
  secondaryKeywords: ["puppy food"],
  longTailQueries: ["buy puppy food"],
  descriptionHtml: "<p>Grounded product details.</p>",
  shortDescriptionHtml: "<p>Short.</p>",
  imageAlt: "Drools puppy food",
  faqs: [],
  qa: {
    category: "food",
    searchIntent: "transactional",
    sourcesUsed: [],
    linksUsed: [],
    linksExcluded: [],
    unverified: [],
    needsHumanReview: [],
  },
};

const ARRAY_WHERE_STRING = { ...VALID, imageAlt: ["Drools puppy food main image"] };
const EXTRA_KEYS = { ...VALID, unexpectedKey: "should not be here" };
const CODE_FENCED = "```json\n" + JSON.stringify(VALID) + "\n```";

let server: http.Server;
let baseUrl: string;
let requests: RecordedRequest[] = [];
let nextResponse: (req: RecordedRequest) => { status: number; body: any };

function startFakeServer(): Promise<string> {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const parsed: RecordedRequest = {
          method: req.method,
          url: req.url,
          auth: req.headers.authorization,
          body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
        };
        requests.push(parsed);
        const reply = nextResponse(parsed);
        res.writeHead(reply.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(reply.body));
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

function openAiReply(text: string, usage = { prompt_tokens: 100, completion_tokens: 50 }) {
  return {
    status: 200,
    body: {
      model: "gpt-4o-mini",
      choices: [{ message: { role: "assistant", content: text } }],
      usage,
    },
  };
}

async function seedGenerationFixture() {
  const suffix = `contract-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const workspace = await prisma.workspace.create({ data: { id: `ws-${suffix}`, name: "Test" } });
  const site = await prisma.site.create({
    data: {
      id: `site-${suffix}`,
      workspaceId: workspace.id,
      name: "Test Store",
      baseUrl: "https://test.store",
      platform: "WOOCOMMERCE",
      seoPlugin: "RANKMATH",
    },
  });
  const item = await prisma.item.create({
    data: {
      id: `item-${suffix}`,
      siteId: site.id,
      externalId: `prod-${suffix}`,
      contentType: "product",
      title: "Drools Puppy Food",
      status: "PENDING",
    },
  });
  await prisma.snapshot.create({
    data: {
      id: `snap-${suffix}`,
      itemId: item.id,
      capturedAt: new Date(),
      normalized: {
        externalId: `prod-${suffix}`,
        title: "Drools Puppy Food",
        category: ["Dog Food"],
        attributes: [],
        descriptionHtml: "<p>Grounded product details.</p>",
        shortDescription: "Short.",
        seo: { title: "Old", description: "Old", focusKeyword: "puppy food" },
        images: [],
        sku: "SKU-1",
      },
      raw: {},
    },
  });
  return { site, item };
}

beforeAll(async () => {
  baseUrl = await startFakeServer();
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  requests = [];
  _resetJsonSchemaFallbackForTest();
  _resetMockJsonSchemaFallbackForTest();
  _resetEndpointLogForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
  // Table truncation (including llm_calls) and prisma disconnect on completion are
  // handled centrally in src/test/setupCleanup.ts (DECISIONS #64).
});

describe("Generation contract — validation shapes", () => {
  it("accepts valid JSON, code-fenced JSON, and rejects extra keys", () => {
    expect(validateStructuredText(JSON.stringify(VALID), aiGenerationOutputSchema).success).toBe(true);
    expect(validateStructuredText(CODE_FENCED, aiGenerationOutputSchema).success).toBe(true);

    const extra = validateStructuredText(JSON.stringify(EXTRA_KEYS), aiGenerationOutputSchema);
    expect(extra.success).toBe(false);
    expect(extra.errors.join(" ")).toMatch(/unexpectedKey|Unrecognized key/i);
  });

  it("reproduces both pilot failure shapes with exact field paths", () => {
    const missing = validateStructuredText(JSON.stringify(MISSING_REQUIRED), aiGenerationOutputSchema);
    expect(missing.success).toBe(false);
    expect(missing.errors).toContain("primaryKeyword: Required");

    const wrongType = validateStructuredText(JSON.stringify(ARRAY_WHERE_STRING), aiGenerationOutputSchema);
    expect(wrongType.success).toBe(false);
    expect(wrongType.errors.some((e) => e.startsWith("imageAlt: Expected string, received array"))).toBe(true);
  });
});

describe("Generation contract — provider structured modes and URL normalization", () => {
  it("sends strict json_schema derived from the zod schema", async () => {
    nextResponse = () => openAiReply(JSON.stringify(VALID));
    const provider = new OpenAICompatibleProvider({
      provider: "openai",
      model: "fake-model",
      apiKey: "test-key-not-real",
      baseUrl: `${baseUrl}/v1`,
    });
    const res = await provider.generate({
      prompt: "Generate SEO content",
      system: "schema contract",
      purpose: "test",
      jsonSchema: aiGenerationOutputSchema,
    });

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("/v1/chat/completions");
    expect(requests[0].body.response_format).toEqual({
      type: "json_schema",
      json_schema: {
        name: "ai_generation_output",
        strict: true,
        schema: aiGenerationOutputJsonSchema,
      },
    });
    expect(res.format).toBe("json_schema");
    expect(res.parsed).toBeUndefined(); // provider returns raw text; validation is centralized
  });

  it("normalizes LLM_BASE_URL forms without doubling /v1", async () => {
    expect(normalizeLlmBaseUrl("https://api.openai.com/v1/")).toBe("https://api.openai.com");
    expect(normalizeLlmBaseUrl("https://api.openai.com/v1")).toBe("https://api.openai.com");
    expect(normalizeLlmBaseUrl("https://api.openai.com/")).toBe("https://api.openai.com");
    expect(normalizeLlmBaseUrl("https://openrouter.ai/api/v1/")).toBe("https://openrouter.ai/api");
    expect(llmEndpointPath({ provider: "openai", baseUrl: `${baseUrl}/v1/` })).toBe(`${baseUrl}/v1/chat/completions`);

    nextResponse = () => openAiReply(JSON.stringify(VALID));
    for (const form of [baseUrl, `${baseUrl}/`, `${baseUrl}/v1`, `${baseUrl}/v1/`]) {
      requests = [];
      const provider = withResilience(
        new OpenAICompatibleProvider({ provider: "openai", model: "fake-model", apiKey: "k", baseUrl: form }),
        "fake-model",
        { maxRetries: 0, maxConcurrency: 1 }
      );
      await provider.generate({ prompt: "p", purpose: "url-test", jsonSchema: aiGenerationOutputSchema });
      expect(requests).toHaveLength(1);
      expect(requests[0].url).toBe("/v1/chat/completions");
    }
  });

  it("falls back to json_object on 400 once per provider+model", async () => {
    nextResponse = (req) => {
      if (req.body.response_format?.type === "json_schema") {
        return { status: 400, body: { error: { message: "response_format json_schema not supported" } } };
      }
      return openAiReply(JSON.stringify(VALID));
    };
    const provider = new OpenAICompatibleProvider({
      provider: "openai",
      model: "fallback-model",
      apiKey: "test-key-not-real",
      baseUrl,
      jsonMode: "auto",
    });
    const req = { prompt: "p", purpose: "fallback", jsonSchema: aiGenerationOutputSchema };
    const first = await provider.generate(req);
    expect(first.format).toBe("json_object");
    expect(requests).toHaveLength(2);
    expect(requests[0].body.response_format.type).toBe("json_schema");
    expect(requests[1].body.response_format).toEqual({ type: "json_object" });

    requests = [];
    const second = await provider.generate(req);
    expect(second.format).toBe("json_object");
    expect(requests).toHaveLength(1); // remembered, no json_schema attempt
    expect(requests[0].body.response_format).toEqual({ type: "json_object" });
  });

  it("supports configurable json_object-only mode", async () => {
    nextResponse = () => openAiReply(JSON.stringify(VALID));
    const provider = new OpenAICompatibleProvider({
      provider: "openai",
      model: "fake-model",
      apiKey: "k",
      baseUrl,
      jsonMode: "json_object",
    });
    const res = await provider.generate({ prompt: "p", purpose: "cfg", jsonSchema: aiGenerationOutputSchema });
    expect(res.format).toBe("json_object");
    expect(requests[0].body.response_format).toEqual({ type: "json_object" });
  });

  it("Anthropic sends a forced tool with the schema; Gemini sends responseSchema + JSON mime type", async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      if (body.tools) {
        return new Response(JSON.stringify({
          content: [{ type: "tool_use", name: "submit_json", input: VALID }],
          usage: { input_tokens: 10, output_tokens: 20 },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(VALID) }] } }],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 22 },
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const anthropic = new AnthropicProvider({ provider: "anthropic", model: "claude-test", apiKey: "k" });
    const aRes = await anthropic.generate({ prompt: "p", purpose: "anthropic", jsonSchema: aiGenerationOutputSchema });
    expect(aRes.format).toBe("tool");
    const aBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(aBody.tool_choice).toEqual({ type: "tool", name: "submit_json" });
    expect(aBody.tools[0].input_schema.properties.imageAlt.type).toBe("string");
    expect(validateStructuredText(aRes.text, aiGenerationOutputSchema).success).toBe(true);

    const gemini = new GeminiProvider({ provider: "gemini", model: "gemini-test", apiKey: "k" });
    const gRes = await gemini.generate({ prompt: "p", purpose: "gemini", jsonSchema: aiGenerationOutputSchema });
    expect(gRes.format).toBe("responseSchema");
    const gBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(gBody.generationConfig.responseMimeType).toBe("application/json");
    expect(gBody.generationConfig.responseSchema.properties.imageAlt.type).toBe("string");
    expect(validateStructuredText(gRes.text, aiGenerationOutputSchema).success).toBe(true);
  });

  it("MockProvider simulates each structured mode", async () => {
    for (const mode of ["json_schema", "json_object", "tool", "responseSchema"] as const) {
      const mock = new MockProvider([], { mode });
      const res = await mock.generate({ prompt: "p", purpose: "mock-mode", jsonSchema: aiGenerationOutputSchema });
      expect(res.format).toBe(mode);
      expect(validateStructuredText(res.text, aiGenerationOutputSchema).success).toBe(true);
    }
    const rejected = new MockProvider([], { rejectJsonSchema: true });
    expect((await rejected.generate({ prompt: "p", purpose: "mock-400", jsonSchema: aiGenerationOutputSchema })).format).toBe("json_object");
    expect((await rejected.generate({ prompt: "p", purpose: "mock-400", jsonSchema: aiGenerationOutputSchema })).format).toBe("json_object");
  });
});

describe("Generation contract — reachable repair retry and debug output", () => {
  it("repairs pilot missing-fields shape with exact errors + schema, aggregates tokens and cost", async () => {
    const responses = [JSON.stringify(MISSING_REQUIRED), JSON.stringify(VALID)];
    let i = 0;
    nextResponse = () => openAiReply(responses[Math.min(i++, responses.length - 1)], {
      prompt_tokens: 120,
      completion_tokens: 30,
    });

    const provider = withResilience(
      new OpenAICompatibleProvider({ provider: "openai", model: "fake-model", apiKey: "k", baseUrl }),
      "fake-model",
      { maxRetries: 1, maxConcurrency: 1 }
    );
    const res = await provider.generate({
      system: "Generation contract",
      prompt: "Generate content",
      purpose: "repair-success",
      jsonSchema: aiGenerationOutputSchema,
    });

    expect(requests).toHaveLength(2);
    expect(res.parsed).toEqual(VALID);
    expect(res.usage).toEqual({ inputTokens: 240, outputTokens: 60 });
    expect(estimateCost("openai", "fake-model", res.usage.inputTokens, res.usage.outputTokens)).toBeNull();
    expect(estimateCost("openai", "gpt-4o-mini", res.usage.inputTokens, res.usage.outputTokens)).toBeGreaterThan(0);

    const repairBody = requests[1].body;
    expect(repairBody.messages[1].content[0].text).toContain("Exact validation errors");
    expect(repairBody.messages[1].content[0].text).toContain("primaryKeyword: Required");
    expect(repairBody.messages[1].content[0].text).toContain("JSON Schema");
    expect(repairBody.messages[1].content[0].text).toContain("Previous output:");
    expect(repairBody.messages[1].content[0].text).toContain(JSON.stringify(MISSING_REQUIRED));

    const calls = await prisma.llmCall.findMany();
    expect(calls).toHaveLength(2);
    expect(calls.some((c) => !c.success && c.errorCode === "json_validation")).toBe(true);
    expect(calls.filter((c) => c.success)).toHaveLength(1);
  });

  it("repairs array-where-string shape and accepts code-fenced valid JSON", async () => {
    for (const [bad, expectedCalls] of [[ARRAY_WHERE_STRING, 2], [CODE_FENCED, 1]] as const) {
      requests = [];
      let i = 0;
      const responses = [typeof bad === "string" ? bad : JSON.stringify(bad), JSON.stringify(VALID)];
      nextResponse = () => openAiReply(responses[Math.min(i++, 1)]);
      const provider = withResilience(
        new OpenAICompatibleProvider({ provider: "openai", model: "fake-model", apiKey: "k", baseUrl }),
        "fake-model",
        { maxRetries: 0, maxConcurrency: 1 }
      );
      const res = await provider.generate({ prompt: "p", purpose: "shape-repair", jsonSchema: aiGenerationOutputSchema });
      expect(res.parsed).toEqual(VALID);
      expect(requests).toHaveLength(expectedCalls);
    }
  });

  it("repair fails -> FAILED with safe reason, truncated scrubbed debug output and null cost", async () => {
    const canary = ["sk", "-", "canarySecretCanary99887766"].join("");
    // Valid JSON with the pilot's array-instead-of-string shape plus oversized padded text containing a canary.
    const huge = JSON.stringify({
      ...ARRAY_WHERE_STRING,
      descriptionHtml: "<p>" + "A".repeat(25 * 1024) + canary + "</p>",
    });
    nextResponse = () => openAiReply(huge);
    const provider = withResilience(
      new OpenAICompatibleProvider({ provider: "openai", model: "gpt-4o-mini", apiKey: "k", baseUrl }),
      "gpt-4o-mini",
      { maxRetries: 0, maxConcurrency: 1 }
    );
    const { site, item } = await seedGenerationFixture();
    const service = new GenerationService(provider as any);

    await expect(service.run({ siteId: site.id, productId: item.externalId })).rejects.toThrow(LLMError);
    expect(requests).toHaveLength(2); // initial + exactly one repair attempt

    const updated = await prisma.item.findUnique({ where: { id: item.id } });
    expect(updated?.status).toBe("FAILED");
    expect(updated?.lastError).toMatch(/JSON validation failed after repair attempt/);
    expect(updated?.lastError).not.toContain(canary);

    const content = await prisma.generatedContent.findFirst({ where: { itemId: item.id } });
    expect(content?.status).toBe("INVALID");
    expect(content?.provider).toBe("openai");
    expect(content?.model).toBe("gpt-4o-mini");
    // Both initial and repair calls count toward tokens on the FAILED record.
    expect(content?.tokensIn).toBe(200);
    expect(content?.tokensOut).toBe(100);
    const issues = content?.issues as any;
    expect(issues.costEstimate).toBeNull();
    expect(issues.debugOutput).toBeTruthy();
    expect(Buffer.byteLength(issues.debugOutput, "utf8")).toBeLessThanOrEqual(20 * 1024 + 64);
    expect(issues.debugOutput).not.toContain(canary);
    expect(issues.validationErrors.some((e: string) => e.includes("imageAlt: Expected string, received array"))).toBe(true);

    // Exactly two LlmCall rows (initial + repair) carrying their token counts, no phantom 422 row.
    const calls = await prisma.llmCall.findMany();
    expect(calls).toHaveLength(2);
    expect(calls.reduce((s, c) => s + c.inputTokens, 0)).toBe(200);
    expect(calls.reduce((s, c) => s + c.outputTokens, 0)).toBe(100);

    // Startup validation exposes only the final endpoint path, never credentials.
    expect(llmEndpointPath({ provider: "openai", baseUrl: `${baseUrl}/v1`, model: "gpt-4o-mini" })).toBe(
      `${baseUrl}/v1/chat/completions`
    );
  });

  it("scrubs secrets echoed in malformed JSON SyntaxError snippets from FAILED reason and logs", async () => {
    const canary = ["sk", "-", "syntaxSnippetCanary44556677"].join("");
    nextResponse = () => openAiReply(`{"unterminated": "${canary}`); // invalid JSON quoting canary
    const provider = withResilience(
      new OpenAICompatibleProvider({ provider: "openai", model: "gpt-4o-mini", apiKey: "k", baseUrl }),
      "gpt-4o-mini",
      { maxRetries: 0, maxConcurrency: 1 }
    );
    const { site, item } = await seedGenerationFixture();
    await expect(new GenerationService(provider as any).run({ siteId: site.id, productId: item.externalId })).rejects.toThrow();

    const updated = await prisma.item.findUnique({ where: { id: item.id } });
    expect(updated?.status).toBe("FAILED");
    expect(updated?.lastError).not.toContain(canary);
    const content = await prisma.generatedContent.findFirst({ where: { itemId: item.id } });
    const issues = content?.issues as any;
    expect(JSON.stringify(issues.errors)).not.toContain(canary);
    expect(issues.debugOutput).not.toContain(canary);
    expect(JSON.stringify(issues)).not.toContain(canary);
  });

  it("scrubSecrets and toDebugOutput truncate to 20 KB and redact canaries", () => {
    const canary = ["sk", "-", "canaryScrubTest77665544"].join("");
    const out = toDebugOutput(`${canary} ` + "A".repeat(30 * 1024));
    expect(out).not.toContain(canary);
    expect(out).toContain("[REDACTED]");
    expect(out).toContain("[TRUNCATED]");
    expect(Buffer.byteLength(out!, "utf8")).toBeLessThanOrEqual(20 * 1024 + 64);
    expect(scrubSecrets(`Bearer ${canary}`)).not.toContain(canary);
  });

  it("GenerationService persists valid output with prompt schema and cost", async () => {
    nextResponse = () => openAiReply(CODE_FENCED);
    const provider = withResilience(
      new OpenAICompatibleProvider({ provider: "openai", model: "gpt-4o-mini", apiKey: "k", baseUrl }),
      "gpt-4o-mini",
      { maxRetries: 0, maxConcurrency: 1 }
    );
    const { site, item } = await seedGenerationFixture();
    const dry = await new GenerationService(provider as any).run({
      siteId: site.id,
      productId: item.externalId,
      dryRun: true,
    });
    if ("dryRun" in dry) {
      expect(dry.system).toContain(JSON.stringify(aiGenerationOutputJsonSchema, null, 2));
      expect(dry.system).toContain(JSON.stringify(aiGenerationOutputExample, null, 2));
      expect(dry.system).toContain("AI prompt version: 2");
    }
    const result = await new GenerationService(provider as any).run({ siteId: site.id, productId: item.externalId });
    expect("output" in result && result.output.imageAlt).toBe(VALID.imageAlt);
    expect("costEstimate" in result && typeof result.costEstimate).toBe("number");
  });
});
