import IORedis from "ioredis";

export const QUEUE_NAMES = ["fetch", "generate", "publish"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

let client: IORedis | null = null;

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
  if (client) return client;
  client = new IORedis(getRedisUrl(), { maxRetriesPerRequest: null, enableReadyCheck: true });
  return client;
}

export function newRedisConnection(): IORedis {
  return new IORedis(getRedisUrl(), { maxRetriesPerRequest: null, enableReadyCheck: true });
}

export async function closeRedis(): Promise<void> {
  if (client) {
    const c = client;
    client = null;
    try { await c.quit(); } catch { c.disconnect(); }
  }
}
