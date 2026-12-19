import { LLMProvider, LLMRequest, LLMResponse } from "../types";

type MockResponse = {
  text?: string;
  usage?: { inputTokens: number; outputTokens: number };
  model?: string;
  latencyMs?: number;
  fail?: Error;
};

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

export class MockProvider implements LLMProvider {
  readonly name = "mock";
  private responses: MockResponse[] = [];
  private callCount = 0;
  private callHistory: LLMRequest[] = [];

  constructor(responses: MockResponse[] = []) {
    this.responses = responses;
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

  async generate(req: LLMRequest): Promise<LLMResponse> {
    this.callHistory.push(req);

    const response =
      this.responses.length > 0
        ? this.responses[Math.min(this.callCount, this.responses.length - 1)]
        : { text: DEFAULT_MOCK_TEXT };
    this.callCount++;

    if (response.fail) {
      throw response.fail;
    }

    return {
      text: response.text ?? `mock response ${this.callCount + 1}`,
      usage: response.usage ?? { inputTokens: 10, outputTokens: 5 },
      model: response.model ?? "mock-model",
      provider: "mock",
      latencyMs: response.latencyMs ?? 0,
    };
  }
}
