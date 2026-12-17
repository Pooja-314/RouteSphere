import { Queue } from 'bullmq';
import { redis } from '../lib/redis.js';

// Prefix isolates environments sharing one Redis (e.g. tests vs a local dev worker, or a shared free-tier instance).
export const queuePrefix = () => process.env.QUEUE_PREFIX || 'routesphere';

let q;
export function notificationQueue() {
  q ??= new Queue('notifications', { connection: redis(), prefix: queuePrefix(), defaultJobOptions: { attempts: Number(process.env.NOTIFY_ATTEMPTS ?? 5), backoff: { type: 'exponential', delay: Number(process.env.NOTIFY_BACKOFF_MS ?? 2000) }, removeOnComplete: 1000, removeOnFail: 5000 } });
  return q;
}

export async function queueStats() {
  try {
    const counts = await notificationQueue().getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed', 'paused');
    return { notifications: counts, healthy: true };
  } catch (e) {
    return { healthy: false, error: e.message };
  }
}
