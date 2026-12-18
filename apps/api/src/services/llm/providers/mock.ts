import { LLMProvider, LLMRequest, LLMResponse } from "../types";
import { LLMError } from "../errors";

type MockResponse = {
  text?: string;
  usage?: { inputTokens: number; outputTokens: number };
  model?: string;
  latencyMs?: number;
  fail?: Error;
};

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

    if (this.responses.length === 0) {
      throw new LLMError("No mock responses configured", { retryable: false });
    }

    const index = Math.min(this.callCount, this.responses.length - 1);
    const response = this.responses[index];
    this.callCount++;

    if (response.fail) {
      throw response.fail;
    }

    return {
      text: response.text ?? `mock response ${this.callCount}`,
      usage: response.usage ?? { inputTokens: 10, outputTokens: 5 },
      model: response.model ?? "mock-model",
      provider: "mock",
      latencyMs: response.latencyMs ?? 0,
    };
  }
}
