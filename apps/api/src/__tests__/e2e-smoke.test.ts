import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { prisma } from "../lib/db";
import { hashPassword } from "../lib/auth";
import { setCredentials } from "../services/siteCredentials";
import { ImportService } from "../services/import";
import { parseCsv, planCsvRows, mapPlannedCsvRows } from "../services/csv";
import { getLinkCandidates } from "../services/linkTargets";
import { FakeConnector } from "../connectors/__tests__/fake-connector";
import { defaultRegistry } from "../connectors/registry";
import type { NormalizedItem } from "@siteseo/shared";

let seq = 0;
const CANARY_KEY = "ck_" + "a".repeat(32);
const CANARY_SECRET = "cs_" + "b".repeat(32);
const CANARY_APP_PASSWORD = "canary-wp-app-password-do-not-leak";

let app: any;
let cookie: string[] = [];
let workspaceId: string;
let siteId: string;
let fake: FakeConnector;
const responses: string[] = [];

function logSpyCapture() {
  return vi.spyOn(console, "log").mockImplementation((...args: any[]) => {
    responses.push(args.map((a) => String(a)).join(" "));
  });
}

async function hit(promise: request.Test) {
  const res = await (cookie.length > 0 ? promise.set("Cookie", cookie) : promise);
  responses.push(JSON.stringify(res.body ?? ""));
  responses.push(JSON.stringify(res.headers ?? {}));
  return res;
}

function normalized(externalId: string, title: string, url: string): NormalizedItem {
  return {
    externalId,
    contentType: "product",
    title,
    slug: externalId,
    url,
    descriptionHtml: "<p>Original body text for testing.</p>",
    shortDescription: "Original short",
    category: ["supplements"],
    brand: null,
    sku: null,
    attributes: [],
    images: [{ ref: "img1", url: "https://shop.example/img1.jpg", alt: "original alt", position: 1 }],
    seo: { title: "Original title", description: "Original meta", focusKeyword: "topic" },
    extra: {},
  } as unknown as NormalizedItem;
}

beforeEach(async () => {
  seq += 1;
  responses.length = 0;
  const items = new Map<string, any>();
  items.set("smoke-main", normalized("smoke-main", "Smoke Main", "https://shop.example/smoke-main"));
  items.set("smoke-target", normalized("smoke-target", "Smoke Target", "https://shop.example/smoke-target"));
  fake = new FakeConnector({ id: "site", baseUrl: "https://shop.example" } as any, {}, { items, itemStatus: { "smoke-target": "publish" } });
  defaultRegistry.register("WOOCOMMERCE", () => fake);
  app = createApp();

  workspaceId = (await prisma.workspace.create({ data: { name: `Smoke WS ${seq}` } })).id;
  const email = `smoke${seq}@test.com`;
  const password = `SmokePass${seq}!`;
  await prisma.user.create({
    data: { email, passwordHash: await hashPassword(password), role: "admin", isActive: true, workspaceId },
  });
  const login = await hit(
    request(app).post("/api/auth/login").send({ email, password }).set("X-Requested-With", "ssa")
  );
  expect(login.status).toBe(200);
  cookie = (Array.isArray(login.headers["set-cookie"]) ? login.headers["set-cookie"] : [login.headers["set-cookie"]]) as string[];

  const site = await prisma.site.create({
    data: {
      workspaceId,
      name: `Smoke Site ${seq}`,
      baseUrl: "https://shop.example",
      platform: "WOOCOMMERCE",
      seoPlugin: "RANKMATH",
      rateLimitPerMin: 60,
      concurrency: 2,
    },
  });
  siteId = site.id;
  await setCredentials({
    siteId,
    platform: "WOOCOMMERCE",
    credentials: {
      consumerKey: CANARY_KEY,
      consumerSecret: CANARY_SECRET,
      wpUsername: "canary-user",
      wpAppPassword: CANARY_APP_PASSWORD,
    },
  });
});

describe("API end-to-end smoke with fakes (Prompt #26)", () => {
  it("imports CSV with link columns, fetches snapshot, resolves links, generates, approves with ack, dry-runs, publishes, verifies, rolls back and exposes history without leaking canary secrets", async () => {
    const spy = logSpyCapture();
    try {
      // 1. Import CSV with link columns using the shared CSV planner + ImportService (same path as import:csv --links-col).
      const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId } });
      const csv = [
        "id,title,links",
        "smoke-main,Smoke Main,https://shop.example/smoke-target",
        "smoke-target,Smoke Target,",
      ].join("\r\n") + "\r\n";
      const allRows = parseCsv(csv);
      const { plan, error } = planCsvRows(allRows, { header: true, headerExplicit: true, linksCols: ["links"] });
      expect(error ?? null).toBeNull();
      const mapped = mapPlannedCsvRows(plan!, { extraColumnPrefix: "column_", allLinkRangeColumns: false });
      const importResult = await new ImportService(siteId, site as any, fake, {} as any).importFromRowsMapped(mapped);
      responses.push(JSON.stringify(importResult));
      expect(importResult.imported).toBe(2);
      expect(importResult.linksStored).toBeGreaterThanOrEqual(1);

      const imported = await hit(request(app).get("/api/items").query({ siteId }));
      expect(imported.status).toBe(200);
      const main = imported.body.items.find((i: any) => i.externalId === "smoke-main");
      expect(main).toBeTruthy();

      // 2. Fetch snapshot (original).
      const fetched = await hit(request(app).post(`/api/items/${main.id}/fetch`).send({}).set("X-Requested-With", "ssa"));
      expect(fetched.status).toBe(200);
      expect(fetched.body.isOriginal).toBe(true);
      const snapshot = await hit(request(app).get(`/api/items/${main.id}/snapshot`));
      expect(snapshot.status).toBe(200);
      expect(snapshot.body.data.title).toBe("Smoke Main");

      // 3. Resolve links from the CSV link column.
      const linksBefore = await hit(request(app).get(`/api/items/${main.id}/links`));
      expect(linksBefore.status).toBe(200);
      expect(linksBefore.body.targets.length).toBeGreaterThanOrEqual(1);
      const resolved = await hit(request(app).post(`/api/items/${main.id}/links/resolve`).send({}).set("X-Requested-With", "ssa"));
      expect(resolved.status).toBe(200);
      expect(resolved.body.resolved).toBeGreaterThanOrEqual(1);
      const candidates = await getLinkCandidates(main.id, 8);
      expect(candidates.length).toBeGreaterThanOrEqual(1);

      // 4. Generate via Mock provider + run validators.
      const generated = await hit(request(app).post(`/api/items/${main.id}/generate`).send({}).set("X-Requested-With", "ssa"));
      expect(generated.status).toBe(200);
      expect(generated.body.validatorResult.passed).toBe(true);
      expect(generated.body.validatorResult.errors).toEqual([]);
      const pending = await hit(request(app).get("/api/content/pending").query({ siteId }));
      expect(pending.status).toBe(200);
      const content = pending.body.find((c: any) => c.itemId === main.id);
      expect(content).toBeTruthy();
      const full = await hit(request(app).get(`/api/content/${content.id}`));
      expect(full.status).toBe(200);
      expect(full.body.issues.errors).toEqual([]);

      // 5. Approve (acknowledge when flagged).
      const needsAck = await hit(request(app).post(`/api/content/${content.id}/approve`).send({}).set("X-Requested-With", "ssa"));
      expect([200, 400]).toContain(needsAck.status);
      if (needsAck.status === 400) expect(needsAck.body.needsAck).toBe(true);
      const approved = await hit(
        request(app).post(`/api/content/${content.id}/approve`).send({ acknowledge: true }).set("X-Requested-With", "ssa")
      );
      expect(approved.status).toBe(200);
      expect(approved.body.status).toBe("APPROVED");

      // 6. Publish dry run, then real publish with verification.
      const dry = await hit(
        request(app).post(`/api/items/${main.id}/publish`).send({ contentId: content.id, dryRun: true }).set("X-Requested-With", "ssa")
      );
      expect(dry.status).toBe(200);
      expect(dry.body.dryRun).toBe(true);
      expect(dry.body.wouldSend).toBeTruthy();

      const published = await hit(
        request(app).post(`/api/items/${main.id}/publish`).send({ contentId: content.id }).set("X-Requested-With", "ssa")
      );
      expect(published.status).toBe(200);
      expect(published.body.status).toBe("PUBLISHED");
      expect(published.body.verified).toBe(true);

      // 7. Rollback to original snapshot + verify.
      const rolled = await hit(request(app).post(`/api/items/${main.id}/rollback`).send({}).set("X-Requested-With", "ssa"));
      expect(rolled.status).toBe(200);
      expect(rolled.body.verified).toBe(true);

      // 8. History.
      const history = await hit(request(app).get(`/api/items/${main.id}/history`));
      expect(history.status).toBe(200);
      expect(history.body.contents.length).toBeGreaterThanOrEqual(1);
      const actions = history.body.publishingLogs.map((l: any) => l.action);
      expect(actions).toContain("publish");
      expect(actions).toContain("rollback");
      expect(history.body.publishingLogs.some((l: any) => l.verified)).toBe(true);

      // 9. Canary secrets must never appear in responses or logs for the whole flow.
      const allOutput = responses.join("\n") + "\n" + spy.mock.calls.map((a) => a.join(" ")).join("\n");
      for (const canary of [CANARY_KEY, CANARY_SECRET, CANARY_APP_PASSWORD]) {
        expect(allOutput).not.toContain(canary);
      }
    } finally {
      spy.mockRestore();
    }
  }, 30000);
});
