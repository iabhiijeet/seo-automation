import { createHash } from "crypto";
import { prisma } from "../lib/db";
import { CryptoError, encryptWithKey, decryptWithKey } from "../lib/crypto";

export interface RotateMasterKeyOptions {
  oldKey: Buffer;
  newKey: Buffer;
  dryRun?: boolean;
}

export interface RotateMasterKeyResult {
  dryRun: boolean;
  sitesScanned: number;
  credentialsReencrypted: number;
  webhookSecretsReencrypted: number;
  unchanged: number;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Re-encrypts every Site.encryptedCredentials and Site.webhookSecretEnc from
 * oldKey to newKey. Plaintext never leaves local variables and is never logged.
 * In dry-run mode all existing payloads are decrypted/validated but nothing is
 * written. In apply mode the whole rotation + read-back verification runs in a
 * single transaction so a failure rolls back every row.
 */
export async function rotateMasterKey(opts: RotateMasterKeyOptions): Promise<RotateMasterKeyResult> {
  const { oldKey, newKey, dryRun = false } = opts;
  if (oldKey.length !== 32 || newKey.length !== 32) {
    throw new CryptoError("Both old and new master keys must decode to exactly 32 bytes");
  }
  if (oldKey.equals(newKey)) {
    throw new CryptoError("New master key must differ from the current master key");
  }

  const sites = await prisma.site.findMany({
    select: { id: true, encryptedCredentials: true, webhookSecretEnc: true },
    orderBy: { id: "asc" },
  });

  // Pass 1: decrypt and validate every payload under oldKey; compute ciphertexts under newKey.
  const plan = sites.map((site) => {
    let newCredentials: string | null = null;
    let newWebhookSecret: string | null = null;
    let credentialsDigest: string | null = null;
    let webhookDigest: string | null = null;

    if (site.encryptedCredentials) {
      const plain = decryptWithKey(site.encryptedCredentials, oldKey);
      JSON.parse(plain); // encryptedCredentials always stores JSON
      credentialsDigest = sha256(plain);
      newCredentials = encryptWithKey(plain, newKey);
    }
    if (site.webhookSecretEnc) {
      const plain = decryptWithKey(site.webhookSecretEnc, oldKey);
      JSON.parse(plain); // webhookSecretEnc stores encryptJson(secret)
      webhookDigest = sha256(plain);
      newWebhookSecret = encryptWithKey(plain, newKey);
    }
    return {
      id: site.id,
      newCredentials,
      newWebhookSecret,
      credentialsDigest,
      webhookDigest,
      hadCredentials: !!site.encryptedCredentials,
      hadWebhookSecret: !!site.webhookSecretEnc,
    };
  });

  const credentialsReencrypted = plan.filter((p) => p.hadCredentials).length;
  const webhookSecretsReencrypted = plan.filter((p) => p.hadWebhookSecret).length;

  if (dryRun) {
    return {
      dryRun: true,
      sitesScanned: sites.length,
      credentialsReencrypted,
      webhookSecretsReencrypted,
      unchanged: 0,
    };
  }

  // Pass 2: update and verify inside a single transaction (atomic rollback on any mismatch).
  await prisma.$transaction(async (tx) => {
    for (const item of plan) {
      await tx.site.update({
        where: { id: item.id },
        data: {
          ...(item.hadCredentials ? { encryptedCredentials: item.newCredentials } : {}),
          ...(item.hadWebhookSecret ? { webhookSecretEnc: item.newWebhookSecret } : {}),
        },
      });
    }
    const updated = await tx.site.findMany({
      where: { id: { in: plan.map((p) => p.id) } },
      select: { id: true, encryptedCredentials: true, webhookSecretEnc: true },
    });
    const byId = new Map(updated.map((s) => [s.id, s]));
    for (const item of plan) {
      const row = byId.get(item.id);
      if (!row) throw new CryptoError("Site disappeared during master key rotation");
      if (item.hadCredentials) {
        const plain = decryptWithKey(row.encryptedCredentials!, newKey);
        if (sha256(plain) !== item.credentialsDigest) {
          throw new CryptoError("Credentials verification failed during master key rotation");
        }
      }
      if (item.hadWebhookSecret) {
        const plain = decryptWithKey(row.webhookSecretEnc!, newKey);
        if (sha256(plain) !== item.webhookDigest) {
          throw new CryptoError("Webhook secret verification failed during master key rotation");
        }
      }
    }
  });

  return {
    dryRun: false,
    sitesScanned: sites.length,
    credentialsReencrypted,
    webhookSecretsReencrypted,
    unchanged: sites.length - plan.filter((p) => p.hadCredentials || p.hadWebhookSecret).length,
  };
}
