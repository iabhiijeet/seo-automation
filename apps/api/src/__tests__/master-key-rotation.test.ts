import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { prisma } from "../lib/db";
import { decryptWithKey, encryptWithKey } from "../lib/crypto";
import { rotateMasterKey } from "../services/masterKeyRotation";

const OLD_KEY = Buffer.from(process.env.MASTER_KEY!, "base64");
const NEW_KEY = Buffer.alloc(32, 0x7b);

const ROOT = resolve(__dirname, "../../../..");
const SCRIPT = resolve(ROOT, "apps/api/scripts/rotate-master-key.ts");
const TSX = resolve(ROOT, "node_modules/.bin/tsx");

async function seedSite(
  suffix: string,
  key: Buffer,
  opts: { credentials?: boolean; webhook?: boolean; credentialsJson?: string; webhookJson?: string } = {}
) {
  const workspace = await prisma.workspace.create({ data: { name: `Rotate WS ${suffix}` } });
  const credentialsJson = opts.credentialsJson ?? JSON.stringify({ consumerKey: `ck_canary_${suffix}`, consumerSecret: `cs_canary_${suffix}` });
  const webhookJson = opts.webhookJson ?? JSON.stringify(`whsec_canary_${suffix}`);
  return prisma.site.create({
    data: {
      workspaceId: workspace.id,
      name: `Rotate Site ${suffix}`,
      baseUrl: `https://rotate-${suffix}.example`,
      platform: "GENERIC",
      encryptedCredentials: opts.credentials ? encryptWithKey(credentialsJson, key) : null,
      webhookSecretEnc: opts.webhook ? encryptWithKey(webhookJson, key) : null,
    },
  });
}

describe("master key rotation (Prompt #27)", () => {
  it("dry run validates every payload, counts fields and writes nothing", async () => {
    const a = await seedSite("dry-a", OLD_KEY, { credentials: true, webhook: true });
    const b = await seedSite("dry-b", OLD_KEY, { credentials: true });
    const c = await seedSite("dry-c", OLD_KEY);

    const res = await rotateMasterKey({ oldKey: OLD_KEY, newKey: NEW_KEY, dryRun: true });
    expect(res).toEqual({
      dryRun: true,
      sitesScanned: 3,
      credentialsReencrypted: 2,
      webhookSecretsReencrypted: 1,
      unchanged: 0,
    });

    const unchanged = await prisma.site.findUnique({ where: { id: a.id } });
    expect(unchanged?.encryptedCredentials).toBe(a.encryptedCredentials);
    expect(unchanged?.webhookSecretEnc).toBe(a.webhookSecretEnc);
    expect(b.id).toBeTruthy();
    expect(c.id).toBeTruthy();
  });

  it("re-encrypts credentials and webhook secrets in place and verifies with the new key", async () => {
    const secret = "ck_canary_apply_0123456789abcdef";
    const webhook = "whsec_canary_apply_secret";
    const a = await seedSite("apply-a", OLD_KEY, {
      credentials: true,
      webhook: true,
      credentialsJson: JSON.stringify({ consumerKey: secret, consumerSecret: "cs_canary_apply_secret" }),
      webhookJson: JSON.stringify(webhook),
    });
    const b = await seedSite("apply-b", OLD_KEY, { credentials: true });
    const c = await seedSite("apply-c", OLD_KEY);

    const res = await rotateMasterKey({ oldKey: OLD_KEY, newKey: NEW_KEY });
    expect(res).toEqual({
      dryRun: false,
      sitesScanned: 3,
      credentialsReencrypted: 2,
      webhookSecretsReencrypted: 1,
      unchanged: 1,
    });

    const updated = await prisma.site.findMany({ where: { id: { in: [a.id, b.id, c.id] } } });
    const byId = new Map(updated.map((s) => [s.id, s]));
    expect(JSON.parse(decryptWithKey(byId.get(a.id)!.encryptedCredentials!, NEW_KEY)).consumerKey).toBe(secret);
    expect(JSON.parse(decryptWithKey(byId.get(a.id)!.webhookSecretEnc!, NEW_KEY))).toBe(webhook);
    expect(JSON.parse(decryptWithKey(byId.get(b.id)!.encryptedCredentials!, NEW_KEY)).consumerKey).toContain("apply-b");
    expect(byId.get(c.id)!.encryptedCredentials).toBeNull();
    expect(() => decryptWithKey(byId.get(a.id)!.encryptedCredentials!, OLD_KEY)).toThrow();
  });

  it("refuses invalid or identical keys and rolls back atomically if the old key is wrong", async () => {
    const a = await seedSite("wrong-a", OLD_KEY, { credentials: true, webhook: true });
    await expect(rotateMasterKey({ oldKey: OLD_KEY, newKey: OLD_KEY })).rejects.toThrow("must differ");
    await expect(rotateMasterKey({ oldKey: Buffer.alloc(16), newKey: NEW_KEY })).rejects.toThrow("32 bytes");
    await expect(rotateMasterKey({ oldKey: NEW_KEY, newKey: OLD_KEY })).rejects.toThrow("Decryption failed");

    const unchanged = await prisma.site.findUnique({ where: { id: a.id } });
    expect(unchanged?.encryptedCredentials).toBe(a.encryptedCredentials);
    expect(unchanged?.webhookSecretEnc).toBe(a.webhookSecretEnc);
  });

  it("CLI dry run and apply never print keys or decrypted values", async () => {
    const site = await seedSite("cli", OLD_KEY, {
      credentials: true,
      webhook: true,
      credentialsJson: JSON.stringify({ consumerKey: "ck_canary_cli", consumerSecret: "cs_canary_cli" }),
      webhookJson: JSON.stringify("whsec_canary_cli"),
    });
    const env = {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL!,
      MASTER_KEY: OLD_KEY.toString("base64"),
      NEW_MASTER_KEY: NEW_KEY.toString("base64"),
    };

    const dry = spawnSync(TSX, [SCRIPT, "--dry-run"], { cwd: ROOT, env, encoding: "utf8" });
    expect(dry.status).toBe(0);
    expect(dry.stdout + dry.stderr).toContain("DRY RUN");
    expect(dry.stdout + dry.stderr).not.toContain(OLD_KEY.toString("base64"));
    expect(dry.stdout + dry.stderr).not.toContain(NEW_KEY.toString("base64"));
    expect(dry.stdout + dry.stderr).not.toContain("ck_canary_cli");
    expect(dry.stdout + dry.stderr).not.toContain("whsec_canary_cli");
    expect((await prisma.site.findUnique({ where: { id: site.id } }))?.encryptedCredentials).toBe(site.encryptedCredentials);

    const applied = spawnSync(TSX, [SCRIPT], { cwd: ROOT, env, encoding: "utf8" });
    expect(applied.status).toBe(0);
    expect(applied.stdout + applied.stderr).toContain("APPLIED");
    expect(applied.stdout + applied.stderr).not.toContain(OLD_KEY.toString("base64"));
    expect(applied.stdout + applied.stderr).not.toContain(NEW_KEY.toString("base64"));
    expect(applied.stdout + applied.stderr).not.toContain("ck_canary_cli");
    expect(applied.stdout + applied.stderr).not.toContain("whsec_canary_cli");

    const after = await prisma.site.findUnique({ where: { id: site.id } });
    expect(JSON.parse(decryptWithKey(after!.encryptedCredentials!, NEW_KEY)).consumerKey).toBe("ck_canary_cli");
  });
});
