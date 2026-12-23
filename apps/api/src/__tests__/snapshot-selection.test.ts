import { describe, it, expect } from "vitest";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);
import { prisma } from "../lib/db";
import { encryptJson } from "../lib/crypto";
import {
  countItemsWithoutOriginalSnapshot,
  selectItemsWithoutOriginalSnapshot,
  selectItemsNeedingGeneration,
} from "../services/itemSelection";
import { FakeHttpServer } from "../connectors/__tests__/fake-server";

async function runCli(script: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("npx", ["tsx", script, ...args], {
    cwd: process.cwd(),
    env: { ...process.env },
    encoding: "utf8",
  });
  return stdout;
}

async function createSiteWithItems(
  baseUrl: string,
  count: number,
  options: { snapshotsForFirst?: number; generatedForFirst?: number } = {}
) {
  const workspace = await prisma.workspace.create({ data: { name: "Snapshot Selection Workspace" } });
  const site = await prisma.site.create({
    data: {
      workspaceId: workspace.id,
      name: "Snapshot Selection Site",
      baseUrl,
      platform: "WOOCOMMERCE",
      seoPlugin: "RANKMATH",
      encryptedCredentials: encryptJson({
        consumerKey: "ck_test_key",
        consumerSecret: "cs_test_secret",
      }),
    },
  });

  const items = [];
  for (let i = 0; i < count; i++) {
    // Distinct createdAt so ordering by createdAt is deterministic.
    const item = await prisma.item.create({
      data: {
        siteId: site.id,
        externalId: `p${i + 1}`,
        contentType: "product",
        title: `Product ${i + 1}`,
        slug: `product-${i + 1}`,
        url: `${baseUrl}/product/product-${i + 1}`,
        status: "PENDING",
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
        updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
      },
    });
    items.push(item);
  }

  for (let i = 0; i < (options.snapshotsForFirst ?? 0); i++) {
    await prisma.snapshot.create({
      data: {
        itemId: items[i].id,
        capturedAt: new Date(Date.UTC(2026, 0, 2, 0, 0, i)),
        normalized: {
          externalId: items[i].externalId,
          contentType: "product",
          title: items[i].title,
          slug: items[i].slug,
          url: items[i].url,
          descriptionHtml: "",
          shortDescription: "",
          category: [],
          brand: null,
          sku: null,
          attributes: [],
          images: [],
          seo: { title: "", description: "", focusKeyword: "" },
          extra: {},
        },
        raw: { id: 100 + i },
      },
    });
  }

  for (let i = 0; i < (options.generatedForFirst ?? 0); i++) {
    await prisma.generatedContent.create({
      data: {
        itemId: items[i].id,
        version: 1,
        fields: {},
        provider: "mock",
        model: "mock-model",
        promptVersion: 1,
        status: "VALID",
      } as any,
    });
  }

  return { site, items };
}

describe("Items still needing X: NOT EXISTS before LIMIT", () => {
  it("selects only items without an original snapshot, ordered by createdAt, then applies limit", async () => {
    const { site, items } = await createSiteWithItems("http://localhost:39991", 5, {
      snapshotsForFirst: 3,
    });

    const selected = await selectItemsWithoutOriginalSnapshot(site.id, 3);
    expect(selected).toEqual([items[3].id, items[4].id]);
    expect(await countItemsWithoutOriginalSnapshot(site.id)).toBe(2);
  });

  it("snapshot:fetch --limit 3 processes the 2 items without snapshots, reports nothing else remains, and is idempotent", async () => {
    const fake = new FakeHttpServer();
    await fake.start();
    const baseUrl = fake.url;
    for (let i = 1; i <= 5; i++) {
      fake.get(`/wp-json/wc/v3/products/p${i}`, (_url, _body) => ({
        status: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: `p${i}`,
          name: `Product ${i}`,
          slug: `product-${i}`,
          permalink: `${baseUrl}/product/product-${i}`,
          description: "<p>desc</p>",
          short_description: "short",
          type: "simple",
          status: "publish",
          categories: [],
          attributes: [],
          images: [],
          meta_data: [],
        }),
      }));
    }

    try {
      const { site } = await createSiteWithItems(baseUrl, 5, { snapshotsForFirst: 3 });

      const first = await runCli("scripts/snapshot-fetch.ts", ["--site", site.id, "--limit", "3"]);
      expect(first).toContain("2 items without snapshots");
      expect(first).toContain("Nothing else remains: all items have an original snapshot.");

      const items = await prisma.item.findMany({ where: { siteId: site.id }, orderBy: { externalId: "asc" } });
      expect(items.every((i) => i.status === "PENDING")).toBe(true);

      const snapshotsAfterFirst = await prisma.snapshot.findMany({ where: { item: { siteId: site.id } } });
      expect(snapshotsAfterFirst).toHaveLength(5);
      const byItem = new Map<string, number>();
      for (const s of snapshotsAfterFirst) byItem.set(s.itemId, (byItem.get(s.itemId) ?? 0) + 1);
      expect([...byItem.values()]).toEqual([1, 1, 1, 1, 1]);

      const second = await runCli("scripts/snapshot-fetch.ts", ["--site", site.id, "--limit", "3"]);
      expect(second).toContain("0 items without snapshots");
      expect(second).toContain("Nothing else remains: all items have an original snapshot.");
      expect(await prisma.snapshot.count({ where: { item: { siteId: site.id } } })).toBe(5);
    } finally {
      await fake.stop();
    }
  }, 30000);

  it("selectItemsNeedingGeneration applies EXISTS/NOT EXISTS before limit", async () => {
    const { site, items } = await createSiteWithItems("http://localhost:39992", 5, {
      snapshotsForFirst: 4,
      generatedForFirst: 2,
    });

    // Items 3 and 4 have snapshots but no generated content yet.
    const selected = await selectItemsNeedingGeneration(site.id, { limit: 1 });
    expect(selected).toEqual([items[2].id]);
  });

  it("ai:batch --limit 2 generates content only for items with snapshots and no prior content", async () => {
    const { site, items } = await createSiteWithItems("http://localhost:39993", 5, {
      snapshotsForFirst: 4,
      generatedForFirst: 2,
    });

    const before = await prisma.generatedContent.findMany({
      where: { item: { siteId: site.id } },
      select: { id: true },
    });
    const beforeIds = new Set(before.map((g) => g.id));

    const out = await runCli("scripts/ai-batch.ts", [site.id, "--limit", "2"]);
    expect(out).toContain("2 product(s)");
    expect(out).toContain("Skipped (no snapshot): 0");

    const generated = await prisma.generatedContent.findMany({
      where: { item: { siteId: site.id } },
      select: { id: true, itemId: true },
    });
    expect(generated.filter((g) => !beforeIds.has(g.id)).map((g) => g.itemId).sort()).toEqual(
      [items[2].id, items[3].id].sort()
    );
    expect(generated).toHaveLength(4);
  }, 30000);
});
