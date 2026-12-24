import { createHash } from "crypto";
import { prisma } from "../lib/db";
import { defaultRegistry } from "../connectors/registry";
import { getDecryptedCredentials } from "./siteCredentials";
import { writeAuditLog } from "./auditLog";
import { validateGeneration } from "../ai/validators";
import { aiGenerationOutputSchema } from "@siteseo/shared";
import type { Connector } from "../connectors/types";

const LIVE_PUBLISH_ENV = "ALLOW_LIVE_PUBLISH";

export function livePublishAllowed(): boolean {
  return process.env[LIVE_PUBLISH_ENV] === "true";
}

export class PublishGuardError extends Error {}
export class ConflictError extends Error {
  constructor(public diff: Record<string, { original: unknown; live: unknown }>) {
    super("Live content differs from the original snapshot; use force=true to override");
  }
}

export class PublishError extends Error {}

export interface ManagedPatch {
  descriptionHtml?: string;
  shortDescription?: string;
  seoTitle?: string;
  seoDescription?: string;
  imageAlt?: string;
}

const MANAGED_KEYS: (keyof ManagedPatch)[] = [
  "descriptionHtml",
  "shortDescription",
  "seoTitle",
  "seoDescription",
  "imageAlt",
];

/** Build the managed-field patch from a NormalizedItem (the values we can overwrite). */
export function managedPatchFromItem(item: any): ManagedPatch {
  const patch: ManagedPatch = {};
  if (item.descriptionHtml !== undefined) patch.descriptionHtml = item.descriptionHtml;
  if (item.shortDescription !== undefined) patch.shortDescription = item.shortDescription;
  if (item.seo) {
    if (item.seo.title !== undefined) patch.seoTitle = item.seo.title;
    if (item.seo.description !== undefined) patch.seoDescription = item.seo.description;
  }
  const mainImg = item.images?.[0];
  if (mainImg && mainImg.alt !== undefined) patch.imageAlt = mainImg.alt;
  return patch;
}

export function hashManagedPatch(patch: ManagedPatch): string {
  const normalized: Record<string, unknown> = {};
  for (const k of MANAGED_KEYS) {
    if (patch[k] !== undefined) normalized[k] = patch[k];
  }
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

export function patchFromGeneratedContent(fields: any): ManagedPatch {
  const patch: ManagedPatch = {};
  if (fields.descriptionHtml !== undefined) patch.descriptionHtml = fields.descriptionHtml;
  if (fields.shortDescriptionHtml !== undefined) patch.shortDescription = fields.shortDescriptionHtml;
  if (fields.seoTitle !== undefined) patch.seoTitle = fields.seoTitle;
  if (fields.metaDescription !== undefined) patch.seoDescription = fields.metaDescription;
  if (fields.imageAlt !== undefined) patch.imageAlt = fields.imageAlt;
  return patch;
}

async function getConnector(siteId: string): Promise<{ site: any; connector: Connector }> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: {
      id: true, platform: true, baseUrl: true, seoPlugin: true, rateLimitPerMin: true,
      concurrency: true, encryptedCredentials: true, allowImageAltWrite: true,
    },
  });
  if (!site) throw new Error(`Site not found: ${siteId}`);
  if (!defaultRegistry.isRegistered(site.platform)) {
    throw new Error(`Connector not implemented for platform "${site.platform}"`);
  }
  const credentials = site.encryptedCredentials
    ? ((await getDecryptedCredentials(siteId)) as any)
    : {};
  const connector = defaultRegistry.build(site.platform, {
    id: site.id,
    baseUrl: site.baseUrl,
    platform: site.platform,
    seoPlugin: site.seoPlugin,
    rateLimitPerMin: site.rateLimitPerMin,
    concurrency: site.concurrency,
  }, credentials);
  return { site, connector };
}

function assertLivePublishAllowed(connector: Connector, action: string): void {
  if (connector.isFake) return;
  if (!livePublishAllowed()) {
    throw new PublishGuardError(
      `Refusing to ${action}: ALLOW_LIVE_PUBLISH is not enabled and the connector is not a test fake. Set ALLOW_LIVE_PUBLISH=true to allow live writes.`
    );
  }
}

export interface ApproveOptions {
  contentId: string;
  acknowledge?: boolean;
  userId?: string;
  workspaceId: string;
}

export async function approveContent(opts: ApproveOptions) {
  const content = await prisma.generatedContent.findFirst({
    where: { id: opts.contentId, item: { site: { workspaceId: opts.workspaceId } } },
    include: { item: true },
  });
  if (!content) return { status: 404, body: { error: "Content not found" } };

  const issues = (content.issues ?? {}) as any;
  const fields = content.fields as any;
  const hardFailures: string[] = Array.isArray(issues.errors) ? issues.errors : [];
  if (hardFailures.length > 0) {
    return { status: 400, body: { error: "Content has validation errors and cannot be approved", errors: hardFailures } };
  }

  const needsAck =
    (Array.isArray(issues.unverified) && issues.unverified.length > 0) ||
    (fields?.qa?.needsHumanReview && fields.qa.needsHumanReview.length > 0);

  if (needsAck && !opts.acknowledge) {
    return {
      status: 400,
      body: { error: "Content needs human review or has unverified entries; include acknowledge:true to approve", needsAck: true },
    };
  }

  const updated = await prisma.generatedContent.update({
    where: { id: content.id },
    data: { status: "APPROVED" },
  });
  await prisma.item.update({ where: { id: content.itemId }, data: { status: "APPROVED" } });

  await writeAuditLog(opts.workspaceId, opts.userId ?? null, "content.approve", "GeneratedContent", content.id, {
    acknowledged: !!opts.acknowledge,
    needsAck,
  });

  return { status: 200, body: { id: updated.id, status: updated.status, itemStatus: "APPROVED" } };
}

export async function rejectContent(opts: { contentId: string; reason?: string; userId?: string; workspaceId: string }) {
  const content = await prisma.generatedContent.findFirst({
    where: { id: opts.contentId, item: { site: { workspaceId: opts.workspaceId } } },
  });
  if (!content) return { status: 404, body: { error: "Content not found" } };

  await prisma.generatedContent.update({ where: { id: content.id }, data: { status: "REJECTED" } });
  await prisma.item.update({ where: { id: content.itemId }, data: { status: "PENDING" } });

  await writeAuditLog(opts.workspaceId, opts.userId ?? null, "content.reject", "GeneratedContent", content.id, {
    reason: opts.reason,
  });

  return { status: 200, body: { id: content.id, status: "REJECTED", itemStatus: "PENDING" } };
}

export async function editContent(opts: {
  contentId: string;
  fields: Record<string, unknown>;
  userId?: string;
  workspaceId: string;
  links?: Array<{ url: string; title?: string | null }>;
}) {
  const content = await prisma.generatedContent.findFirst({
    where: { id: opts.contentId, item: { site: { workspaceId: opts.workspaceId } } },
    include: { item: true },
  });
  if (!content) return { status: 404, body: { error: "Content not found" } };

  // Build a full merged field set (previous fields + edits) to re-run validators.
  const previous = content.fields as any;
  const merged = { ...previous, ...opts.fields };

  const parsed = aiGenerationOutputSchema.safeParse(merged);
  if (!parsed.success) {
    return { status: 400, body: { error: "Edited content is invalid", issues: parsed.error.flatten() } };
  }
  const validation = validateGeneration({ output: parsed.data, links: opts.links ?? [], product: content.item as any });

  const latest = await prisma.generatedContent.findFirst({
    where: { itemId: content.itemId },
    orderBy: { version: "desc" },
  });
  const version = (latest?.version ?? 0) + 1;

  const created = await prisma.generatedContent.create({
    data: {
      itemId: content.itemId,
      version,
      fields: parsed.data as any,
      provider: content.provider,
      model: content.model,
      promptVersion: content.promptVersion,
      tokensIn: content.tokensIn,
      tokensOut: content.tokensOut,
      issues: {
        inputHash: (content.issues as any)?.inputHash,
        errors: validation.errors,
        warnings: validation.warnings,
        unverified: (parsed.data.qa?.unverified ?? []) as string[],
        costEstimate: (content.issues as any)?.costEstimate ?? 0,
      } as any,
      status: validation.passed ? "VALID" : "INVALID",
    },
  });

  await prisma.item.update({
    where: { id: content.itemId },
    data: { status: validation.passed ? "AWAITING_APPROVAL" : "FAILED" },
  });

  await writeAuditLog(opts.workspaceId, opts.userId ?? null, "content.edit", "GeneratedContent", created.id, {
    fromVersion: content.version,
    toVersion: version,
  });

  return { status: 201, body: { id: created.id, version, status: created.status, validatorPassed: validation.passed } };
}

export interface PublishOptions {
  itemId: string;
  contentId: string;
  force?: boolean;
  dryRun?: boolean;
  userId?: string;
  workspaceId: string;
  /** Injectable public-page fetcher for verification (tests override). */
  fetchPublicPage?: (url: string) => Promise<{ title?: string | null; metaDescription?: string | null } | null>;
}

async function itemInWorkspace(itemId: string, workspaceId: string): Promise<boolean> {
  const item = await prisma.item.findFirst({
    where: { id: itemId, site: { workspaceId } },
    select: { id: true },
  });
  return !!item;
}

export async function publishItem(opts: PublishOptions) {
  if (!(await itemInWorkspace(opts.itemId, opts.workspaceId))) {
    return { status: 404, body: { error: "Item not found" } };
  }
  const { site, connector } = await getConnectorByItem(opts.itemId);
  assertLivePublishAllowed(connector, "publish");

  const content = await prisma.generatedContent.findFirst({
    where: { id: opts.contentId, item: { site: { workspaceId: opts.workspaceId } } },
  });
  if (!content) return { status: 404, body: { error: "Content not found" } };
  if (content.status !== "APPROVED" && content.status !== "PUBLISHED") {
    return { status: 400, body: { error: `Content is ${content.status}; must be APPROVED (or PUBLISHED for idempotent re-run)` } };
  }

  const item = await prisma.item.findUnique({ where: { id: opts.itemId } });
  if (!item) return { status: 404, body: { error: "Item not found" } };

  // Original snapshot (earliest).
  const originalSnapshot = await prisma.snapshot.findFirst({
    where: { itemId: opts.itemId },
    orderBy: { capturedAt: "asc" },
  });
  if (!originalSnapshot) return { status: 400, body: { error: "No original snapshot" } };

  const original = originalSnapshot.normalized as any;
  const originalPatch = managedPatchFromItem(original);
  const originalHash = hashManagedPatch(originalPatch);

  // Live re-read.
  let live;
  try {
    live = await connector.getItem(item.externalId);
  } catch (err) {
    return { status: 500, body: { error: `Failed to re-read live item: ${err instanceof Error ? err.message : String(err)}` } };
  }
  const livePatch = managedPatchFromItem(live.item);
  const liveHash = hashManagedPatch(livePatch);

  const diff: Record<string, { original: unknown; live: unknown }> = {};
  for (const k of MANAGED_KEYS) {
    if (originalPatch[k] !== livePatch[k]) diff[k] = { original: originalPatch[k], live: livePatch[k] };
  }
  const hasConflict = Object.keys(diff).length > 0;

  // Idempotent: if live already equals the approved content (as it would actually be sent), no write needed.
  const desired = patchFromGeneratedContent(content.fields);
  const imageAltAllowed = site.allowImageAltWrite && connector.capabilities.imageAlt === true;
  const effectivePatchToSend: ManagedPatch = { ...desired };
  if (!imageAltAllowed) delete effectivePatchToSend.imageAlt;
  const alreadyPublished = Object.keys(effectivePatchToSend).every(
    (k) => (effectivePatchToSend[k as keyof ManagedPatch] ?? undefined) === (livePatch[k as keyof ManagedPatch] ?? undefined)
  );

  if (opts.dryRun) {
    return {
      status: 200,
      body: {
        dryRun: true,
        wouldSend: redactPatch(effectivePatchToSend),
        diffAgainstLive: diff,
        alreadyPublished,
        originalHash,
        liveHash,
        imageAltSkipped: !imageAltAllowed,
      },
    };
  }

  if (hasConflict && !opts.force && !alreadyPublished) {
    await writeAuditLog(opts.workspaceId, opts.userId ?? null, "publish.conflict", "Item", opts.itemId, { diff });
    return { status: 409, body: { error: "Live content differs from the original snapshot; force=true to override", diff } };
  }

  if (alreadyPublished) {
    await prisma.generatedContent.update({ where: { id: content.id }, data: { status: "PUBLISHED" } });
    await prisma.item.update({ where: { id: opts.itemId }, data: { status: "PUBLISHED" } });
    return { status: 200, body: { id: content.id, status: "PUBLISHED", idempotent: true } };
  }

  await prisma.item.update({ where: { id: opts.itemId }, data: { status: "PUBLISHING" } });

  const patchToSend = effectivePatchToSend;
  const writing = { ...patchToSend } as Record<string, unknown>;
  try {
    if (Object.keys(writing).length > 0) {
      await connector.updateItem(item.externalId, writing as any);
    }
    if (patchToSend.imageAlt !== undefined && imageAltAllowed) {
      const img = live.item.images?.[0];
      if (img) await connector.updateImageAlt({ ref: img.ref, url: img.url, alt: patchToSend.imageAlt }, patchToSend.imageAlt);
    }

    // Verify by re-read.
    const verify = await connector.getItem(item.externalId);
    const verifyPatch = managedPatchFromItem(verify.item);
    const mismatches: string[] = [];
    for (const k of MANAGED_KEYS) {
      if (patchToSend[k] === undefined) continue;
      if ((patchToSend[k] as any) !== (verifyPatch[k] as any)) mismatches.push(k);
    }

    // Public page check (warning only on mismatch).
    let publicWarning: string | null = null;
    if (item.url && opts.fetchPublicPage) {
      try {
        const page = await opts.fetchPublicPage(`${item.url}${item.url.includes("?") ? "&" : "?"}cachebust=${Date.now()}`);
        if (page) {
          const fields = content.fields as any;
          if (page.title !== undefined && page.title !== fields.seoTitle) {
            publicWarning = "public title tag differs from content (possible page cache)";
          } else if (page.metaDescription !== undefined && page.metaDescription !== fields.metaDescription) {
            publicWarning = "public meta description differs from content (possible page cache)";
          }
        }
      } catch {
        // Public page fetch failure is non-fatal.
      }
    }

    if (mismatches.length > 0) {
      // Automatic restore from original snapshot.
      await restoreOriginal(connector, item, originalPatch);
      await prisma.item.update({ where: { id: opts.itemId }, data: { status: "FAILED", lastError: `Verification mismatch: ${mismatches.join(", ")}` } });
      await prisma.publishingLog.create({
        data: { itemId: opts.itemId, generatedContentId: content.id, action: "publish", requestSummary: redactPatch(patchToSend) as any, verified: false, error: `verification mismatch: ${mismatches.join(", ")}` },
      });
      return { status: 500, body: { error: "Verification failed after publish; restored to original", mismatches } };
    }

    await prisma.generatedContent.update({ where: { id: content.id }, data: { status: "PUBLISHED" } });
    await prisma.item.update({ where: { id: opts.itemId }, data: { status: "PUBLISHED" } });
    await prisma.publishingLog.create({
      data: {
        itemId: opts.itemId,
        generatedContentId: content.id,
        action: "publish",
        requestSummary: redactPatch(patchToSend) as any,
        responseStatus: 200,
        verified: true,
        error: publicWarning,
      },
    });
    await writeAuditLog(opts.workspaceId, opts.userId ?? null, "item.publish", "Item", opts.itemId, { contentId: content.id, publicWarning });

    return { status: 200, body: { id: content.id, status: "PUBLISHED", verified: true, imageAltSkipped: !imageAltAllowed, publicWarning } };
  } catch (err) {
    await restoreOriginal(connector, item, originalPatch).catch(() => {});
    const message = err instanceof Error ? err.message : String(err);
    await prisma.item.update({ where: { id: opts.itemId }, data: { status: "FAILED", lastError: message } });
    await prisma.publishingLog.create({
      data: { itemId: opts.itemId, generatedContentId: content.id, action: "publish", requestSummary: redactPatch(patchToSend) as any, error: message, verified: false },
    });
    return { status: 500, body: { error: `Publish failed and was rolled back: ${message}` } };
  }
}

async function restoreOriginal(connector: Connector, item: any, originalPatch: ManagedPatch) {
  try {
    const patch: Record<string, unknown> = {};
    if (originalPatch.descriptionHtml !== undefined) patch.descriptionHtml = originalPatch.descriptionHtml;
    if (originalPatch.shortDescription !== undefined) patch.shortDescription = originalPatch.shortDescription;
    if (originalPatch.seoTitle !== undefined) patch.seoTitle = originalPatch.seoTitle;
    if (originalPatch.seoDescription !== undefined) patch.seoDescription = originalPatch.seoDescription;
    if (Object.keys(patch).length > 0) await connector.updateItem(item.externalId, patch as any);
  } catch {
    // best-effort restore
  }
}

export async function rollbackItem(opts: { itemId: string; force?: boolean; userId?: string; workspaceId: string }) {
  if (!(await itemInWorkspace(opts.itemId, opts.workspaceId))) {
    return { status: 404, body: { error: "Item not found" } };
  }
  const { connector } = await getConnectorByItem(opts.itemId);
  assertLivePublishAllowed(connector, "rollback");

  const item = await prisma.item.findUnique({ where: { id: opts.itemId } });
  if (!item) return { status: 404, body: { error: "Item not found" } };

  const originalSnapshot = await prisma.snapshot.findFirst({
    where: { itemId: opts.itemId },
    orderBy: { capturedAt: "asc" },
  });
  if (!originalSnapshot) return { status: 400, body: { error: "No original snapshot" } };

  const originalPatch = managedPatchFromItem(originalSnapshot.normalized as any);

  const live = await connector.getItem(item.externalId);
  const livePatch = managedPatchFromItem(live.item);

  const differsFromOriginal = MANAGED_KEYS.some((k) => (originalPatch[k] ?? undefined) !== (livePatch[k] ?? undefined));
  if (!differsFromOriginal) {
    // Already original; no-op.
    await prisma.item.update({ where: { id: opts.itemId }, data: { status: "PENDING" } });
    return { status: 200, body: { id: item.id, status: "PENDING", noop: true } };
  }

  const diff: Record<string, { original: unknown; live: unknown }> = {};
  for (const k of MANAGED_KEYS) {
    if (originalPatch[k] !== livePatch[k]) diff[k] = { original: originalPatch[k], live: livePatch[k] };
  }

  if (!opts.force) {
    // If live differs from BOTH original and the last published state, conflict.
    const lastPublish = await prisma.publishingLog.findFirst({
      where: { itemId: opts.itemId, action: "publish" },
      orderBy: { createdAt: "desc" },
      select: { requestSummary: true },
    });
    const publishedPatch = lastPublish?.requestSummary
      ? (lastPublish.requestSummary as ManagedPatch)
      : null;
    // Effective published state: published write overrides original for keys it touched;
    // keys it did not touch are still original (e.g. skipped imageAlt).
    const effectivePublished: ManagedPatch = { ...originalPatch, ...(publishedPatch ?? {}) };
    const differsFromPublished = MANAGED_KEYS.some(
      (k) => (effectivePublished[k] ?? undefined) !== (livePatch[k] ?? undefined)
    );
    if (differsFromPublished) {
      return { status: 409, body: { error: "Live differs from both original and published content; force=true to override", diff } };
    }
  }

  await prisma.item.update({ where: { id: opts.itemId }, data: { status: "PUBLISHING" } });
  try {
    await restoreOriginal(connector, item, originalPatch);
    const verify = await connector.getItem(item.externalId);
    const verifyPatch = managedPatchFromItem(verify.item);
    const ok = MANAGED_KEYS.every((k) => (originalPatch[k] ?? undefined) === (verifyPatch[k] ?? undefined));
    if (!ok) {
      await prisma.item.update({ where: { id: opts.itemId }, data: { status: "FAILED", lastError: "Rollback verification mismatch" } });
      return { status: 500, body: { error: "Rollback verification failed" } };
    }
    await prisma.item.update({ where: { id: opts.itemId }, data: { status: "PENDING" } });
    await prisma.publishingLog.create({
      data: { itemId: opts.itemId, action: "rollback", requestSummary: redactPatch(originalPatch) as any, verified: true },
    });
    await writeAuditLog(opts.workspaceId, opts.userId ?? null, "item.rollback", "Item", opts.itemId, {});
    return { status: 200, body: { id: item.id, status: "PENDING", verified: true } };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.item.update({ where: { id: opts.itemId }, data: { status: "FAILED", lastError: message } });
    return { status: 500, body: { error: `Rollback failed: ${message}` } };
  }
}

export async function getItemHistory(opts: { itemId: string; workspaceId: string }) {
  const item = await prisma.item.findFirst({
    where: { id: opts.itemId, site: { workspaceId: opts.workspaceId } },
    select: { id: true },
  });
  if (!item) return { status: 404, body: { error: "Item not found" } };

  const contents = await prisma.generatedContent.findMany({
    where: { itemId: opts.itemId },
    orderBy: { version: "desc" },
    select: { id: true, version: true, status: true, provider: true, model: true, createdAt: true, issues: true },
  });
  const logs = await prisma.publishingLog.findMany({
    where: { itemId: opts.itemId },
    orderBy: { createdAt: "desc" },
    select: { id: true, action: true, generatedContentId: true, requestSummary: true, responseStatus: true, verified: true, error: true, createdAt: true },
  });

  return {
    status: 200,
    body: {
      itemId: opts.itemId,
      contents: contents.map((c) => ({ id: c.id, version: c.version, status: c.status, provider: c.provider, model: c.model, createdAt: c.createdAt, issues: c.issues })),
      publishingLogs: logs,
    },
  };
}

async function getConnectorByItem(itemId: string): Promise<{ site: any; connector: Connector }> {
  const item = await prisma.item.findUnique({
    where: { id: itemId },
    select: { siteId: true },
  });
  if (!item) throw new Error(`Item not found: ${itemId}`);
  return getConnector(item.siteId);
}

function redactPatch(patch: ManagedPatch): Record<string, unknown> {
  // Content is not a secret; redact only if needed. Keep fields but ensure JSON-safe.
  return { ...patch };
}
