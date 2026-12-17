import request from 'supertest';
import { createApp } from '../src/app.js';
import { migrate } from '../src/lib/migrate.js';
import { resetFlagCache } from '../src/lib/flags.js';
import { resetPermissionCache } from '../src/middleware/core.js';
import { seed } from '../src/seed.js';

export const app = createApp();
export const api = () => request(app);

export async function freshDb() {
  await migrate(process.env.DATABASE_URL, () => {});
  const ids = await seed(process.env.DATABASE_URL, { log: () => {} });
  resetFlagCache();
  resetPermissionCache();
  return ids;
}

const tokens = {};
export async function token(email) {
  if (tokens[email]) return tokens[email];
  const r = await api().post('/api/v1/auth/login').send({ email, password: 'Demo@12345' });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status}`);
  return (tokens[email] = r.body.accessToken);
}
export const clearTokens = () => { for (const k of Object.keys(tokens)) delete tokens[k]; };

export const as = async (email) => {
  const t = await token(email);
  const wrap = (m) => (url) => api()[m](url).set('Authorization', `Bearer ${t}`);
  return { get: wrap('get'), post: wrap('post'), patch: wrap('patch'), put: wrap('put') };
};

export const futureIso = (h = 24) => new Date(Date.now() + h * 3600_000).toISOString();
export const servicesUp = async () => {
  try { return (await fetch(`${process.env.TRACKING_SERVICE_URL}/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { return false; }
};
