import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import express from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { one, query, tx } from '../lib/db.js';
import { unauthorized } from '../lib/errors.js';
import { ah, parse } from '../lib/http.js';
import { authenticate, permissionsFor } from '../middleware/core.js';

const COOKIE = 'rs_refresh';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function signAccess(user) {
  return jwt.sign({ tid: user.tenant_id, role: user.role, name: user.name, did: user.driver_id ?? undefined }, config.JWT_ACCESS_SECRET, {
    subject: user.id, expiresIn: config.ACCESS_TOKEN_TTL_SEC, issuer: 'routesphere', algorithm: 'HS256',
  });
}

async function issueRefresh(db, userId, familyId = crypto.randomUUID()) {
  const token = crypto.randomBytes(48).toString('base64url');
  const row = await db.one(
    `INSERT INTO refresh_tokens(user_id, family_id, token_hash, expires_at) VALUES ($1,$2,$3, now() + ($4 || ' days')::interval) RETURNING id`,
    [userId, familyId, sha(token), String(config.REFRESH_TOKEN_TTL_DAYS)]);
  return { token, id: row.id };
}

const loadUser = (db, where, val) => db.one(
  `SELECT u.*, d.id AS driver_id FROM users u LEFT JOIN drivers d ON d.user_id = u.id WHERE ${where} = $1`, [val]);

function setCookie(res, token) {
  res.cookie(COOKIE, token, { httpOnly: true, secure: config.COOKIE_SECURE, sameSite: 'strict', path: '/api/v1/auth', maxAge: config.REFRESH_TOKEN_TTL_DAYS * 86400_000 });
}

async function session(user) {
  return {
    accessToken: signAccess(user),
    expiresIn: config.ACCESS_TOKEN_TTL_SEC,
    user: { id: user.id, name: user.name, email: user.email, role: user.role, tenantId: user.tenant_id, driverId: user.driver_id, permissions: [...await permissionsFor(user.role)] },
  };
}

// CSRF: refresh/logout rely on a SameSite=strict cookie AND a custom header that cross-site forms cannot send.
const csrfHeader = (req, _res, next) => (req.get('x-requested-with') === 'routesphere' ? next() : next(unauthorized('Missing CSRF header')));

export const router = express.Router();

router.post('/login', ah(async (req, res) => {
  const { email, password } = parse(z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }), req.body);
  const user = await loadUser({ one }, 'u.email', email.toLowerCase());
  // Compare against a dummy hash when the user is missing to keep timing similar.
  const ok = await bcrypt.compare(password, user?.password_hash ?? '$2a$10$CwTycUXWue0Thq9StjUM0uJ8.3zVYQ1Q9yKXr7hWg7GgH3wz4n3Wy');
  if (!user || !ok || !user.is_active) {
    await audit(req, 'auth.login_failed', 'user', null, { email: email.toLowerCase() });
    throw unauthorized('Invalid email or password');
  }
  const { token } = await issueRefresh({ one }, user.id);
  setCookie(res, token);
  req.user = { id: user.id, tenantId: user.tenant_id };
  await audit(req, 'auth.login', 'user', user.id);
  res.json(await session(user));
}));

router.post('/refresh', csrfHeader, ah(async (req, res) => {
  const presented = req.cookies?.[COOKIE];
  if (!presented) throw unauthorized('No refresh token');
  const result = await tx(async (db) => {
    const row = await db.one('SELECT * FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE', [sha(presented)]);
    if (!row) return { error: 'Invalid refresh token' };
    if (row.revoked_at) {
      // Reuse of a rotated token: assume theft and revoke the whole family.
      await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id=$1 AND revoked_at IS NULL', [row.family_id]);
      return { error: 'Refresh token reuse detected; session revoked', reuse: true };
    }
    if (row.expires_at < new Date()) return { error: 'Refresh token expired' };
    const user = await loadUser(db, 'u.id', row.user_id);
    if (!user?.is_active) return { error: 'Account disabled' };
    const next = await issueRefresh(db, user.id, row.family_id);
    await db.query('UPDATE refresh_tokens SET revoked_at=now(), replaced_by=$2 WHERE id=$1', [row.id, next.id]);
    return { user, token: next.token };
  });
  if (result.error) {
    res.clearCookie(COOKIE, { path: '/api/v1/auth' });
    throw unauthorized(result.error);
  }
  setCookie(res, result.token);
  res.json(await session(result.user));
}));

router.post('/logout', csrfHeader, ah(async (req, res) => {
  const presented = req.cookies?.[COOKIE];
  if (presented) {
    const row = await one('SELECT family_id FROM refresh_tokens WHERE token_hash=$1', [sha(presented)]);
    if (row) await query('UPDATE refresh_tokens SET revoked_at=now() WHERE family_id=$1 AND revoked_at IS NULL', [row.family_id]);
  }
  res.clearCookie(COOKIE, { path: '/api/v1/auth' });
  res.status(204).end();
}));

router.post('/logout-all', authenticate, ah(async (req, res) => {
  await query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.user.id]);
  await audit(req, 'auth.logout_all', 'user', req.user.id);
  res.status(204).end();
}));

router.get('/me', authenticate, ah(async (req, res) => {
  const user = await loadUser({ one }, 'u.id', req.user.id);
  if (!user) throw unauthorized();
  const s = await session(user);
  res.json({ user: s.user });
}));
