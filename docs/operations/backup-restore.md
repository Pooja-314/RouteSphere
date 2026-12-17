# Backup and restore

Scripts: [`scripts/backup.sh`](../../scripts/backup.sh) (pg_dump custom format + SHA-256) and
[`scripts/restore-verify.sh`](../../scripts/restore-verify.sh) (checksum → restore into a scratch DB → compare row counts
of shipments, GPS events, document chunks, delivery proofs and audit logs).

```bash
DATABASE_URL=postgres://…/routesphere ./scripts/backup.sh backups
SOURCE_URL=postgres://…/routesphere TARGET_URL=postgres://…/routesphere_restore ./scripts/restore-verify.sh backups/<file>.dump
```

## Validation evidence (local, 2026-12-17)
```
/tmp/bk/routesphere-20261217T153400Z.dump: OK
restore verified: row counts match
```

## Neon
Neon keeps point-in-time history for a short window on the Free plan (branch from a past point in the console).
For assessment purposes run `backup.sh` before each demo and keep dumps outside the database provider.

## RPO / RTO (demo targets)
RPO: last logical dump (run nightly via a scheduled GitHub Action if desired). RTO: ~10 minutes for the demo dataset
(restore + `ready` check). Redis holds no source-of-truth data and needs no backup.
