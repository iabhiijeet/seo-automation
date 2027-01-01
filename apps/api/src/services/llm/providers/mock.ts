import { LLMProvider, LLMRequest, LLMResponse, JsonMode, StructuredFormat } from "../types";

type MockResponse = {
  text?: string;
  usage?: { inputTokens: number; outputTokens: number };
  model?: string;
  latencyMs?: number;
  fail?: Error;
};

export interface MockProviderOptions {
  /** Simulated structured-output strategy; defaults to "auto". */
  jsonMode?: JsonMode;
  /** Simulate a 400 rejection of response_format json_schema once per model. */
  rejectJsonSchema?: boolean;
  /** Force a specific reported structured format (for testing all provider modes). */
  mode?: StructuredFormat;
}

const DEFAULT_MOCK_TEXT = JSON.stringify({
  seoTitle: "Mock Product SEO Title",
  metaDescription: "Mock meta description for the product.",
  primaryKeyword: "mock product",
  secondaryKeywords: ["mock", "product"],
  longTailQueries: ["mock product buy", "mock product review"],
  descriptionHtml: "<p>Mock product description.</p>",
  shortDescriptionHtml: "<p>Short mock description.</p>",
  imageAlt: "Mock product image",
  faqs: [{ question: "Is this a mock?", answer: "Yes." }],
  qa: {
    category: "mock",
    searchIntent: "informational",
    sourcesUsed: [],
    linksUsed: [],
    linksExcluded: [],
    unverified: [],
    needsHumanReview: ["mock provider used"],
  },
});

const REJECTED = new Set<string>();

export function _resetMockJsonSchemaFallbackForTest(): void {
  REJECTED.clear();
}

export class MockProvider implements LLMProvider {
  readonly name = "mock";
  private responses: MockResponse[];
  private callCount = 0;
  private callHistory: LLMRequest[] = [];
  private readonly opts: MockProviderOptions;

  constructor(responses: MockResponse[] = [], opts: MockProviderOptions = {}) {
    this.responses = responses;
    this.opts = opts;
  }

  setResponses(responses: MockResponse[]): void {
    this.responses = responses;
    this.callCount = 0;
    this.callHistory = [];
  }

  getCallHistory(): LLMRequest[] {
    return this.callHistory;
  }

  reset(): void {
    this.callCount = 0;
    this.callHistory = [];
  }

  private chooseFormat(req: LLMRequest): StructuredFormat | undefined {
    if (this.opts.mode) return this.opts.mode;
    if (!req.jsonSchema) return undefined;
    const key = "mock:mock-model";
    if (this.opts.jsonMode === "json_object" || REJECTED.has(key)) return "json_object";
    return "json_schema";
  }

  async generate(req: LLMRequest): Promise<LLMResponse> {
    this.callHistory.push(req);
    let format = this.chooseFormat(req);
    if (this.opts.rejectJsonSchema && format === "json_schema") {
      REJECTED.add("mock:mock-model");
      format = "json_object"; // simulate one-time 400 -> remembered fallback
    }

    const response =
      this.responses.length > 0
        ? this.responses[Math.min(this.callCount, this.responses.length - 1)]
        : { text: DEFAULT_MOCK_TEXT };
    this.callCount++;

    if (response.fail) {
      throw response.fail;
    }

    return {
      text: response.text ?? DEFAULT_MOCK_TEXT,
      usage: response.usage ?? { inputTokens: 10, outputTokens: 5 },
      model: response.model ?? "mock-model",
      provider: "mock",
      latencyMs: response.latencyMs ?? 0,
      format,
    };
  }
}
