import { z } from 'zod';
import { badRequest } from './errors.js';

export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest('Invalid request', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const paged = (rows, total, { page, pageSize }) => ({ data: rows, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });

/** Whitelisted sort: returns a safe "col dir" string or the default. */
export function sortClause(sort, allowed, fallback) {
  if (!sort) return fallback;
  const [field, dir] = String(sort).split(':');
  if (!allowed[field]) throw badRequest(`Unsupported sort field: ${field}`);
  return `${allowed[field]} ${dir === 'asc' ? 'ASC' : 'DESC'}`;
}
