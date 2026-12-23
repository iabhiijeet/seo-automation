import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import { parseCsv, parseCsvContent, parseCsvAndPlan, stripBom } from "../services/csv";
import { buildLinkTargets } from "../ai/links";
import { hashPassword } from "../lib/auth";
import { prisma } from "../lib/db";
import { FakeConnector } from "../connectors/__tests__/fake-connector.js";
import type { NormalizedItem } from "@siteseo/shared";

const BASE = "https://example.com";

function makeItem(externalId: string, title = `Product ${externalId}`): NormalizedItem {
  return {
    externalId,
    contentType: "product",
    title,
    slug: `product-${externalId}`,
    url: `${BASE}/product/${externalId}`,
    descriptionHtml: "<p>desc</p>",
    shortDescription: "short",
    category: ["cat1"],
    brand: null,
    sku: null,
    attributes: [],
    images: [],
    seo: { title: "", description: "", focusKeyword: "" },
    extra: {},
  };
}

async function createAppWithFakeConnector(items: Map<string, NormalizedItem>) {
  vi.resetModules();
  const { createApp } = await import("../app.js");
  const app = createApp();
  const { defaultRegistry } = await import("../connectors/registry.js");
  defaultRegistry.register("WOOCOMMERCE", (config: any, credentials: any) =>
    new FakeConnector(config, credentials, { items })
  );
  return app;
}

let userCounter = 0;

async function createUserAndSite(app: any, platform: "WOOCOMMERCE" | "GENERIC" = "WOOCOMMERCE") {
  userCounter++;
  const email = `csvowner${userCounter}@test.com`;
  const workspace = await prisma.workspace.create({ data: { name: `CSV Test Workspace ${userCounter}` } });
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword("CsvOwnerPass123!"),
      role: "admin",
      isActive: true,
      workspaceId: workspace.id,
    },
  });
  const login = await request(app)
    .post("/api/auth/login")
    .send({ email: user.email, password: "CsvOwnerPass123!" })
    .set("X-Requested-With", "ssa");
  const cookie = login.headers["set-cookie"];
  const siteRes = await request(app)
    .post("/api/sites")
    .set("Cookie", cookie)
    .set("X-Requested-With", "ssa")
    .send({
      name: "CSV Test Site",
      baseUrl: BASE,
      platform,
      credentials: platform === "WOOCOMMERCE" ? { consumerKey: "ck_test", consumerSecret: "cs_test" } : {},
    });
  expect(siteRes.status).toBe(201);
  return { cookie, siteId: siteRes.body.id as string };
}

describe("Shared CSV parser - reported bug reproduction", () => {
  it("parses LF with a header without duplicating lines or returning the header as data", () => {
    const csv = "id,title\n59788,First\n59792,Second\n";
    const rows = parseCsv(csv);
    expect(rows.map((r) => r.fields)).toEqual([
      ["id", "title"],
      ["59788", "First"],
      ["59792", "Second"],
    ]);
    expect(rows.map((r) => r.line)).toEqual([1, 2, 3]);

    const { plan, error } = parseCsvAndPlan(csv, { header: true, headerExplicit: false, linksCols: [] });
    expect(error).toBeNull();
    expect(plan?.headers).toEqual(["id", "title"]);
    expect(plan?.rows.map((r) => r.fields)).toEqual([
      ["59788", "First"],
      ["59792", "Second"],
    ]);
    expect(plan?.rows.map((r) => r.line)).toEqual([2, 3]);
  });

  it("parses CRLF line endings without stray carriage returns or duplicated rows", () => {
    const csv = "id,title\r\n59788,First\r\n59792,Second\r\n";
    const rows = parseCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.fields)).toEqual([
      ["id", "title"],
      ["59788", "First"],
      ["59792", "Second"],
    ]);
    expect(rows.map((r) => r.line)).toEqual([1, 2, 3]);
  });

  it("strips a UTF-8 BOM before header detection", () => {
    const csv = "\uFEFFid,title\n59788,First\n";
    expect(stripBom(csv).startsWith("id")).toBe(true);
    const rows = parseCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0].fields[0]).toBe("id");
    const { plan } = parseCsvAndPlan(csv, { header: true, headerExplicit: false, linksCols: [] });
    expect(plan?.headers?.[0]).toBe("id");
    expect(plan?.identifierCol).toBe(0);
    expect(plan?.rows).toHaveLength(1);
  });

  it("parses a file with no trailing newline", () => {
    const csv = "id,title\n59788,First";
    const rows = parseCsv(csv);
    expect(rows.map((r) => r.fields)).toEqual([
      ["id", "title"],
      ["59788", "First"],
    ]);
    const { plan } = parseCsvAndPlan(csv, { header: true, headerExplicit: false, linksCols: [] });
    expect(plan?.rows).toHaveLength(1);
    expect(plan?.rows[0].line).toBe(2);
  });

  it.each(["id", "url", "slug", "product_url"])(
    "never returns a header named %s as a data row",
    (headerName) => {
      const csv = `${headerName},title\n59788,First\n`;
      const { plan, error } = parseCsvAndPlan(csv, { header: true, headerExplicit: false, linksCols: [] });
      expect(error).toBeNull();
      expect(plan?.headers?.[0]).toBe(headerName);
      expect(plan?.rows.map((r) => r.fields)).toEqual([["59788", "First"]]);
      expect(plan?.rows.map((r) => r.line)).toEqual([2]);
    }
  );

  it("handles no header with one column", () => {
    const csv = "59788\n59792";
    const { plan, error } = parseCsvAndPlan(csv, { header: false, headerExplicit: true, linksCols: [] });
    expect(error).toBeNull();
    expect(plan?.headers).toBeNull();
    expect(plan?.identifierCol).toBe(0);
    expect(plan?.rows.map((r) => r.fields)).toEqual([["59788"], ["59792"]]);
    expect(plan?.rows.map((r) => r.line)).toEqual([1, 2]);
  });

  it("preserves quoted fields containing commas and escaped quotes", () => {
    const csv = 'id,title,note\n59788,"First, Second","He said ""hi"""\n';
    const rows = parseCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[1].fields).toEqual(["59788", "First, Second", 'He said "hi"']);
    expect(rows[1].line).toBe(2);
  });

  it("preserves multi-line quoted link cells and reports true file line numbers", () => {
    const csv = [
      "id,links",
      '59788,"https://example.com/a\nhttps://example.com/b\nhttps://example.com/c"',
      '59792,"https://example.com/d\nhttps://example.com/e"',
    ].join("\n");
    const { plan, error } = parseCsvAndPlan(csv, {
      header: true,
      headerExplicit: false,
      linksCols: ["links"],
    });
    expect(error).toBeNull();
    expect(plan?.rows).toHaveLength(2);
    expect(plan?.rows.map((r) => r.fields[0])).toEqual(["59788", "59792"]);
    // Row 1 spans lines 2-4, so row 2 starts at line 5.
    expect(plan?.rows.map((r) => r.line)).toEqual([2, 5]);
    expect(plan?.rows[0].fields[1].split("\n")).toHaveLength(3);
    expect(buildLinkTargets(plan!.rows[0].fields[1], BASE, null).links).toEqual([
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/c",
    ]);
  });

  it("does not duplicate a legitimately repeated row", () => {
    const csv = "id,title\n59788,Same\n59788,Same\n";
    const rows = parseCsv(csv);
    expect(rows.map((r) => r.fields)).toEqual([
      ["id", "title"],
      ["59788", "Same"],
      ["59788", "Same"],
    ]);
    const { plan } = parseCsvAndPlan(csv, { header: true, headerExplicit: false, linksCols: [] });
    expect(plan?.rows).toHaveLength(2);
    expect(plan?.rows.map((r) => r.line)).toEqual([2, 3]);
  });

  it("parseCsvContent returns exactly the parsed fields, once per record", () => {
    expect(parseCsvContent("id,title\n59788,First\n59792,Second")).toEqual([
      ["id", "title"],
      ["59788", "First"],
      ["59792", "Second"],
    ]);
  });
});

describe("CSV import routes against the shared parser", () => {
  let app: any;
  let cookie: string;
  let siteId: string;

  const items = new Map<string, NormalizedItem>([
    ["59788", makeItem("59788", "First")],
    ["59792", makeItem("59792", "Second")],
  ]);

  beforeEach(async () => {
    app = await createAppWithFakeConnector(items);
    ({ cookie, siteId } = await createUserAndSite(app));
  });

  async function uploadCsv(content: string, filename = "items.csv") {
    return request(app)
      .post(`/api/sites/${siteId}/import/csv`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .attach("file", Buffer.from(content, "utf8"), filename);
  }

  it("upload route imports 2-row CSV with header as 2 rows, not 5, and re-run reports 2 duplicates", async () => {
    const csv = "id,title\n59788,First\n59792,Second\n";
    const first = await uploadCsv(csv);
    expect(first.status).toBe(200);
    expect(first.body.total).toBe(2);
    expect(first.body.imported).toBe(2);
    expect(first.body.duplicate).toBe(0);
    expect(first.body.unresolved).toBe(0);
    expect(first.body.unresolvedRows).toEqual([]);

    const second = await uploadCsv(csv);
    expect(second.status).toBe(200);
    expect(second.body.total).toBe(2);
    expect(second.body.imported).toBe(0);
    expect(second.body.duplicate).toBe(2);
    expect(second.body.unresolved).toBe(0);

    expect(await prisma.item.count({ where: { siteId } })).toBe(2);
  });

  it("upload route handles BOM, CRLF, quoted commas and missing trailing newline", async () => {
    const csv = '\uFEFFid,title,note\r\n59788,"First, Second","He said ""hi"""\r\n59792,Second,ok';
    const res = await uploadCsv(csv);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.imported).toBe(2);
    expect(res.body.unresolved).toBe(0);
    expect(res.body.unresolvedRows).toEqual([]);
  });

  it("upload route counts a legitimately repeated row as one duplicate, not parser duplication", async () => {
    const csv = "id,title\n59788,Same\n59788,Same\n";
    const res = await uploadCsv(csv);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.imported).toBe(1);
    expect(res.body.duplicate).toBe(1);
    expect(res.body.unresolved).toBe(0);
    expect(res.body.unresolvedRows).toEqual([
      { row: 3, value: "59788", reason: "duplicate in file" },
    ]);
  });

  it("upload route reports file line numbers for unresolved rows after multi-line cells", async () => {
    const csv = 'id,title,note\n59788,First,"line1\nline2"\nnonexistent,Other,ok\n';
    const res = await uploadCsv(csv);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.unresolved).toBe(1);
    expect(res.body.unresolvedRows[0].row).toBe(4);
    expect(res.body.unresolvedRows[0].value).toBe("nonexistent");
  });

  it("upload route accepts a single column without a header", async () => {
    const res = await uploadCsv("59788\n59792\n");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.imported).toBe(2);
    expect(res.body.unresolved).toBe(0);
  });

  it("generic import route shares the parser for multi-line link cells, BOM and CRLF", async () => {
    const genericApp = await createAppWithFakeConnector(items);
    const genericSite = await createUserAndSite(genericApp, "GENERIC");
    const csv = [
      "\uFEFFid,title,links",
      'p1,First,"https://example.com/a\r\nhttps://example.com/b\r\nhttps://example.com/c"',
      'p2,Second,"https://example.com/d"',
    ].join("\r\n");
    const res = await request(genericApp)
      .post(`/api/sites/${genericSite.siteId}/import/generic`)
      .set("Cookie", genericSite.cookie)
      .set("X-Requested-With", "ssa")
      .send({ content: csv, urlCol: "id", linksCols: ["links"], header: true });

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.imported).toBe(2);
    expect(res.body.linksStored).toBe(4);
    expect(await prisma.item.count({ where: { siteId: genericSite.siteId, externalId: "id" } })).toBe(0);

    const first = await prisma.item.findFirstOrThrow({ where: { siteId: genericSite.siteId, externalId: "p1" } });
    const targets = await prisma.itemLinkTarget.findMany({ where: { itemId: first.id }, orderBy: { position: "asc" } });
    expect(targets.map((t) => t.targetUrl)).toEqual([
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/c",
    ]);
  });
});
