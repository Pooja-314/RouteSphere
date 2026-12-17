import { many, query } from './db.js';

let cache = { at: 0, flags: {} };
// Short TTL so incident toggles take effect quickly without a DB hit per request.
export async function flag(key) {
  if (Date.now() - cache.at > 3000) {
    const rows = await many('SELECT key, enabled FROM feature_flags');
    cache = { at: Date.now(), flags: Object.fromEntries(rows.map((r) => [r.key, r.enabled])) };
  }
  return cache.flags[key] ?? false;
}
export async function setFlag(key, enabled) {
  await query('UPDATE feature_flags SET enabled=$2, updated_at=now() WHERE key=$1', [key, enabled]);
  cache.at = 0;
}
export const resetFlagCache = () => { cache.at = 0; };
