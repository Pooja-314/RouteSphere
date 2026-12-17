import { Queue } from 'bullmq';
import { redis } from '../lib/redis.js';

let q;
export function notificationQueue() {
  q ??= new Queue('notifications', { connection: redis(), defaultJobOptions: { attempts: Number(process.env.NOTIFY_ATTEMPTS ?? 5), backoff: { type: 'exponential', delay: Number(process.env.NOTIFY_BACKOFF_MS ?? 2000) }, removeOnComplete: 1000, removeOnFail: 5000 } });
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
