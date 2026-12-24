import { normalizeMasterKey } from "../apps/api/src/lib/crypto";
import { rotateMasterKey } from "../apps/api/src/services/masterKeyRotation";
import { closeRedis } from "../apps/api/src/queue/redis";

/**
 * Usage (keys come from environment variables only, never CLI args or logs):
 *   NEW_MASTER_KEY=<new base64 32-byte key> npm run rotate:master-key -- --dry-run
 *   NEW_MASTER_KEY=<new base64 32-byte key> npm run rotate:master-key
 *
 * MASTER_KEY is the current key; NEW_MASTER_KEY is the replacement.
 * After success, replace MASTER_KEY in the runtime env with NEW_MASTER_KEY and
 * unset NEW_MASTER_KEY. Never print either key.
 */
async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const oldEnv = args.includes("--old-key-env") ? args[args.indexOf("--old-key-env") + 1] : "MASTER_KEY";
  const newEnv = args.includes("--new-key-env") ? args[args.indexOf("--new-key-env") + 1] : "NEW_MASTER_KEY";
  if (!oldEnv || !newEnv) throw new Error("Missing environment variable name after --old-key-env / --new-key-env");

  const oldKey = normalizeMasterKey(process.env[oldEnv], oldEnv);
  const newKey = normalizeMasterKey(process.env[newEnv], newEnv);

  const result = await rotateMasterKey({ oldKey, newKey, dryRun });
  console.log(
    `[rotate-master-key] ${dryRun ? "DRY RUN" : "APPLIED"}: ` +
    `sites=${result.sitesScanned}, credentials=${result.credentialsReencrypted}, ` +
    `webhookSecrets=${result.webhookSecretsReencrypted}, unchanged=${result.unchanged}`
  );
  if (dryRun) console.log("[rotate-master-key] No database rows were modified.");
}

main()
  .catch((err) => {
    // Print only a generic error message; never print key material or decrypted values.
    console.error(`[rotate-master-key] FAILED: ${err instanceof Error ? err.message : "unknown error"}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeRedis().catch(() => {});
  });
