import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { many } from '../lib/db.js';
import { AppError, forbidden, unauthorized } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { record } from '../lib/metrics.js';

export function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.set('X-Request-Id', req.id);
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    record(`${req.method} ${req.route?.path ? req.baseUrl + req.route.path : 'unmatched'}`, res.statusCode, ms);
  });
  next();
}

export function authenticate(req, _res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(unauthorized());
  try {
    const p = jwt.verify(token, config.JWT_ACCESS_SECRET, { algorithms: ['HS256'], issuer: 'routesphere' });
    req.user = { id: p.sub, tenantId: p.tid, role: p.role, name: p.name, driverId: p.did ?? null };
    next();
  } catch {
    next(unauthorized('Invalid or expired token'));
  }
}

let matrix = { at: 0, map: {} };
export async function permissionsFor(role) {
  if (Date.now() - matrix.at > 60_000) {
    const rows = await many('SELECT rp.role, p.key FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id');
    const map = {};
    for (const r of rows) (map[r.role] ??= new Set()).add(r.key);
    matrix = { at: Date.now(), map };
  }
  return matrix.map[role] ?? new Set();
}
export const resetPermissionCache = () => { matrix.at = 0; };

export const can = async (user, perm) => (await permissionsFor(user.role)).has(perm);

export const requirePermission = (...perms) => async (req, _res, next) => {
  try {
    const have = await permissionsFor(req.user.role);
    if (!perms.every((p) => have.has(p))) return next(forbidden());
    next();
  } catch (e) { next(e); }
};

export const requireRole = (...roles) => (req, _res, next) => (roles.includes(req.user.role) ? next() : next(forbidden()));

export function errorHandler(err, req, res, _next) {
  if (err?.type === 'entity.parse.failed') err = new AppError(400, 'MALFORMED_JSON', 'Malformed JSON body');
  if (err?.code === 'LIMIT_FILE_SIZE') err = new AppError(413, 'FILE_TOO_LARGE', 'File exceeds 5 MB limit');
  if (err?.code === '23505') err = new AppError(409, 'CONFLICT', 'A conflicting record already exists');
  if (err?.code === '23503') err = new AppError(400, 'INVALID_REFERENCE', 'Referenced record does not exist');
  if (err?.code === '22P02') err = new AppError(400, 'VALIDATION_ERROR', 'Invalid identifier format');
  const known = err instanceof AppError;
  const status = known ? err.status : 500;
  if (!known) logger.error({ err: { message: err?.message, stack: err?.stack }, requestId: req.id }, 'unhandled error');
  res.status(status).json({
    error: {
      code: known ? err.code : 'INTERNAL_ERROR',
      message: known ? err.message : 'An unexpected error occurred',
      ...(known && err.details ? { details: err.details } : {}),
      requestId: req.id,
    },
  });
}
