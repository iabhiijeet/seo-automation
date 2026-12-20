import { describe, it, expect, afterEach } from "vitest";
import { prisma } from "../../lib/db";
import {
  createBatch,
  getBatch,
  listBatches,
  getBatchItems,
  pauseBatch,
  resumeBatch,
  cancelBatch,
  retryFailedBatch,
} from "../batches";
import { getQueue } from "../queues";
import { createWorkspaceWithUser, createSite, createItem, createApprovedContent } from "./helpers";

const originalProvider = process.env.LLM_PROVIDER;
const originalModel = process.env.LLM_MODEL;
const originalLivePublish = process.env.ALLOW_LIVE_PUBLISH;
afterEach(() => {
  process.env.LLM_PROVIDER = originalProvider;
  process.env.LLM_MODEL = originalModel;
  if (originalLivePublish === undefined) delete process.env.ALLOW_LIVE_PUBLISH;
  else process.env.ALLOW_LIVE_PUBLISH = originalLivePublish;
});

/** Narrow the createBatch union to the non-dryRun variant. */
function batchOf(result: Awaited<ReturnType<typeof createBatch>>) {
  if (result.dryRun || !result.batch) throw new Error("expected a created batch, got a dry run");
  return result.batch;
}

describe("Batch creation and lifecycle", () => {
  it("FETCH dryRun reports eligibility and creates no jobs", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    await createItem(site.id, "p1", "PENDING");
    await createItem(site.id, "f1", "FAILED");
    await createItem(site.id, "a1", "APPROVED");

    const result = await createBatch(workspace.id, { siteId: site.id, step: "FETCH", dryRun: true });
    expect(result).toMatchObject({ dryRun: true, eligible: 2 });
    expect(result.skipped).toEqual({ ineligible_or_filtered: 0 });
    expect(await prisma.batch.count()).toBe(0);
    expect(await getQueue("fetch").getJobCountByTypes("waiting", "delayed")).toBe(0);
  });

  it("FETCH respects maxItems and never enqueues items further along", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await createItem(site.id, `p${i}`, "PENDING")).id);
    await createItem(site.id, "published", "PUBLISHED");
    await createItem(site.id, "awaiting", "AWAITING_APPROVAL");

    const result = await createBatch(workspace.id, { siteId: site.id, step: "FETCH", maxItems: 2 });
    expect(batchOf(result).counts.QUEUED).toBe(2);
    const items = await prisma.batchItem.findMany({ where: { batchId: batchOf(result).id } });
    expect(items.every((i) => ids.includes(i.itemId))).toBe(true);
    expect(items.some((i) => i.itemId.includes("published"))).toBe(false);
  });

  it("GENERATE refuses APPROVED/PUBLISHING/PUBLISHED and defaults to max 200", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    await createItem(site.id, "ok", "PENDING");
    await createItem(site.id, "bad-approved", "APPROVED");
    await createItem(site.id, "bad-publishing", "PUBLISHING");
    await createItem(site.id, "bad-published", "PUBLISHED");

    const result = await createBatch(workspace.id, { siteId: site.id, step: "GENERATE" });
    expect(batchOf(result).maxItems).toBe(200);
    expect(batchOf(result).counts.QUEUED).toBe(1);
    const dry = await createBatch(workspace.id, {
      siteId: site.id,
      step: "GENERATE",
      itemIds: ["does-not-exist"],
      dryRun: true,
    });
    expect(dry.skipped).toMatchObject({ not_found: 1 });
  });

  it("GENERATE refuses when the estimated cost exceeds the cap", async () => {
    process.env.LLM_PROVIDER = "openai";
    process.env.LLM_MODEL = "gpt-4o";
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    for (let i = 0; i < 10; i++) await createItem(site.id, `gen${i}`, "PENDING");

    await expect(
      createBatch(workspace.id, { siteId: site.id, step: "GENERATE", costCap: 0.01 })
    ).rejects.toThrow(/Estimated cost .* exceeds cap/);
    // A dry-run still returns the estimate (used by the UI preview).
    const dry = await createBatch(workspace.id, { siteId: site.id, step: "GENERATE", dryRun: true });
    expect(dry.costEstimate).toBeGreaterThan(0);
  });

  it("GENERATE refuses an unknown model unless maxItems is given", async () => {
    process.env.LLM_PROVIDER = "openai";
    process.env.LLM_MODEL = "no-such-model";
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    await createItem(site.id, "g", "PENDING");

    await expect(createBatch(workspace.id, { siteId: site.id, step: "GENERATE" })).rejects.toThrow(
      /Cost estimate unavailable/
    );
    await expect(
      createBatch(workspace.id, { siteId: site.id, step: "GENERATE", maxItems: 1 })
    ).resolves.toBeTruthy();
  });

  it("PUBLISH only accepts APPROVED items and defaults to max 50", async () => {
    process.env.ALLOW_LIVE_PUBLISH = "true";
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const approved = await createItem(site.id, "approved", "APPROVED");
    await createApprovedContent(approved.id);
    await createItem(site.id, "pending", "PENDING");
    await createItem(site.id, "published", "PUBLISHED");

    const result = await createBatch(workspace.id, { siteId: site.id, step: "PUBLISH" });
    expect(batchOf(result).maxItems).toBe(50);
    expect(batchOf(result).counts.QUEUED).toBe(1);
  });

  it("PUBLISH refuses when ALLOW_LIVE_PUBLISH is false for a non-fake connector", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id, { platform: "WOOCOMMERCE" });
    const approved = await createItem(site.id, "approved", "APPROVED");
    await createApprovedContent(approved.id);
    delete process.env.ALLOW_LIVE_PUBLISH;

    await expect(createBatch(workspace.id, { siteId: site.id, step: "PUBLISH" })).rejects.toThrow(
      /ALLOW_LIVE_PUBLISH/
    );
  });

  it("supports pause, resume, cancel and retry-failed", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const a = await createItem(site.id, "a", "PENDING");
    const b = await createItem(site.id, "b", "PENDING");
    const c = await createItem(site.id, "c", "PENDING");
    const batch = await createBatch(workspace.id, { siteId: site.id, step: "FETCH" });

    const paused = await pauseBatch(workspace.id, batchOf(batch).id);
    expect(paused.status).toBe("PAUSED");
    const resumed = await resumeBatch(workspace.id, batchOf(batch).id);
    expect(resumed.status).toBe("RUNNING");

    // Simulate a failed item to test retry-failed.
    await prisma.batchItem.update({
      where: { batchId_itemId: { batchId: batchOf(batch).id, itemId: b.id } },
      data: { status: "FAILED", error: "boom" },
    });
    await prisma.batch.update({ where: { id: batchOf(batch).id }, data: { status: "FAILED" } });
    const retry = await retryFailedBatch(workspace.id, batchOf(batch).id);
    expect(retry.retried).toBe(1);
    expect(retry.batch.counts.QUEUED).toBeGreaterThanOrEqual(1);

    const cancelled = await cancelBatch(workspace.id, batchOf(batch).id);
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.counts.SKIPPED).toBeGreaterThanOrEqual(1);
    expect(await getQueue("fetch").getJobCountByTypes("waiting", "delayed")).toBe(0);
    expect(a.id && c.id).toBeTruthy();
  });

  it("is workspace scoped on create, get and list", async () => {
    const { workspace } = await createWorkspaceWithUser("owner-one@test.com");
    const { workspace: other } = await createWorkspaceWithUser("owner-two@test.com");
    const site = await createSite(workspace.id);
    await createItem(site.id, "own", "PENDING");
    const batch = await createBatch(workspace.id, { siteId: site.id, step: "FETCH" });

    await expect(createBatch(other.id, { siteId: site.id, step: "FETCH" })).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(getBatch(other.id, batchOf(batch).id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await listBatches(other.id, {})).items).toHaveLength(0);
    expect((await listBatches(workspace.id, {})).items).toHaveLength(1);
    await expect(getBatchItems(other.id, batchOf(batch).id, {})).rejects.toMatchObject({ statusCode: 404 });
  });

  it("never exposes secrets in batch responses", async () => {
    const { workspace } = await createWorkspaceWithUser("canary-owner@test.com");
    const site = await prisma.site.create({
      data: {
        workspaceId: workspace.id,
        name: "Canary",
        baseUrl: "https://canary.example.com",
        platform: "WOOCOMMERCE",
        encryptedCredentials: "CANARY_SECRET_DO_NOT_LEAK",
      },
    });
    await createItem(site.id, "c", "PENDING");
    const batch = await createBatch(workspace.id, { siteId: site.id, step: "FETCH" });
    const response = JSON.stringify({
      batch,
      listed: await listBatches(workspace.id, {}),
      detail: await getBatch(workspace.id, batchOf(batch).id),
      items: await getBatchItems(workspace.id, batchOf(batch).id, {}),
    });
    expect(response).not.toContain("CANARY_SECRET_DO_NOT_LEAK");
  });
});
