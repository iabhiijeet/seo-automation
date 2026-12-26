import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(__dirname, "../../..");
const GUARD = join(ROOT, "scripts/check-deployment-config.mjs");
const BACKUP = join(ROOT, "scripts/backup-db.sh");
const RESTORE = join(ROOT, "scripts/restore-db.sh");

const FIXTURE_FILES = [
  ".dockerignore",
  "api/.dockerignore",
  "web/.dockerignore",
  "api/Dockerfile",
  "web/Dockerfile",
  "docker-compose.prod.yml",
  "Caddyfile.prod",
  ".env.production.example",
  "package.json",
  "api/package.json",
  "web/package.json",
  "web/vercel.json",
  "api/render.yaml",
  "web/.env.example",
];

function copyFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "ssa-deploy-config-"));
  for (const rel of FIXTURE_FILES) {
    const target = join(dir, rel);
    cpSync(join(ROOT, rel), target);
  }
  return dir;
}

function runGuard(dir: string) {
  return spawnSync("node", [GUARD, "--root", dir], { encoding: "utf8" });
}

describe("production deployment config guard (Prompt #28)", () => {
  it("passes on the committed Dockerfiles, .dockerignore files and compose stack", () => {
    const res = spawnSync("node", [GUARD], { cwd: ROOT, encoding: "utf8" });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("Deployment config OK");
  });

  it("fails if any Dockerfile copies .env", () => {
    const dir = copyFixture();
    try {
      const dockerfile = join(dir, "api/Dockerfile");
      writeFileSync(dockerfile, readFileSync(dockerfile, "utf8") + "\nCOPY api/.env /app/api/.env\n");
      const res = runGuard(dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("copies .env");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails if docker-compose.prod.yml publishes the Postgres port", () => {
    const dir = copyFixture();
    try {
      const compose = join(dir, "docker-compose.prod.yml");
      writeFileSync(
        compose,
        readFileSync(compose, "utf8").replace(
          "    # Intentionally NO `ports`: internal network only.\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready",
          "    ports:\n      - \"5432:5432\"\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready"
        )
      );
      const res = runGuard(dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("publishes postgres port(s)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails if docker-compose.prod.yml publishes the Redis port", () => {
    const dir = copyFixture();
    try {
      const compose = join(dir, "docker-compose.prod.yml");
      writeFileSync(
        compose,
        readFileSync(compose, "utf8").replace(
          "    # Intentionally NO `ports`: internal network only.\n    healthcheck:\n      test: [\"CMD\", \"redis-cli\"",
          "    ports:\n      - \"6379:6379\"\n    healthcheck:\n      test: [\"CMD\", \"redis-cli\""
        )
      );
      const res = runGuard(dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("publishes redis port(s)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("requires explicit production acknowledgement for --compose backups and restores", () => {
    const backup = spawnSync("bash", [BACKUP, "--compose"], { encoding: "utf8" });
    expect(backup.status).toBe(1);
    expect(backup.stderr).toContain("REFUSED");
    expect(backup.stderr).toContain("--i-know-this-is-production");

    const restore = spawnSync("bash", [RESTORE, "--compose", "/tmp/fake.dump"], { encoding: "utf8" });
    expect(restore.status).toBe(1);
    expect(restore.stderr).toContain("REFUSED");
  });
});
