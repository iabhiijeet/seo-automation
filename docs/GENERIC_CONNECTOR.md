# Generic Connector (Prompt #17)

The `GENERIC` platform is a catch-all for sites without a documented API. It is honest about its capabilities:

- **Read**: items come from imported data (CSV/JSON with column mapping). There is no live list API.
- **Write**: approved content is POSTed to a configured webhook (`Site.webhookUrl`) with an encrypted secret (`Site.webhookSecretEnc`). Without a webhook, writes are dry-run only (or error), and **export** is the manual path.

## Webhook contract

`POST <webhookUrl>` with JSON body `{ externalId, ...patch }` where patch is the managed-field subset (`descriptionHtml`, `shortDescription`, `seoTitle`, `seoDescription`, `imageAlt`).

Headers:

- `X-SSA-Timestamp`: Unix ms timestamp string
- `X-SSA-Signature`: `HMAC-SHA256(secret, "<timestamp>.<body>")` (hex)
- `X-SSA-Idempotency-Key`: `<externalId>:<timestamp>`

Semantics:

- `2xx` = success.
- `5xx` or timeout = retried up to 3 times with backoff.
- `4xx` = not retried; the write fails.
- Redirects are not followed.
- The URL is SSRF-validated before sending (see below).

## Independent verification (Node)

```js
import crypto from "crypto";

function verifySignedWebhook(req, secret) {
  const timestamp = req.headers["x-ssa-timestamp"];
  const signature = req.headers["x-ssa-signature"];
  if (!timestamp || !signature) return false;

  // Reject stale timestamps (e.g. > 5 min) if you want replay protection.
  const now = Date.now();
  if (Math.abs(now - Number(timestamp)) > 5 * 60 * 1000) return false;

  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  return new Promise((resolve) => {
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const expected = crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
      // Constant-time compare
      const a = Buffer.from(signature, "utf8");
      const b = Buffer.from(expected, "utf8");
      resolve(a.length === b.length && crypto.timingSafeEqual(a, b));
    });
  });
}
```

Example Express receiver:

```js
app.post("/hook", express.raw({ type: "application/json" }), async (req, res) => {
  if (!(await verifySignedWebhook(req, process.env.WEBHOOK_SECRET))) return res.sendStatus(401);
  const payload = JSON.parse(req.body.toString("utf8"));
  // apply payload.externalId + patch to your site
  res.sendStatus(200);
});
```

## SSRF guard

Before sending, the URL is validated:

- `https://` required, except `http://` for localhost/loopback in tests (`allowHttpLocalhost`).
- URL credentials (`user:pass@`) are rejected.
- The hostname is resolved and every address is checked: private (`10/8`, `172.16/12`, `192.168/16`, `0/8`), loopback (`127/8`, `::1`), link-local/metadata (`169.254/16`, `fe80::/10`, `fc00::/7`), and IPv4-mapped IPv6 are rejected.
- No redirects are followed, so a public URL cannot redirect to a private one.

## Export

`GET /api/sites/:id/export?format=csv|json&status=APPROVED[&markPublished=1]`

- Streams approved/published content (latest version per item) via `patchFromGeneratedContent`.
- CSV: formula-injection escaping (prefix `=`, `+`, `-`, `@`, TAB, CR with `'`) and quoting for comma/quote/newline; multi-line cells supported.
- Every exported item is marked via a `PublishingLog` row with action `export` (or `export-publish` and content set to `PUBLISHED` when `markPublished=1`).
- JSON: array of `{ externalId, title, slug, url, seoTitle, seoDescription, shortDescription, descriptionHtml, imageAlt }`.

## Import

`POST /api/sites/:id/import/generic` with multipart `file` or JSON `{content, urlCol, linksCols, header}`.

- Column mapping reuses the #15 `planCsvColumns` logic; link columns (`A:B`) become `ItemLinkTarget` rows (PENDING) and remaining columns are stored in `Item.sourceMeta`.
- Requires a `GENERIC` site.

## Tests

`apps/api/src/__tests__/generic.test.ts` (15 tests): HMAC independently verified, 5xx retry / 4xx no-retry / timeout, imageAlt via webhook, dry-run/no-webhook throw, SSRF rejections (metadata, private http, credentials, DNS→private), import mapping + link targets, export CSV escaping + multi-line + JSON + markPublished, webhook-from-site-config. No real network; all webhook traffic goes to a local fake HTTP server.
