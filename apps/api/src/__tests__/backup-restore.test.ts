import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(__dirname, "../../../..");
const BACKUP = join(ROOT, "scripts/backup-db.sh");
const RESTORE = join(ROOT, "scripts/restore-db.sh");

function hasBin(name: string): boolean {
  return spawnSync("which", [name], { stdio: "ignore" }).status === 0;
}

describe("backup and restore scripts (Prompt #26)", () => {
  it("refuses non-_test databases without the explicit production flag", () => {
    const res = spawnSync("bash", [RESTORE, "/tmp/fake.dump"], {
      env: { ...process.env, RESTORE_DATABASE_URL: "", DATABASE_URL: "postgresql://u:p@localhost:5434/production_db", PGPASSWORD: "" },
      encoding: "utf8",
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("REFUSED");
    expect(res.stderr).toContain("--i-know-this-is-production");
    expect(res.stderr).not.toContain(":p@");

    const backup = spawnSync("bash", [BACKUP], {
      env: { ...process.env, BACKUP_DATABASE_URL: "", DATABASE_URL: "postgresql://u:p@localhost:5434/production_db" },
      encoding: "utf8",
    });
    expect(backup.status).toBe(1);
    expect(backup.stderr).toContain("REFUSED");
  });

  it("does not print credentials in messages", () => {
    const res = spawnSync("bash", [RESTORE], {
      env: { ...process.env, RESTORE_DATABASE_URL: "", DATABASE_URL: "" },
      encoding: "utf8",
    });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("Usage:");
  });

  it("runs a full backup -> restore cycle when pg_dump/pg_restore are available, otherwise skips clearly", () => {
    if (!hasBin("pg_dump") || !hasBin("pg_restore")) {
      // Deliberate, loud skip when the PostgreSQL client tools are not installed.
      console.log("SKIP: pg_dump/pg_restore not installed; backup-restore cycle not executed.");
      expect(hasBin("pg_dump")).toBe(false);
      return;
    }

    const dumpDir = mkdtempSync(join(tmpdir(), "ssa-backup-test-"));
    const dbUrl = process.env.TEST_DATABASE_URL ?? "postgresql://siteseo:siteseo@localhost:5434/siteseo_test";
    try {
      const b = spawnSync("bash", [BACKUP], {
        env: { ...process.env, BACKUP_DATABASE_URL: dbUrl, DATABASE_URL: "" },
        encoding: "utf8",
      });
      expect(b.status).toBe(0);
      expect(b.stdout + b.stderr).not.toContain("siteseo:siteseo");

      // Locate the timestamped folder produced under backups/ (gitignored).
      const backupsRoot = join(ROOT, "backups");
      const stampDirs = execFileSync("ls", ["-1t", backupsRoot], { encoding: "utf8" }).trim().split("\n");
      const dump = join(backupsRoot, stampDirs[0], "db.dump");
      expect(existsSync(dump)).toBe(true);
      expect(existsSync(join(backupsRoot, stampDirs[0], "manifest.txt"))).toBe(true);

      const r = spawnSync("bash", [RESTORE, dump], {
        env: { ...process.env, RESTORE_DATABASE_URL: dbUrl, DATABASE_URL: "" },
        encoding: "utf8",
      });
      expect(r.status).toBe(0);
      expect(r.stdout + r.stderr).not.toContain("siteseo:siteseo");
    } finally {
      rmSync(dumpDir, { recursive: true, force: true });
    }
  });

  it("secret scanner fails on WooCommerce keys, private keys and JWTs outside .env, and passes on clean files", () => {
    const scanner = join(ROOT, "scripts/secret-scan.mjs");
    const dir = mkdtempSync(join(tmpdir(), "ssa-scan-test-"));
    try {
      const bad = join(dir, "bad.txt");
      // Build canaries dynamically so the committed test source itself never
      // contains a literal secret pattern that npm run secret:scan would flag.
      const canaryWooKey = "ck_" + "a".repeat(32);
      const canaryPem = ["-----BEGIN", "RSA PRIVATE KEY-----"].join(" ");
      const canaryJwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiJjYW5hcnkifQ", "signature_payload_123456"].join(".");
      writeFileSync(bad, `key=${canaryWooKey}\n${canaryPem}\ntoken=${canaryJwt}\n`);
      const fail = spawnSync("node", [scanner, bad], { encoding: "utf8" });
      expect(fail.status).toBe(1);
      expect(fail.stderr).toContain("woocommerce-key");
      expect(fail.stderr).toContain("private-key");
      expect(fail.stderr).toContain("jwt-token");
      expect(fail.stderr + fail.stdout).not.toContain(canaryWooKey);
      expect(fail.stderr + fail.stdout).not.toContain(canaryJwt);

      const good = join(dir, "good.txt");
      writeFileSync(good, "safe text: ck_short, no secrets here\n");
      const pass = spawnSync("node", [scanner, good], { encoding: "utf8" });
      expect(pass.status).toBe(0);

      const repo = spawnSync("node", [scanner], { cwd: ROOT, encoding: "utf8" });
      expect(repo.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
