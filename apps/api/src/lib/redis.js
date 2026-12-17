import IORedis from 'ioredis';
import { config } from '../config.js';

let conn;
export function redis() {
  conn ??= new IORedis(config.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false });
  return conn;
}

export async function closeRedis() {
  if (conn) await conn.quit().catch(() => {});
  conn = undefined;
}
