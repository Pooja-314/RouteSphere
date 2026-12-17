import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import jwt from 'jsonwebtoken';
import { pool, query } from '../src/lib/db.js';
import { api, as, clearTokens, freshDb } from './helpers.js';

beforeAll(async () => { await freshDb(); clearTokens(); });
afterAll(() => pool.end());

const login = (email, password = 'Demo@12345') => api().post('/api/v1/auth/login').send({ email, password });
const cookieOf = (r) => r.headers['set-cookie'].find((c) => c.startsWith('rs_refresh=')).split(';')[0];
const refresh = (cookie) => api().post('/api/v1/auth/refresh').set('Cookie', cookie).set('X-Requested-With', 'routesphere');

describe('authentication', () => {
  test('login returns access token, httpOnly refresh cookie and permissions', async () => {
    const r = await login('dispatcher@routesphere.dev');
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ role: 'DISPATCHER', email: 'dispatcher@routesphere.dev' });
    expect(r.body.user.permissions).toContain('dispatch:assign');
    expect(r.body.user).not.toHaveProperty('password_hash');
    const set = r.headers['set-cookie'][0];
    expect(set).toMatch(/HttpOnly/);
    expect(set).toMatch(/SameSite=Strict/);
  });

  test('wrong password and unknown user give the same generic 401', async () => {
    const a = await login('dispatcher@routesphere.dev', 'wrong');
    const b = await login('nobody@routesphere.dev', 'wrong');
    expect(a.status).toBe(401);
    expect(b.body.error.message).toBe(a.body.error.message);
  });

  test('invalid login payload is a 400 with details', async () => {
    const r = await api().post('/api/v1/auth/login').send({ email: 'not-an-email' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect(r.body.error.requestId).toBeTruthy();
  });

  test('refresh rotates the token; reusing the old one revokes the family', async () => {
    const r = await login('admin@routesphere.dev');
    const c1 = cookieOf(r);
    const r2 = await refresh(c1);
    expect(r2.status).toBe(200);
    const c2 = cookieOf(r2);
    expect(c2).not.toBe(c1);
    const reuse = await refresh(c1);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.message).toMatch(/reuse/);
    expect((await refresh(c2)).status).toBe(401); // whole family revoked
  });

  test('refresh requires the CSRF header', async () => {
    const r = await login('admin@routesphere.dev');
    expect((await api().post('/api/v1/auth/refresh').set('Cookie', cookieOf(r))).status).toBe(401);
  });

  test('logout revokes the refresh token', async () => {
    const c = cookieOf(await login('warehouse@routesphere.dev'));
    expect((await api().post('/api/v1/auth/logout').set('Cookie', c).set('X-Requested-With', 'routesphere')).status).toBe(204);
    expect((await refresh(c)).status).toBe(401);
  });

  test('deactivated users cannot log in and their sessions are revoked', async () => {
    const c = cookieOf(await login('driver4@routesphere.dev'));
    const admin = await as('admin@routesphere.dev');
    const users = (await admin.get('/api/v1/admin/users?role=DRIVER&pageSize=50')).body.data;
    const d4 = users.find((u) => u.email === 'driver4@routesphere.dev');
    expect((await admin.patch(`/api/v1/admin/users/${d4.id}`).send({ isActive: false })).status).toBe(200);
    expect((await login('driver4@routesphere.dev')).status).toBe(401);
    expect((await refresh(c)).status).toBe(401);
    await query('UPDATE users SET is_active=true WHERE id=$1', [d4.id]);
  });

  test('missing, malformed, expired and wrongly-signed tokens are rejected', async () => {
    expect((await api().get('/api/v1/shipments')).status).toBe(401);
    expect((await api().get('/api/v1/shipments').set('Authorization', 'Bearer abc')).status).toBe(401);
    const expired = jwt.sign({ tid: 'x', role: 'FLEET_ADMIN' }, process.env.JWT_ACCESS_SECRET, { subject: 'x', expiresIn: -10, issuer: 'routesphere' });
    expect((await api().get('/api/v1/shipments').set('Authorization', `Bearer ${expired}`)).status).toBe(401);
    const forged = jwt.sign({ tid: 'x', role: 'FLEET_ADMIN' }, 'another-secret-another-secret-123456', { subject: 'x', issuer: 'routesphere' });
    expect((await api().get('/api/v1/shipments').set('Authorization', `Bearer ${forged}`)).status).toBe(401);
  });

  test('security headers and request id are set', async () => {
    const r = await api().get('/health').set('X-Request-Id', 'test-request-0001');
    expect(r.headers['x-request-id']).toBe('test-request-0001');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
  });
});
