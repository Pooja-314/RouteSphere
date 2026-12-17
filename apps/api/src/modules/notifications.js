import express from 'express';
import { many, one, query } from '../lib/db.js';
import { notFound } from '../lib/errors.js';
import { ah, pageQuery, paged, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();

router.get('/', requirePermission('notification:read'), ah(async (req, res) => {
  const f = parse(pageQuery, req.query);
  const total = (await one('SELECT count(*)::int n FROM notifications WHERE user_id=$1', [req.user.id])).n;
  const unread = (await one('SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [req.user.id])).n;
  const rows = await many('SELECT id, kind, title, body, channel, status, attempts, read_at, created_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2 OFFSET $3', [req.user.id, f.pageSize, (f.page - 1) * f.pageSize]);
  res.json({ ...paged(rows, total, f), unread });
}));

router.post('/:id/read', requirePermission('notification:read'), ah(async (req, res) => {
  const r = await one('UPDATE notifications SET read_at=coalesce(read_at, now()) WHERE id=$1 AND user_id=$2 RETURNING id', [req.params.id, req.user.id]);
  if (!r) throw notFound('Notification');
  res.json({ data: r });
}));

router.post('/read-all', requirePermission('notification:read'), ah(async (req, res) => {
  await query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [req.user.id]);
  res.status(204).end();
}));
