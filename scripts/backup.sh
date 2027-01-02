#!/usr/bin/env bash
# Logical backup of the PingLoop database (custom format, compressed).
#   DATABASE_URL=postgres://... ./scripts/backup.sh [backup-dir]
# Keeps the newest $KEEP backups (default 14). Restore: see RUNBOOK.md.
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}"
DIR="${1:-./backups}"
KEEP="${KEEP:-14}"
mkdir -p "$DIR"
FILE="$DIR/pingloop-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --compress=9 --no-owner --no-privileges --file="$FILE" "$DATABASE_URL"
pg_restore --list "$FILE" > /dev/null   # fails loudly if the archive is unreadable
echo "Backup written: $FILE ($(du -h "$FILE" | cut -f1))"
ls -1t "$DIR"/pingloop-*.dump | tail -n +"$((KEEP + 1))" | xargs -r rm -f
