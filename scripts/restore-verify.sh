#!/usr/bin/env bash
# Restore a dump into a scratch database and verify row counts against the source.
# Usage: SOURCE_URL=postgres://.../routesphere TARGET_URL=postgres://.../routesphere_restore ./scripts/restore-verify.sh backups/x.dump
set -euo pipefail
: "${SOURCE_URL:?}"; : "${TARGET_URL:?}"; dump="${1:?dump file}"
sha256sum -c "$dump.sha256"
psql "$TARGET_URL" -qc "CREATE EXTENSION IF NOT EXISTS vector"
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$TARGET_URL" "$dump"
q="SELECT 'shipments',count(*) FROM shipments UNION ALL SELECT 'gps_events',count(*) FROM gps_events UNION ALL SELECT 'document_chunks',count(*) FROM document_chunks UNION ALL SELECT 'delivery_proofs',count(*) FROM delivery_proofs UNION ALL SELECT 'audit_logs',count(*) FROM audit_logs ORDER BY 1"
diff <(psql "$SOURCE_URL" -Atc "$q") <(psql "$TARGET_URL" -Atc "$q") && echo "restore verified: row counts match"
