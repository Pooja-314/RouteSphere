#!/usr/bin/env bash
# Logical backup of the RouteSphere database (works with Neon and local Postgres).
# Usage: DATABASE_URL=postgres://... ./scripts/backup.sh [out-dir]
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}"
out="${1:-backups}"; mkdir -p "$out"
file="$out/routesphere-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$file"
sha256sum "$file" > "$file.sha256"
echo "$file"
