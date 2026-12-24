import IORedis from "ioredis";

export const QUEUE_NAMES = ["fetch", "generate", "publish"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

// Cache the shared client on globalThis so vi.resetModules() in tests never
// creates additional Redis connections (prevents handle/connection leaks).
const globalForRedis = globalThis as unknown as { ssaRedisClient?: IORedis | null };

function currentClient(): IORedis | null {
  return globalForRedis.ssaRedisClient ?? null;
}

function setClient(value: IORedis | null): void {
  globalForRedis.ssaRedisClient = value;
}

export function getRedisUrl(): string {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("REDIS_URL is required for queue operations");
  return url;
}

export function getQueuePrefix(): string {
  const p = process.env.QUEUE_PREFIX?.trim();
  return p ? `${p}:` : "ssa:";
}

export function getRedis(): IORedis {
  const existing = currentClient();
  if (existing && existing.status !== "end") return existing;
  const next = new IORedis(getRedisUrl(), { maxRetriesPerRequest: null, enableReadyCheck: true });
  setClient(next);
  return next;
}

export function newRedisConnection(): IORedis {
  return new IORedis(getRedisUrl(), { maxRetriesPerRequest: null, enableReadyCheck: true });
}

export async function closeRedis(): Promise<void> {
  const c = currentClient();
  if (c) {
    setClient(null);
    try { await c.quit(); } catch { c.disconnect(); }
  }
}
