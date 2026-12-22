import { describe, it, expect, beforeEach, afterEach, beforeAll } from "vitest";
import { prisma } from "../../lib/db";
import { defaultRegistry } from "../../connectors/registry";
import { FakeConnector } from "../../connectors/__tests__/fake-connector";
import type { SiteConfig } from "../../connectors/types";
import { upsertLinkTargets, resolveLinkTargets, getLinkCandidates } from "../linkTargets";
import type { NormalizedItem } from "@siteseo/shared";

const BASE_URL = "https://shop.test";

function makeItem(externalId: string, title: string, slug: string, _status?: string): NormalizedItem {
  return {
    externalId,
    title,
    slug,
    url: `${BASE_URL}/${slug}`,
    descriptionHtml: "",
    shortDescription: "",
    category: [] as string[],
    brand: null,
    sku: null,
    attributes: [],
    images: [],
    seo: { title: "", description: "", focusKeyword: "" },
    extra: {},
  } as unknown as NormalizedItem;
}

let fake: FakeConnector;

beforeAll(() => {
  defaultRegistry.register("GENERIC", (_config: SiteConfig) => fake);
});

async function seed() {
  const workspace = await prisma.workspace.create({ data: { id: "w-lt", name: "LT" } });
  const site = await prisma.site.create({
    data: {
      id: "site-lt",
      workspaceId: workspace.id,
      name: "LT Store",
      baseUrl: BASE_URL,
      platform: "GENERIC" as any,
      seoPlugin: "NONE" as any,
    },
  });
  const item = await prisma.item.create({
    data: {
      id: "item-lt",
      siteId: site.id,
      externalId: "self-1",
      contentType: "product",
      title: "Self Product",
      url: `${BASE_URL}/self/`,
      status: "PENDING",
    },
  });
  return { site, item };
}

async function truncateAll() {
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE "item_link_targets", "generated_content", "snapshots", "items", "sites", "workspaces" RESTART IDENTITY CASCADE`
  );
}

describe("linkTargets service", () => {
  beforeEach(async () => {
    await truncateAll();
    fake = new FakeConnector(
      { id: "site-lt", baseUrl: BASE_URL, platform: "FAKE", rateLimitPerMin: 100, concurrency: 5 },
      {},
      {
        items: new Map([
          ["t1", makeItem("t1", "Target One", "target-one")],
          ["t2", makeItem("t2", "Target Two", "target-two")],
          ["d1", makeItem("d1", "Draft Target", "draft-target")],
          ["a1", makeItem("a1", "Ambiguous Target", "ambig")],
        ]),
        itemStatus: { t1: "publish", t2: "publish", d1: "draft", a1: "publish" },
        ambiguousExternalId: "a1",
      }
    );
  });
  afterEach(async () => {
    await truncateAll();
    await prisma.$disconnect();
  });

  it("stores PENDING targets, dedupes, removes self, caps and reports dropped", async () => {
    const { item } = await seed();
    const res = await upsertLinkTargets({
      itemId: item.id,
      siteId: siteId(),
      rawLinks: "https://shop.test/target-one/ https://shop.test/target-two/ https://shop.test/self/ https://other.test/x https://shop.test/target-one/",
      source: "test",
      itemUrl: `${BASE_URL}/self/`,
    });
    expect(res.added).toBe(2);
    expect(res.dropped).toBeGreaterThanOrEqual(2);
    const targets = await prisma.itemLinkTarget.findMany({ where: { itemId: item.id } });
    expect(targets).toHaveLength(2);
    expect(targets.every((t) => t.status === "PENDING")).toBe(true);
  });

  it("re-import is idempotent and marks removed as EXCLUDED", async () => {
    const { item } = await seed();
    await upsertLinkTargets({
      itemId: item.id,
      siteId: siteId(),
      rawLinks: "https://shop.test/target-one/ https://shop.test/target-two/",
      source: "test",
    });
    // re-import same → no new
    const again = await upsertLinkTargets({
      itemId: item.id,
      siteId: siteId(),
      rawLinks: "https://shop.test/target-one/ https://shop.test/target-two/",
      source: "test",
    });
    expect(again.added).toBe(0);
    // remove target-two → EXCLUDED
    const third = await upsertLinkTargets({
      itemId: item.id,
      siteId: siteId(),
      rawLinks: "https://shop.test/target-one/",
      source: "test",
    });
    expect(third.excluded).toBe(1);
    const t2 = await prisma.itemLinkTarget.findFirst({ where: { targetUrl: "https://shop.test/target-two" } });
    expect(t2?.status).toBe("EXCLUDED");
    expect(t2?.reason).toBe("removed from source");
  });

  it("resolves targets, marks not-found/ambiguous/unpublished appropriately", async () => {
    const { item } = await seed();
    await upsertLinkTargets({
      itemId: item.id,
      siteId: siteId(),
      rawLinks: "https://shop.test/target-one/ https://shop.test/missing/ https://shop.test/ambig/ https://shop.test/draft-target/",
      source: "test",
    });
    const res = await resolveLinkTargets(item.id, siteId());
    expect(res.resolved).toBe(1);
    expect(res.unresolved).toBe(2); // missing + ambiguous
    expect(res.excluded).toBe(1); // draft

    const byUrl = new Map(
      (await prisma.itemLinkTarget.findMany({ where: { itemId: item.id } })).map((t) => [t.targetUrl, t])
    );
    expect(byUrl.get("https://shop.test/target-one")?.status).toBe("RESOLVED");
    expect(byUrl.get("https://shop.test/target-one")?.targetExternalId).toBe("t1");
    expect(byUrl.get("https://shop.test/target-one")?.targetTitle).toBe("Target One");
    expect(byUrl.get("https://shop.test/missing")?.status).toBe("UNRESOLVED");
    expect(byUrl.get("https://shop.test/ambig")?.status).toBe("UNRESOLVED");
    expect(byUrl.get("https://shop.test/draft-target")?.status).toBe("EXCLUDED");
  });

  it("getLinkCandidates returns RESOLVED in source order capped at max", async () => {
    const { item } = await seed();
    await upsertLinkTargets({
      itemId: item.id,
      siteId: siteId(),
      rawLinks: "https://shop.test/target-one/ https://shop.test/target-two/",
      source: "test",
    });
    await resolveLinkTargets(item.id, siteId());
    const candidates = await getLinkCandidates(item.id, 8);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toEqual({ url: "https://shop.test/target-one", anchorText: "Target One", externalId: "t1" });
    expect(candidates[1].url).toBe("https://shop.test/target-two");
  });

  it("resolve is idempotent and resumable (does not re-resolve RESOLVED)", async () => {
    const { item } = await seed();
    await upsertLinkTargets({
      itemId: item.id,
      siteId: siteId(),
      rawLinks: "https://shop.test/target-one/",
      source: "test",
    });
    await resolveLinkTargets(item.id, siteId());
    const second = await resolveLinkTargets(item.id, siteId());
    expect(second.resolved).toBe(0);
    expect(second.unresolved).toBe(0);
  });

  it("no connector write method is called during resolve/upsert", async () => {
    const { item } = await seed();
    await upsertLinkTargets({
      itemId: item.id,
      siteId: siteId(),
      rawLinks: "https://shop.test/target-one/",
      source: "test",
    });
    await resolveLinkTargets(item.id, siteId());
    expect(fake.updateCalls).toHaveLength(0);
    expect(fake.updateImageAltCalls).toHaveLength(0);
  });

  it("stores extra columns untouched in Item.sourceMeta", async () => {
    const { item } = await seed();
    await upsertLinkTargets({
      itemId: item.id,
      siteId: siteId(),
      rawLinks: "https://shop.test/target-one/",
      source: "test",
      extraColumns: { brand: "Drools", "Extra Col": "value", secret: "SHOULD-STAY" },
    });
    const refreshed = await prisma.item.findUnique({ where: { id: item.id } });
    expect(refreshed?.sourceMeta).toEqual({ brand: "Drools", "Extra Col": "value", secret: "SHOULD-STAY" });
  });
});

function siteId() {
  return "site-lt";
}
