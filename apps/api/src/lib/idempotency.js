import crypto from 'node:crypto';
import { one, query } from './db.js';
import { badRequest, conflict } from './errors.js';

/**
 * Wrap a mutating handler so retries with the same Idempotency-Key return the stored
 * response instead of repeating the side effect. Required when `required` is true.
 */
export function idempotent(handler, { required = false } = {}) {
  return async (req, res, next) => {
    const key = req.get('idempotency-key');
    if (!key) {
      if (required) return next(badRequest('Idempotency-Key header is required for this operation'));
      return handler(req, res, next);
    }
    if (!/^[\w.:-]{8,100}$/.test(key)) return next(badRequest('Invalid Idempotency-Key'));
    const hash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const route = `${req.method} ${req.baseUrl}${req.route.path}`;
    try {
      const inserted = await one(
        `INSERT INTO idempotency_keys(key, user_id, route, request_hash) VALUES ($1,$2,$3,$4)
         ON CONFLICT DO NOTHING RETURNING key`, [key, req.user.id, route, hash]);
      if (!inserted) {
        const prev = await one('SELECT * FROM idempotency_keys WHERE user_id=$1 AND key=$2', [req.user.id, key]);
        if (prev.request_hash !== hash || prev.route !== route) return next(conflict('IDEMPOTENCY_MISMATCH', 'Idempotency-Key was reused with a different request'));
        if (prev.response_status == null) return next(conflict('IDEMPOTENCY_IN_PROGRESS', 'A request with this Idempotency-Key is still in progress'));
        res.set('Idempotent-Replay', 'true');
        return res.status(prev.response_status).json(prev.response_body);
      }
      const json = res.json.bind(res);
      res.json = (body) => {
        const p = res.statusCode < 500
          ? query('UPDATE idempotency_keys SET response_status=$3, response_body=$4 WHERE user_id=$1 AND key=$2', [req.user.id, key, res.statusCode, body])
          : query('DELETE FROM idempotency_keys WHERE user_id=$1 AND key=$2', [req.user.id, key]); // 5xx: allow a clean retry
        p.catch(() => {}).finally(() => json(body));
        return res;
      };
      await handler(req, res, next);
    } catch (e) { next(e); }
  };
}
