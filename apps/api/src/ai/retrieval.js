import { tracking } from '../integrations/services.js';
import { many } from '../lib/db.js';
import { sanitizeRetrieved } from './guard.js';

/**
 * Role- and tenant-aware retrieval. Authorization is applied in SQL, before ranking,
 * so unauthorised, deleted, revoked or expired chunks can never be returned.
 */
export async function retrieve(user, question, k = 4) {
  const filters = `c.tenant_id = $1 AND $2::user_role = ANY(d.access_roles) AND d.deleted_at IS NULL AND d.revoked_at IS NULL
                   AND (d.retention_until IS NULL OR d.retention_until >= current_date)`;
  let rows, mode = 'vector';
  try {
    const { embeddings } = await tracking.embed([question]);
    rows = await many(`SELECT c.id, c.content, d.title, d.source_ref, 1 - (c.embedding <=> $3::vector) AS score
      FROM document_chunks c JOIN documents d ON d.id=c.document_id WHERE ${filters}
      ORDER BY c.embedding <=> $3::vector LIMIT $4`, [user.tenantId, user.role, JSON.stringify(embeddings[0]), k]);
    rows = rows.filter((r) => r.score > 0.05);
  } catch {
    // Embedding service down: degrade to keyword search over the same authorised set.
    mode = 'keyword';
    const words = question.toLowerCase().match(/[a-z]{4,}/g)?.slice(0, 6) ?? [];
    if (!words.length) return { chunks: [], mode };
    rows = await many(`SELECT c.id, c.content, d.title, d.source_ref, 0.0 AS score FROM document_chunks c JOIN documents d ON d.id=c.document_id
      WHERE ${filters} AND c.content ILIKE ANY($3) LIMIT $4`, [user.tenantId, user.role, words.map((w) => `%${w}%`), k]);
  }
  let strippedLines = 0;
  const chunks = rows.map((r) => {
    const s = sanitizeRetrieved(r.content);
    strippedLines += s.stripped;
    return { id: `doc:${r.id}`, title: r.title, sourceRef: r.source_ref, text: s.text, score: Number(r.score) };
  });
  return { chunks, mode, strippedLines };
}
