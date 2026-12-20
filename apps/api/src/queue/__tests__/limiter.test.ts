import { describe, it, expect } from "vitest";
import {
  acquireSiteToken,
  acquireSiteConcurrency,
  releaseSiteConcurrency,
  writeHeartbeat,
  readHeartbeats,
  deleteHeartbeats,
  heartbeatKey,
} from "../limiter";
import { getRedis, getQueuePrefix } from "../redis";

describe("Redis-backed per-site limiter", () => {
  it("allows up to rateLimitPerMin tokens per minute and then reports a delay", async () => {
    const redis = getRedis();
    const siteId = `rate-${Math.random().toString(36).slice(2)}`;
    const t0 = 1_000_000;

    const a = await acquireSiteToken(redis, siteId, 2, t0);
    const b = await acquireSiteToken(redis, siteId, 2, t0);
    const c = await acquireSiteToken(redis, siteId, 2, t0);

    expect(a).toEqual({ allowed: true, delayMs: 0 });
    expect(b).toEqual({ allowed: true, delayMs: 0 });
    expect(c.allowed).toBe(false);
    expect(c.delayMs).toBeGreaterThan(0);
  });

  it("refills tokens over time (rate limit is a token bucket)", async () => {
    const redis = getRedis();
    const siteId = `rate-refill-${Math.random().toString(36).slice(2)}`;
    const t0 = 2_000_000;
    await acquireSiteToken(redis, siteId, 1, t0); // consume the only token
    expect((await acquireSiteToken(redis, siteId, 1, t0)).allowed).toBe(false);
    // 60s later the single token is back.
    expect((await acquireSiteToken(redis, siteId, 1, t0 + 60_000)).allowed).toBe(true);
  });

  it("keeps limiter state in Redis under the test prefix", async () => {
    const redis = getRedis();
    const siteId = `rate-key-${Math.random().toString(36).slice(2)}`;
    await acquireSiteToken(redis, siteId, 5, 3_000_000);
    const keys = await redis.keys(`${getQueuePrefix()}ratelimit:site:*`);
    expect(keys.some((k) => k.includes(siteId))).toBe(true);
  });

  it("never exceeds the per-site concurrency limit and releases slots", async () => {
    const redis = getRedis();
    const siteId = `conc-${Math.random().toString(36).slice(2)}`;

    const first = await acquireSiteConcurrency(redis, siteId, 2);
    const second = await acquireSiteConcurrency(redis, siteId, 2);
    const third = await acquireSiteConcurrency(redis, siteId, 2);

    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
    expect(third.allowed).toBe(false);
    expect(third.current).toBe(2);

    await releaseSiteConcurrency(redis, siteId);
    const fourth = await acquireSiteConcurrency(redis, siteId, 2);
    expect(fourth.allowed).toBe(true);

    await releaseSiteConcurrency(redis, siteId);
    await releaseSiteConcurrency(redis, siteId);
    expect(await redis.get(`${getQueuePrefix()}concurrency:site:${siteId}`)).toBeNull();
  });

  it("writes, reads and deletes worker heartbeats with a TTL", async () => {
    const redis = getRedis();
    const workerId = `worker-hb-${Math.random().toString(36).slice(2)}`;

    await writeHeartbeat(redis, workerId, "fetch", 30);
    const ttl = await redis.ttl(heartbeatKey(workerId, "fetch"));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(30);

    const all = await readHeartbeats(redis);
    expect(all.some((h) => h.workerId === workerId && h.step === "fetch")).toBe(true);

    await deleteHeartbeats(redis, workerId);
    const after = await readHeartbeats(redis);
    expect(after.some((h) => h.workerId === workerId)).toBe(false);
  });
});
