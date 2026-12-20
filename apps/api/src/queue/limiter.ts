import type IORedis from "ioredis";
import { getQueuePrefix } from "./redis";

/**
 * Redis-backed per-site token bucket. Holds across worker restarts.
 * rate = tokens per minute. capacity = max burst (we use concurrency as burst floor).
 */
export async function acquireSiteToken(
  redis: IORedis,
  siteId: string,
  rateLimitPerMin: number,
  nowMs = Date.now()
): Promise<{ allowed: boolean; delayMs: number }> {
  const rate = Math.max(1, rateLimitPerMin);
  const capacity = Math.max(1, rate);
  const key = `${getQueuePrefix()}ratelimit:site:${siteId}`;
  // Lua: refill tokens by elapsed time, consume 1 if available.
  const lua = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local capacity = tonumber(ARGV[3])
local state = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(state[1])
local ts = tonumber(state[2])
if tokens == nil then tokens = capacity; ts = now end
local elapsed = math.max(0, now - ts)
tokens = math.min(capacity, tokens + (elapsed * rate / 60000))
if tokens >= 1 then
  tokens = tokens - 1
  redis.call('HMSET', key, 'tokens', tokens, 'ts', now)
  redis.call('PEXPIRE', key, 120000)
  return {1, 0}
else
  local deficit = 1 - tokens
  local delay = math.ceil(deficit * 60000 / rate)
  redis.call('HMSET', key, 'tokens', tokens, 'ts', now)
  redis.call('PEXPIRE', key, 120000)
  return {0, delay}
end`;
  const res = (await redis.eval(lua, 1, key, String(nowMs), String(rate), String(capacity))) as [number, number];
  return { allowed: res[0] === 1, delayMs: Number(res[1] || 0) };
}

export async function acquireSiteConcurrency(
  redis: IORedis,
  siteId: string,
  maxConcurrency: number,
  ttlMs = 5 * 60 * 1000
): Promise<{ allowed: boolean; current: number }> {
  const key = `${getQueuePrefix()}concurrency:site:${siteId}`;
  const limit = Math.max(1, maxConcurrency);
  const lua = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local cur = tonumber(redis.call('GET', key) or '0')
if cur < limit then
  cur = redis.call('INCR', key)
  if cur == 1 then redis.call('PEXPIRE', key, ttl) else redis.call('PEXPIRE', key, ttl) end
  return {1, cur}
end
return {0, cur}`;
  const res = (await redis.eval(lua, 1, key, String(limit), String(ttlMs))) as [number, number];
  return { allowed: res[0] === 1, current: Number(res[1] || 0) };
}

export async function releaseSiteConcurrency(redis: IORedis, siteId: string): Promise<void> {
  const key = `${getQueuePrefix()}concurrency:site:${siteId}`;
  const lua = `
local key = KEYS[1]
local cur = tonumber(redis.call('GET', key) or '0')
if cur <= 1 then redis.call('DEL', key) else redis.call('DECR', key) end
return 1`;
  await redis.eval(lua, 1, key);
}

export function heartbeatKey(workerId: string, step: string): string {
  return `${getQueuePrefix()}worker:heartbeat:${step}:${workerId}`;
}

export async function writeHeartbeat(redis: IORedis, workerId: string, step: string, ttlSec = 30): Promise<void> {
  const key = heartbeatKey(workerId, step);
  await redis.set(key, JSON.stringify({ workerId, step, ts: Date.now() }), "EX", ttlSec);
}

// Defined locally to avoid a circular import with ./redis (QUEUE_NAMES is a
// plain constant there, but keeping limiter dependency-light is preferable).
const QUEUE_NAMES_FOR_HEARTBEAT = ["fetch", "generate", "publish"] as const;

export async function deleteHeartbeats(redis: IORedis, workerId: string): Promise<void> {
  const keys = QUEUE_NAMES_FOR_HEARTBEAT.map((step) => heartbeatKey(workerId, step));
  if (keys.length > 0) await redis.del(...keys);
}

export async function readHeartbeats(redis: IORedis): Promise<Array<{ workerId: string; step: string; ts: number }>> {
  const prefix = `${getQueuePrefix()}worker:heartbeat:`;
  const keys: string[] = [];
  let cursor = "0";
  do {
    const [next, batch] = await redis.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 100);
    cursor = next;
    keys.push(...batch);
  } while (cursor !== "0");
  if (keys.length === 0) return [];
  const vals = await redis.mget(keys);
  const out: Array<{ workerId: string; step: string; ts: number }> = [];
  for (const v of vals) {
    if (!v) continue;
    try { out.push(JSON.parse(v)); } catch { /* ignore */ }
  }
  return out;
}
