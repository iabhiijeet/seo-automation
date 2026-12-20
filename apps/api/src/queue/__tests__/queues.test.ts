import { describe, it, expect } from "vitest";
import { getQueue, jobId, enqueueJob, removeQueuedJob, getAllQueues, closeQueues } from "../queues";
import { getRedis, getQueuePrefix } from "../redis";
import { createWorkspaceWithUser, createSite, createItem } from "./helpers";

describe("BullMQ queue plumbing", () => {
  it("uses the three named queues with the configured prefix", () => {
    const names = getAllQueues().map((q) => q.name).sort();
    expect(names).toEqual(["fetch", "generate", "publish"]);
    expect(getQueuePrefix()).toMatch(/^ssa-test:/);
    expect(process.env.REDIS_URL).toMatch(/\/15$/); // isolated test logical DB, never dev data
    expect(getRedis()).toBeTruthy();
  });

  it("builds the jobId as siteId:step:itemId", () => {
    expect(jobId("site-1", "fetch", "item-1")).toBe("site-1:fetch:item-1");
  });

  it("ignores duplicate jobs while one is queued or running", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const item = await createItem(site.id, "ext-dup");

    const payload = { batchId: "batch-1", itemId: item.id, siteId: site.id, step: "fetch" as const };
    const first = await enqueueJob("fetch", payload);
    expect(first.enqueued).toBe(true);
    expect(first.jobId).toBe(`${site.id}:fetch:${item.id}`);

    const second = await enqueueJob("fetch", payload);
    expect(second.enqueued).toBe(false);

    const q = getQueue("fetch");
    expect(await q.getJobCountByTypes("waiting", "delayed")).toBe(1);
    const job = await q.getJob(first.jobId);
    expect(job).toBeTruthy();
  });

  it("job payloads contain only ids/step (no secrets or config)", async () => {
    const { workspace } = await createWorkspaceWithUser();
    // A canary secret stored on the site must never leak into job data.
    const site = await prismaSiteWithCanary(workspace.id);
    const item = await createItem(site.id, "ext-secret");

    const payload = { batchId: "batch-canary", itemId: item.id, siteId: site.id, step: "generate" as const };
    const res = await enqueueJob("generate", payload);
    const job = await getQueue("generate").getJob(res.jobId);

    expect(job?.data).toEqual(payload);
    expect(JSON.stringify(job?.data)).not.toContain("CANARY_SECRET_DO_NOT_LEAK");
    expect(Object.keys(job?.data ?? {})).toEqual(["batchId", "itemId", "siteId", "step"]);
  });

  it("removes only waiting/delayed jobs on cancel", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const item = await createItem(site.id, "ext-cancel");

    await enqueueJob("fetch", { batchId: "b", itemId: item.id, siteId: site.id, step: "fetch" });
    expect(await removeQueuedJob("fetch", site.id, item.id)).toBe(true);
    const q = getQueue("fetch");
    expect(await q.getJobCountByTypes("waiting", "delayed")).toBe(0);
  });

  it("closes queues without throwing", async () => {
    await expect(closeQueues()).resolves.toBeUndefined();
  });
});

async function prismaSiteWithCanary(workspaceId: string) {
  const { prisma } = await import("../../lib/db.js");
  return prisma.site.create({
    data: {
      workspaceId,
      name: "Canary Store",
      baseUrl: "https://canary.example.com",
      platform: "WOOCOMMERCE",
      // A secret-looking value that must never appear in job data or API output.
      encryptedCredentials: "CANARY_SECRET_DO_NOT_LEAK",
    },
  });
}
