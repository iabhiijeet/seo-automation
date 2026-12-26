import { Queue, type JobsOptions } from "bullmq";
import { getRedis, getQueuePrefix, type QueueName, QUEUE_NAMES } from "./redis";

export type JobPayload = {
  batchId: string;
  itemId: string;
  siteId: string;
  step: QueueName;
  listId?: string;
};

// Cache Queue instances on globalThis so vi.resetModules() in tests reuses the
// same BullMQ queues instead of leaking Redis-backed clients across files.
const globalForQueues = globalThis as unknown as {
  ssaQueues?: Map<QueueName, Queue<JobPayload>>;
};

function queues(): Map<QueueName, Queue<JobPayload>> {
  if (!globalForQueues.ssaQueues) globalForQueues.ssaQueues = new Map();
  return globalForQueues.ssaQueues;
}

export function getQueue(name: QueueName): Queue<JobPayload> {
  const map = queues();
  const existing = map.get(name);
  if (existing) return existing;
  const q = new Queue<JobPayload>(name, {
    connection: getRedis(),
    prefix: getQueuePrefix(),
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: 1000,
      removeOnFail: 2000,
    },
  });
  map.set(name, q);
  return q;
}

export function getAllQueues(): Queue<JobPayload>[] {
  return QUEUE_NAMES.map(getQueue);
}

export function jobId(siteId: string, step: QueueName, itemId: string): string {
  return `${siteId}:${step}:${itemId}`;
}

export async function closeQueues(): Promise<void> {
  const map = queues();
  for (const q of map.values()) {
    try { await q.close(); } catch { /* ignore */ }
  }
  map.clear();
}

export async function enqueueJob(name: QueueName, payload: JobPayload, opts: JobsOptions = {}) {
  const q = getQueue(name);
  const id = jobId(payload.siteId, name, payload.itemId);
  // Ignore duplicates while one is queued or running.
  const existing = await q.getJob(id);
  if (existing) {
    const state = await existing.getState();
    if (["waiting", "delayed", "active", "prioritized", "waiting-children"].includes(state)) {
      return { enqueued: false, jobId: id, state };
    }
    // old completed/failed job with same id can be removed to allow retry when explicitly requested
    try { await existing.remove(); } catch { /* race */ }
  }
  await q.add(name, payload, { ...opts, jobId: id });
  return { enqueued: true, jobId: id };
}

export async function removeQueuedJob(name: QueueName, siteId: string, itemId: string) {
  const q = getQueue(name);
  const id = jobId(siteId, name, itemId);
  const job = await q.getJob(id);
  if (!job) return false;
  const state = await job.getState();
  if (state === "waiting" || state === "delayed" || state === "prioritized") {
    try { await job.remove(); return true; } catch { return false; }
  }
  return false;
}
