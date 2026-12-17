import { Worker } from 'bullmq';
import { pool } from './lib/db.js';
import { flag } from './lib/flags.js';
import { logger } from './lib/logger.js';
import { redis } from './lib/redis.js';
import { detectDelays, markDead, relayOutbox, sendNotification, sweepPending } from './jobs/processors.js';
import { notificationQueue, queuePrefix } from './jobs/queues.js';

export const enqueue = (id, suffix = '') => notificationQueue().add('send', { notificationId: id }, { jobId: suffix ? `${id}:${suffix}` : id });

let worker, timer;
export function startWorker() {
worker = new Worker('notifications', async (job) => sendNotification(job.data.notificationId), { connection: redis(), prefix: queuePrefix(), concurrency: 5 });
  worker.on('failed', async (job, err) => {
  logger.warn({ jobId: job?.id, attempts: job?.attemptsMade, err: err.message }, 'notification job failed');
  if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) await markDead('notifications', job.id, job.name, job.attemptsMade, err.message, job.data).catch(() => {});
});

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    // Incident simulation: pausing the consumer builds a visible backlog.
    if (await flag('worker.pause_notifications')) { if (!worker.isPaused()) worker.pause(); } else if (worker.isPaused()) worker.resume();
    const relayed = await relayOutbox(enqueue);
    const delayed = await detectDelays();
    const swept = await sweepPending(enqueue);
    if (relayed || delayed || swept) logger.info({ relayed, delayed, swept }, 'worker tick');
  } catch (e) {
    logger.error({ err: e.message }, 'worker tick failed'); // next tick retries; all steps are idempotent
  } finally { busy = false; }
}
timer = setInterval(tick, 3000);
logger.info('worker started');
}

export async function stopWorker() {
  clearInterval(timer);
  await worker?.close(); // waits for active jobs
}

// Standalone process (Docker `worker` service). On Render free tier the API starts it in-process instead.
if (process.argv[1] === import.meta.filename) {
  startWorker();
  const shutdown = async (sig) => { logger.info({ sig }, 'worker shutting down'); await stopWorker(); await pool.end(); process.exit(0); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
