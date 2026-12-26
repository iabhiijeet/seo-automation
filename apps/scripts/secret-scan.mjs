#!/usr/bin/env node
/**
 * Prompt #26: fail on committed secrets outside .env files.
 * Patterns: WooCommerce ck_/cs_ + 20+ hex chars, PEM private keys, JWT-like tokens.
 * Usage: node scripts/secret-scan.mjs [--root <dir>] [file ...]
 * With no file args, scans all git-tracked files under --root (default: repo root).
 * Matched secret values are NEVER printed — only file, line and pattern name.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const PATTERNS = [
  { name: "woocommerce-key", re: /(?<![A-Za-z0-9_])(?:ck|cs)_[0-9a-f]{20,}\b/gi },
  { name: "private-key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { name: "jwt-token", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
];

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", "coverage", "backups", "out"]);
const SKIP_SUFFIXES = [".env", ".dump", ".sql", ".png", ".jpg", ".jpeg", ".gif", ".ico", ".pdf", ".zip", ".gz", ".woff", ".woff2"];

export function scanText(text, filePath) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const p of PATTERNS) {
      p.re.lastIndex = 0;
      if (p.re.test(lines[i])) findings.push({ file: filePath, line: i + 1, pattern: p.name });
    }
  }
  return findings;
}

function isExcluded(relPath) {
  const parts = relPath.split("/");
  if (parts.some((p) => SKIP_DIRS.has(p))) return true;
  if (relPath.split("/").some((p) => p === ".env" || p.startsWith(".env."))) return true;
  if (SKIP_SUFFIXES.some((s) => relPath.endsWith(s))) return true;
  return false;
}

export function scanFiles(root, files) {
  const all = [];
  for (const file of files) {
    const abs = resolve(root, file);
    const rel = relative(root, abs);
    if (isExcluded(rel)) continue;
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (!st.isFile() || st.size > 4 * 1024 * 1024) continue;
    const buf = readFileSync(abs);
    if (buf.includes(0)) continue; // binary
    all.push(...scanText(buf.toString("utf8"), rel));
  }
  return all;
}

export function trackedFiles(root) {
  const raw = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "buffer" });
  return raw.toString("utf8").split("\0").filter(Boolean);
}

function main() {
  const args = process.argv.slice(2);
  let root = process.cwd();
  const explicit = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--root") {
      root = resolve(args[++i]);
    } else {
      explicit.push(args[i]);
    }
  }
  const files = explicit.length > 0 ? explicit : trackedFiles(root);
  const findings = scanFiles(root, files);
  if (findings.length === 0) {
    console.log(`Secret scan OK (${files.length} file(s) checked, no secrets found).`);
    return;
  }
  for (const f of findings) {
    console.error(`SECRET FOUND: ${f.file}:${f.line} (${f.pattern}) [value redacted]`);
  }
  console.error(`${findings.length} potential secret(s) found outside .env files.`);
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) main();
