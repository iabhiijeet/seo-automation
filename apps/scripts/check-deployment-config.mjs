#!/usr/bin/env node
/**
 * Prompt #28: fail-fast guard for production deployment configuration.
 * Checks that no Dockerfile copies .env, .dockerignore files exclude secrets and
 * caches, and docker-compose.prod.yml never publishes Postgres or Redis ports.
 * Also verifies the required prod services, health checks, restart policies,
 * one-shot migration dependency, Caddy domain routing and env template keys.
 *
 * Usage: node scripts/check-deployment-config.mjs [--root <dir>]
 * Exits 0 when every check passes, 1 with explicit reasons otherwise.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const args = process.argv.slice(2);
const rootIndex = args.indexOf("--root");
const ROOT = resolve(rootIndex >= 0 ? args[rootIndex + 1] ?? "." : ".");

const errors = [];
const fail = (msg) => errors.push(msg);

function read(rel) {
  const p = join(ROOT, rel);
  if (!existsSync(p)) {
    fail(`missing required file: ${rel}`);
    return "";
  }
  return readFileSync(p, "utf8");
}

function findDockerfiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", ".next", "dist", "backups"].includes(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) findDockerfiles(full, out);
    else if (entry.name === "Dockerfile" || entry.name.startsWith("Dockerfile.")) out.push(full);
  }
  return out;
}

// 1. No Dockerfile may copy .env (or .env.*) into any build layer.
const dockerfiles = findDockerfiles(ROOT);
if (dockerfiles.length < 2) fail("expected at least two Dockerfiles (api and web)");
for (const file of dockerfiles) {
  const rel = relative(ROOT, file);
  const text = readFileSync(file, "utf8");
  text.split(/\r?\n/).forEach((line, idx) => {
    if (/^\s*(COPY|ADD)\b/i.test(line) && /\.env/i.test(line)) {
      fail(`${rel}:${idx + 1} copies .env into an image layer`);
    }
  });
}

// 2. .dockerignore files must exclude .env, node_modules, .next, scripts/out, docs/.
const requiredIgnores = [".env", "node_modules", ".next", "scripts/out", "docs/"];
for (const rel of [".dockerignore", "api/.dockerignore", "web/.dockerignore"]) {
  const text = read(rel);
  for (const pattern of requiredIgnores) {
    if (!text.split(/\r?\n/).some((line) => line.includes(pattern))) {
      fail(`${rel} does not exclude ${pattern}`);
    }
  }
}

// 3. Parse compose service blocks by 2-space indentation (the file uses 2 spaces).
function parseServices(text) {
  const services = {};
  let current = null;
  let inServices = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^services:\s*(#.*)?$/.test(line)) {
      inServices = true;
      continue;
    }
    if (!inServices) continue;
    if (/^\S/.test(line)) {
      inServices = false;
      current = null;
      continue;
    }
    const serviceMatch = /^  ([A-Za-z0-9_-]+):\s*(#.*)?$/.exec(line);
    if (serviceMatch) {
      current = serviceMatch[1];
      services[current] = [];
      continue;
    }
    if (current) services[current].push(line);
  }
  return services;
}

const composeText = read("docker-compose.prod.yml");
const services = parseServices(composeText);
const expected = ["postgres", "redis", "migrate", "api", "worker", "web", "caddy"];
for (const name of expected) {
  if (!services[name]) fail(`docker-compose.prod.yml is missing service '${name}'`);
}

for (const [dbName, port] of [["postgres", "5432"], ["redis", "6379"]]) {
  const block = services[dbName] ?? [];
  if (block.some((line) => /^\s*(ports|expose):/.test(line))) {
    fail(`docker-compose.prod.yml publishes ${dbName} port(s) (${port} must stay internal)`);
  }
  if (block.some((line) => /^\s*network_mode:\s*host/.test(line))) {
    fail(`docker-compose.prod.yml sets host networking for ${dbName}`);
  }
}

for (const [name, block] of Object.entries(services)) {
  if (!block.some((line) => /^\s*restart:/.test(line))) {
    fail(`service '${name}' has no restart policy`);
  }
  if (name !== "migrate" && !block.some((line) => /^\s*healthcheck:/.test(line))) {
    fail(`service '${name}' has no healthcheck`);
  }
}

const migrateBlock = (services.migrate ?? []).join("\n");
if (!/prisma["',\s]+migrate["',\s]+deploy/.test(migrateBlock)) {
  fail("migrate service must run 'prisma migrate deploy'");
}
if (!/^\s*restart:\s*["']?no["']?/m.test(migrateBlock)) {
  fail("migrate one-shot service must use restart: 'no'");
}
for (const name of ["api", "worker"]) {
  const block = (services[name] ?? []).join("\n");
  if (!/^\s*migrate:\s*$/m.test(block) || !block.includes("service_completed_successfully")) {
    fail(`service '${name}' must wait for migrate: condition: service_completed_successfully`);
  }
}

const caddyBlock = (services.caddy ?? []).join("\n");
if (!caddyBlock.includes("DOMAIN")) fail("caddy service must take DOMAIN from env");
if (!/"80:80"/.test(caddyBlock) || !/"443:443"/.test(caddyBlock)) {
  fail("caddy service must publish 80 and 443");
}
const caddyfile = read("Caddyfile.prod");
if (!caddyfile.includes("{$DOMAIN}")) fail("Caddyfile.prod must use {$DOMAIN}");
if (!caddyfile.includes("/api")) fail("Caddyfile.prod must proxy /api to the API service");

const envExample = read(".env.production.example");
for (const key of [
  "DOMAIN=",
  "DATABASE_URL=",
  "POSTGRES_PASSWORD=",
  "REDIS_PASSWORD=",
  "ADMIN_EMAIL=",
  "ADMIN_PASSWORD=",
  "JWT_SECRET=",
  "MASTER_KEY=",
  "COOKIE_SECURE=true",
  "ALLOW_LIVE_PUBLISH=false",
  "LLM_PROVIDER=",
  "LLM_MODEL=",
  "LLM_API_KEY=",
]) {
  if (!envExample.split(/\r?\n/).some((line) => line.trim().startsWith(key))) {
    fail(`.env.production.example must document ${key}`);
  }
}
for (const line of envExample.split(/\r?\n/)) {
  const m = /^\s*(JWT_SECRET|MASTER_KEY|POSTGRES_PASSWORD|REDIS_PASSWORD|ADMIN_PASSWORD|LLM_API_KEY)=(.*)$/.exec(line);
  if (m && m[2].trim() !== "") {
    fail(`.env.production.example must not contain a value for ${m[1]}`);
  }
}

// 4. Split deploy (Prompt #28.8): api and web are independent apps.
const rootPkg = JSON.parse(read("package.json") || "{}");
if (rootPkg.workspaces) fail("root package.json must not declare npm workspaces (api and web are independent)");
for (const rel of ["api/package.json", "web/package.json"]) {
  const pkg = JSON.parse(read(rel) || "{}");
  for (const field of ["dependencies", "devDependencies"]) {
    if (pkg[field] && pkg[field]["@siteseo/shared"]) {
      fail(`${rel} must not depend on @siteseo/shared`);
    }
  }
}
if (existsSync(join(ROOT, "packages/shared"))) {
  fail("packages/shared must be removed (shared code lives in api/src/shared and web/src/lib/shared)");
}
const vercelConfig = read("web/vercel.json");
if (vercelConfig && !/"framework"\s*:\s*"nextjs"/.test(vercelConfig)) {
  fail("web/vercel.json must set framework to nextjs");
}
const renderConfig = read("api/render.yaml");
for (const needle of ["type: web", "type: worker", "Dockerfile", "/health"]) {
  if (renderConfig && !renderConfig.includes(needle)) {
    fail(`api/render.yaml must define ${needle}`);
  }
}
const webEnvExample = read("web/.env.example");
if (webEnvExample && !webEnvExample.includes("API_ORIGIN=")) {
  fail("web/.env.example must document API_ORIGIN (Vercel /api rewrite target)");
}

if (errors.length) {
  console.error("Deployment config CHECK FAILED:");
  for (const err of errors) console.error(` - ${err}`);
  process.exit(1);
}
console.log(`Deployment config OK (${dockerfiles.length} Dockerfiles, 3 .dockerignore files, ${Object.keys(services).length} compose services).`);
