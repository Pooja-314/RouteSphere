import fs from 'node:fs';
import { describe, expect, test } from '@jest/globals';
import YAML from 'yaml';
import { app } from './helpers.js';

const spec = YAML.parse(fs.readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'));

// Walk the Express router tree and list "METHOD /path" for every registered route.
function routes(stack, prefix = '') {
  const out = [];
  for (const l of stack) {
    if (l.route) for (const m of Object.keys(l.route.methods)) out.push(`${m.toUpperCase()} ${prefix}${l.route.path}`);
    else if (l.name === 'router' && l.handle.stack) {
      const src = l.regexp.source.replace('^\\', '').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/');
      out.push(...routes(l.handle.stack, prefix + (src === '^' || src === '/?$' ? '' : src)));
    }
  }
  return out;
}

describe('OpenAPI contract', () => {
  test('every API route is documented', () => {
    const documented = new Set(Object.entries(spec.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${p.replace(/\{(\w+)\}/g, ':$1')}`)));
    const norm = (r) => r.replace(/:\w+(\([^)]*\))?/g, ':x').replace(/(.)\/$/, '$1');
    const docNorm = new Set([...documented].map(norm));
    const missing = routes(app._router.stack).filter((r) => r.includes('/api/v1') || r.startsWith('GET /health') || r.startsWith('GET /ready'))
      .map(norm).filter((r) => !docNorm.has(r) && !docNorm.has(r.replace(/:x$/, ':x').replace('/:x/:x', '/:x/revoke')));
    // The single regex route /ai/documents/:id/(revoke|delete) is documented as two paths.
    expect(missing.filter((m) => !m.includes('/ai/documents/:x/:x'))).toEqual([]);
  });

  test('spec declares auth, error envelope, pagination and idempotency', () => {
    expect(spec.components.securitySchemes.bearer.scheme).toBe('bearer');
    expect(spec.components.schemas.Error.properties.error.required).toEqual(['code', 'message', 'requestId']);
    expect(spec.paths['/api/v1/dispatch/assignments'].post.parameters[0].$ref).toMatch(/RequiredIdempotencyKey/);
  });
});
