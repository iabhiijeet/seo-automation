import type { ItemStatus } from "@prisma/client";
import { prisma } from "../../lib/db";
import { hashPassword } from "../../lib/auth";

/** Create a workspace with an admin user. Returns ids needed by batch tests. */
export async function createWorkspaceWithUser(email = "batchowner@test.com", role = "admin") {
  await prisma.user.deleteMany({ where: { email } });
  const workspace = await prisma.workspace.create({ data: { name: `Batch Workspace ${Math.random()}` } });
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword("BatchOwnerPass123!"),
      role,
      isActive: true,
      workspaceId: workspace.id,
    },
  });
  return { workspace, user };
}

export async function createSite(
  workspaceId: string,
  overrides: Partial<{
    platform: "WOOCOMMERCE" | "GENERIC";
    status: "ACTIVE" | "PAUSED" | "ERROR";
    rateLimitPerMin: number;
    concurrency: number;
    baseUrl: string;
  }> = {}
) {
  return prisma.site.create({
    data: {
      workspaceId,
      name: "Batch Test Store",
      baseUrl: overrides.baseUrl ?? `https://batch-${Math.random().toString(36).slice(2)}.example.com`,
      platform: overrides.platform ?? "WOOCOMMERCE",
      status: overrides.status ?? "ACTIVE",
      rateLimitPerMin: overrides.rateLimitPerMin ?? 1000,
      concurrency: overrides.concurrency ?? 10,
    },
  });
}

export async function createItem(
  siteId: string,
  externalId: string,
  status: ItemStatus = "PENDING",
  overrides: Partial<{ title: string; slug: string }> = {}
) {
  return prisma.item.create({
    data: {
      siteId,
      externalId,
      contentType: "product",
      status,
      title: overrides.title ?? `Item ${externalId}`,
      slug: overrides.slug ?? `item-${externalId}`,
    },
  });
}

/** Insert an original snapshot that publish verification can compare against. */
export async function createSnapshot(itemId: string, normalized: Record<string, unknown> = {}) {
  return prisma.snapshot.create({
    data: {
      itemId,
      normalized: normalized as any,
      raw: {} as any,
    },
  });
}

export async function createApprovedContent(itemId: string, version = 1, tokens = { in: 100, out: 50 }) {
  return prisma.generatedContent.create({
    data: {
      itemId,
      version,
      fields: {
        seoTitle: `Approved title v${version}`,
        metaDescription: "Approved meta description",
        descriptionHtml: "<p>Approved description</p>",
      } as any,
      provider: "mock",
      model: "mock-model",
      promptVersion: 1,
      tokensIn: tokens.in,
      tokensOut: tokens.out,
      status: "APPROVED",
    },
  });
}

/** Minimal fake Job-like object for processJob tests that do not need BullMQ. */
export function fakeJob(data: any, opts: { attempts?: number; maxAttempts?: number } = {}) {
  const delayed: Array<{ ts: number; token?: string }> = [];
  return {
    id: `${data.siteId}:${data.step}:${data.itemId}`,
    data,
    attemptsMade: opts.attempts ?? 0,
    opts: { attempts: opts.maxAttempts ?? 5 },
    token: "test-token",
    delayed,
    async moveToDelayed(ts: number, token?: string) {
      delayed.push({ ts, token });
      return 1;
    },
  } as any;
}
