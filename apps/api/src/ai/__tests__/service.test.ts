import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "../../lib/db";
import { GenerationService } from "../service";
import { MockProvider } from "../../services/llm/providers/mock";
import type { AiGenerationOutput } from "@siteseo/shared";

const VALID_OUTPUT: AiGenerationOutput = {
  seoTitle: "Drools Kitten Food",
  metaDescription: "A short meta description.",
  primaryKeyword: "drools kitten food",
  secondaryKeywords: ["kitten food"],
  longTailQueries: ["buy drools kitten food"],
  descriptionHtml: "<p>Great food.</p>",
  imageAlt: "Kitten food",
  faqs: [{ question: "Is it good?", answer: "Yes." }],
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

function makeMock(text: string): MockProvider {
  return new MockProvider([{ text, usage: { inputTokens: 10, outputTokens: 5 } }]);
}

async function seed() {
  const workspace = await prisma.workspace.create({
    data: { id: "workspace-test", name: "Test Workspace" },
  });
  const site = await prisma.site.create({
    data: {
      id: "site-test",
      workspaceId: workspace.id,
      name: "Test Store",
      baseUrl: "https://test.store",
      platform: "WOOCOMMERCE",
      seoPlugin: "RANKMATH",
    },
  });
  const item = await prisma.item.create({
    data: {
      id: "item-test",
      siteId: site.id,
      externalId: "prod-1",
      contentType: "product",
      title: "Drools Kitten Food",
      status: "PENDING",
    },
  });
  const snapshot = await prisma.snapshot.create({
    data: {
      id: "snapshot-test",
      itemId: item.id,
      capturedAt: new Date(),
      normalized: {
        externalId: "prod-1",
        title: "Drools Kitten Food",
        brand: "Drools",
        category: ["Cat Food"],
        attributes: [],
        descriptionHtml: "<p>Great food.</p>",
        shortDescription: "Great food.",
        seo: { title: "Old", description: "Old", focusKeyword: "drools kitten food" },
        images: [{ ref: "img1", url: "https://example.com/img.png", alt: "", position: 1 }],
        sku: "SKU-1",
      },
      raw: {},
    },
  });
  return { site, item, snapshot, workspace };
}

async function truncateGeneratedContent() {
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE "generated_content" RESTART IDENTITY CASCADE`);
}

describe("GenerationService", () => {
  beforeEach(async () => {
    await truncateGeneratedContent();
  });
  afterEach(async () => {
    await truncateGeneratedContent();
    await prisma.$disconnect();
  });

  it("happy path: creates VALID GeneratedContent and sets Item AWAITING_APPROVAL", async () => {
    const { item } = await seed();
    const provider = makeMock(JSON.stringify(VALID_OUTPUT));
    const service = new GenerationService(provider as any);

    const result = await (service as any).run({
      siteId: "site-test",
      productId: "prod-1",
    });

    expect(result.validatorResult.passed).toBe(true);
    expect(result.provider).toBe("mock");
    expect(result.output.seoTitle).toBe("Drools Kitten Food");
    expect(typeof result.costEstimate).toBe("number");
    expect(provider.getCallHistory()).toHaveLength(1);

    const contents = await prisma.generatedContent.findMany({ where: { itemId: item.id } });
    expect(contents).toHaveLength(1);
    expect(contents[0].status).toBe("VALID");
    expect(contents[0].version).toBe(1);

    const updatedItem = await prisma.item.findUnique({ where: { id: item.id } });
    expect(updatedItem?.status).toBe("AWAITING_APPROVAL");
  });

  it("idempotency: same input returns existing content, no extra LLM call", async () => {
    const { item } = await seed();
    const provider = makeMock(JSON.stringify(VALID_OUTPUT));
    const service = new GenerationService(provider as any);

    await service.run({ siteId: "site-test", productId: "prod-1" });
    await service.run({ siteId: "site-test", productId: "prod-1" });

    expect(provider.getCallHistory()).toHaveLength(1);
    const contents = await prisma.generatedContent.findMany({ where: { itemId: item.id } });
    expect(contents).toHaveLength(1);
  });

  it("force regenerate creates a new version and calls LLM again", async () => {
    const { item } = await seed();
    const provider = makeMock(JSON.stringify(VALID_OUTPUT));
    const service = new GenerationService(provider as any);

    await service.run({ siteId: "site-test", productId: "prod-1", force: true });
    await service.run({ siteId: "site-test", productId: "prod-1", force: true });

    expect(provider.getCallHistory()).toHaveLength(2);
    const contents = await prisma.generatedContent.findMany({ where: { itemId: item.id }, orderBy: { version: "asc" } });
    expect(contents).toHaveLength(2);
    expect(contents.map((c) => c.version)).toEqual([1, 2]);
  });

  it("hard failure: LLM throw records INVALID content, sets Item FAILED and rethrows", async () => {
    const { item } = await seed();
    const provider = new MockProvider([{ fail: new Error("boom") } as any]);
    const service = new GenerationService(provider as any);

    await expect(service.run({ siteId: "site-test", productId: "prod-1" })).rejects.toThrow("boom");

    const contents = await prisma.generatedContent.findMany({ where: { itemId: item.id } });
    expect(contents).toHaveLength(1);
    expect(contents[0].status).toBe("INVALID");

    const updatedItem = await prisma.item.findUnique({ where: { id: item.id } });
    expect(updatedItem?.status).toBe("FAILED");
    expect(updatedItem?.lastError).toBe("boom");
  });

  it("dry run: returns prompts, no LLM call, no content", async () => {
    const { item } = await seed();
    const provider = makeMock(JSON.stringify(VALID_OUTPUT));
    const service = new GenerationService(provider as any);

    const result = await service.run({
      siteId: "site-test",
      productId: "prod-1",
      dryRun: true,
    });

    expect("dryRun" in result).toBe(true);
    if ("dryRun" in result) {
      expect(result.system).toContain("AI prompt version: 1");
      expect(result.user).toContain("Drools Kitten Food");
      expect(result.links).toEqual([]);
    }
    expect(provider.getCallHistory()).toHaveLength(0);
    const contents = await prisma.generatedContent.findMany({ where: { itemId: item.id } });
    expect(contents).toHaveLength(0);
  });

  it("missing site throws", async () => {
    const provider = makeMock(JSON.stringify(VALID_OUTPUT));
    const service = new GenerationService(provider as any);
    await expect(service.run({ siteId: "nope", productId: "prod-1" })).rejects.toThrow("Site not found");
  });

  it("missing product throws", async () => {
    await seed();
    const provider = makeMock(JSON.stringify(VALID_OUTPUT));
    const service = new GenerationService(provider as any);
    await expect(service.run({ siteId: "site-test", productId: "nope" })).rejects.toThrow("Product not found");
  });

  it("missing snapshot throws", async () => {
    await seed();
    await prisma.snapshot.deleteMany({ where: { itemId: "item-test" } });
    const provider = makeMock(JSON.stringify(VALID_OUTPUT));
    const service = new GenerationService(provider as any);
    await expect(service.run({ siteId: "site-test", productId: "prod-1" })).rejects.toThrow("No snapshot found");
  });

  it("low-trust existing description is marked in the prompt", async () => {
    const { item: _item } = await seed();
    const provider = makeMock(JSON.stringify(VALID_OUTPUT));
    const service = new GenerationService(provider as any);

    const result = await (service as any).run({
      siteId: "site-test",
      productId: "prod-1",
      dryRun: true,
    });

    expect("dryRun" in result && result.user).toContain("LOW-TRUST existing description");
  });
});
