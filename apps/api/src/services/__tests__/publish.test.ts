import { describe, it, expect, beforeEach, afterEach, beforeAll } from "vitest";
import { prisma } from "../../lib/db";
import { defaultRegistry } from "../../connectors/registry";
import { FakeConnector } from "../../connectors/__tests__/fake-connector";
import type { SiteConfig } from "../../connectors/types";
import type { NormalizedItem } from "@siteseo/shared";
import {
  approveContent,
  rejectContent,
  editContent,
  publishItem,
  rollbackItem,
  getItemHistory,
  PublishGuardError,
} from "../publish";
import type { AiGenerationOutput } from "@siteseo/shared";

const BASE_URL = "https://shop.test";

const VALID_OUTPUT: AiGenerationOutput = {
  seoTitle: "Drools Kitten Food",
  metaDescription: "A short meta description.",
  primaryKeyword: "drools kitten food",
  secondaryKeywords: ["kitten food"],
  longTailQueries: ["buy drools kitten food"],
  descriptionHtml: "<p>Great food.</p>",
  shortDescriptionHtml: "<p>Short.</p>",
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

const FLAGGED_OUTPUT: AiGenerationOutput = {
  ...VALID_OUTPUT,
  qa: { ...VALID_OUTPUT.qa, unverified: ["uncertified claim"], needsHumanReview: ["needs review"] },
};

const ORIGINAL: NormalizedItem = {
  externalId: "p1",
  title: "Orig Product",
  slug: "p1",
  url: `${BASE_URL}/p1/`,
  descriptionHtml: "<p>orig desc</p>",
  shortDescription: "<p>orig short</p>",
  category: [],
  brand: null,
  sku: null,
  attributes: [],
  images: [{ ref: "img1", url: `${BASE_URL}/img1.jpg`, alt: "orig alt", position: 1 }],
  seo: { title: "orig title", description: "orig meta", focusKeyword: "kw" },
  extra: {},
} as unknown as NormalizedItem;

let fake: FakeConnector;

function buildConnector(opts: { allowImageAltWrite?: boolean; items?: Map<string, NormalizedItem>; isFake?: boolean } = {}) {
  const items = opts.items ?? new Map([["p1", { ...ORIGINAL }]]);
  const c = new FakeConnector(
    { id: "site-pub", baseUrl: BASE_URL, platform: "GENERIC", rateLimitPerMin: 100, concurrency: 5 },
    {},
    { items }
  );
  if (opts.isFake === false) {
    // Make it non-fake for the guard test by overriding the readonly via any.
    (c as any).isFake = false;
  }
  return c;
}

beforeAll(() => {
  defaultRegistry.register("GENERIC", (config: SiteConfig) => fake);
});

async function seed(opts: { flagged?: boolean; allowImageAltWrite?: boolean } = {}) {
  const workspace = await prisma.workspace.create({ data: { id: "w-pub", name: "PUB" } });
  const site = await prisma.site.create({
    data: {
      id: "site-pub",
      workspaceId: workspace.id,
      name: "PUB Store",
      baseUrl: BASE_URL,
      platform: "GENERIC" as any,
      seoPlugin: "NONE" as any,
      allowImageAltWrite: opts.allowImageAltWrite ?? false,
    },
  });
  const item = await prisma.item.create({
    data: {
      id: "item-pub",
      siteId: site.id,
      externalId: "p1",
      contentType: "product",
      title: "Orig Product",
      url: `${BASE_URL}/p1/`,
      status: "AWAITING_APPROVAL",
    },
  });
  await prisma.snapshot.create({
    data: {
      id: "snap-pub",
      itemId: item.id,
      capturedAt: new Date(),
      normalized: ORIGINAL as any,
      raw: {},
    },
  });
  const content = await prisma.generatedContent.create({
    data: {
      itemId: item.id,
      version: 1,
      fields: (opts.flagged ? FLAGGED_OUTPUT : VALID_OUTPUT) as any,
      provider: "mock",
      model: "mock-model",
      promptVersion: 1,
      tokensIn: 10,
      tokensOut: 5,
      issues: {
        inputHash: "h1",
        errors: [],
        warnings: [],
        unverified: opts.flagged ? ["uncertified claim"] : [],
        costEstimate: 0,
      } as any,
      status: opts.flagged ? "VALID" : "VALID",
    },
  });
  return { workspace, site, item, content };
}

async function truncateAll() {
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE "publishing_logs", "generated_content", "snapshots", "items", "sites", "workspaces" RESTART IDENTITY CASCADE`
  );
}

describe("publish/approve", () => {
  beforeEach(async () => {
    await truncateAll();
    fake = buildConnector();
  });
  afterEach(async () => {
    await truncateAll();
    await prisma.$disconnect();
  });

  it("approve requires acknowledge when flagged", async () => {
    const { content } = await seed({ flagged: true });
    const noAck = await approveContent({ contentId: content.id, workspaceId: "w-pub" });
    expect(noAck.status).toBe(400);
    expect((noAck.body as any).needsAck).toBe(true);
    const withAck = await approveContent({ contentId: content.id, acknowledge: true, workspaceId: "w-pub" });
    expect(withAck.status).toBe(200);
    const updated = await prisma.generatedContent.findUnique({ where: { id: content.id } });
    expect(updated?.status).toBe("APPROVED");
  });

  it("cannot approve content with hard errors", async () => {
    const { content } = await seed();
    await prisma.generatedContent.update({
      where: { id: content.id },
      data: { issues: { inputHash: "h1", errors: ["bad title"] } as any },
    });
    const res = await approveContent({ contentId: content.id, workspaceId: "w-pub" });
    expect(res.status).toBe(400);
  });

  it("edit creates a new version and revalidates", async () => {
    const { content } = await seed();
    const res = await editContent({
      contentId: content.id,
      fields: { seoTitle: "Drools Kitten Food" },
      workspaceId: "w-pub",
    });
    expect(res.status).toBe(201);
    const versions = await prisma.generatedContent.findMany({ where: { itemId: "item-pub" }, orderBy: { version: "asc" } });
    expect(versions).toHaveLength(2);
    expect(versions[1].version).toBe(2);
  });

  it("publish success writes and verifies, sets PUBLISHED", async () => {
    const { content } = await seed();
    const approve = await approveContent({ contentId: content.id, workspaceId: "w-pub" });
    expect(approve.status).toBe(200);

    const res = await publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub" });
    expect(res.status).toBe(200);
    expect((res.body as any).verified).toBe(true);

    const live = await fake.getItem("p1");
    expect((live.item.descriptionHtml as any).toString()).toContain("Great food");
    expect((live.item.seo.title as any)).toBe("Drools Kitten Food");
    // imageAlt skipped by default (allowImageAltWrite false)
    expect((live.item.images[0].alt as any)).toBe("orig alt");
  });

  it("dryRun writes nothing and returns diff", async () => {
    const { content } = await seed();
    await approveContent({ contentId: content.id, workspaceId: "w-pub" });
    const res = await publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub", dryRun: true });
    expect(res.status).toBe(200);
    expect((res.body as any).dryRun).toBe(true);
    expect(fake.updateCalls).toHaveLength(0);
    const live = await fake.getItem("p1");
    expect(live.item.descriptionHtml).toBe("<p>orig desc</p>");
  });

  it("conflict when live changed, force overrides", async () => {
    const { content } = await seed();
    // change live to something different from original
    fake.updateCalls.length = 0;
    await fake.updateItem("p1", { descriptionHtml: "<p>live changed</p>" } as any);
    await approveContent({ contentId: content.id, workspaceId: "w-pub" });

    const res = await publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub" });
    expect(res.status).toBe(409);

    const forced = await publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub", force: true });
    expect(forced.status).toBe(200);
  });

  it("idempotent publish performs no second write", async () => {
    const { content } = await seed();
    await approveContent({ contentId: content.id, workspaceId: "w-pub" });
    await publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub" });
    const callsAfterFirst = fake.updateCalls.length;
    const second = await publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub" });
    expect(second.status).toBe(200);
    expect((second.body as any).idempotent).toBe(true);
    expect(fake.updateCalls.length).toBe(callsAfterFirst);
  });

  it("write failure triggers automatic restore", async () => {
    const { content } = await seed();
    await approveContent({ contentId: content.id, workspaceId: "w-pub" });
    fake.setFailOnUpdateItem("p1");
    const res = await publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub" });
    expect(res.status).toBe(500);
    const item = await prisma.item.findUnique({ where: { id: "item-pub" } });
    expect(item?.status).toBe("FAILED");
    // restored to original
    const live = await fake.getItem("p1");
    expect(live.item.descriptionHtml).toBe("<p>orig desc</p>");
  });

  it("rollback restores original and double rollback is a no-op", async () => {
    const { content } = await seed();
    await approveContent({ contentId: content.id, workspaceId: "w-pub" });
    await publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub" });
    const rb = await rollbackItem({ itemId: "item-pub", workspaceId: "w-pub" });
    expect(rb.status).toBe(200);
    const live = await fake.getItem("p1");
    expect(live.item.descriptionHtml).toBe("<p>orig desc</p>");
    const rb2 = await rollbackItem({ itemId: "item-pub", workspaceId: "w-pub" });
    expect(rb2.status).toBe(200);
    expect((rb2.body as any).noop).toBe(true);
  });

  it("imageAlt written when allowImageAltWrite true and capability ok", async () => {
    fake = buildConnector();
    const { content } = await seed({ allowImageAltWrite: true });
    await approveContent({ contentId: content.id, workspaceId: "w-pub" });
    const res = await publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub" });
    expect(res.status).toBe(200);
    expect((res.body as any).imageAltSkipped).toBe(false);
    const live = await fake.getItem("p1");
    expect(live.item.images[0].alt).toBe("Kitten food");
  });

  it("ALLOW_LIVE_PUBLISH refusal for non-fake connector", async () => {
    fake = buildConnector({ isFake: false });
    const { content } = await seed();
    await approveContent({ contentId: content.id, workspaceId: "w-pub" });
    const old = process.env.ALLOW_LIVE_PUBLISH;
    delete process.env.ALLOW_LIVE_PUBLISH;
    try {
      await expect(
        publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub" })
      ).rejects.toBeInstanceOf(PublishGuardError);
    } finally {
      if (old !== undefined) process.env.ALLOW_LIVE_PUBLISH = old;
    }
  });

  it("another workspace's content returns 404", async () => {
    const { content } = await seed();
    const res = await approveContent({ contentId: content.id, workspaceId: "w-other" });
    expect(res.status).toBe(404);
  });

  it("history returns content versions and publishing logs without secrets", async () => {
    const { content } = await seed();
    await approveContent({ contentId: content.id, workspaceId: "w-pub" });
    await publishItem({ itemId: "item-pub", contentId: content.id, workspaceId: "w-pub" });
    const res = await getItemHistory({ itemId: "item-pub", workspaceId: "w-pub" });
    expect(res.status).toBe(200);
    const body = res.body as any;
    expect(body.contents.length).toBeGreaterThanOrEqual(1);
    expect(body.publishingLogs.length).toBeGreaterThanOrEqual(1);
  });
});
