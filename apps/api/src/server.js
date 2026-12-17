import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './lib/db.js';
import { logger } from './lib/logger.js';
import { migrate } from './lib/migrate.js';

if (process.env.MIGRATE_ON_START === 'true') await migrate(config.DATABASE_URL, (m) => logger.info(m));

const server = createApp().listen(config.PORT, () => logger.info({ port: config.PORT }, 'api listening'));

// Free-tier adaptation: Render has no free background workers, so the worker can run in-process.
let stopWorker = async () => {};
if (process.env.RUN_WORKER_IN_API === 'true') {
  const w = await import('./worker.js');
  w.startWorker();
  stopWorker = w.stopWorker;
}

async function shutdown(sig) {
  logger.info({ sig }, 'shutting down');
  server.close(async () => {
    await stopWorker();
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
