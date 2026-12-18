#!/bin/sh
# backup.sh schedule   run once a day at CCA_BACKUP_AT (HH:MM, in TZ), forever
# backup.sh once       run one backup now and exit
#
# Each run writes /backups/cortex-coverage-<UTC timestamp>.tar.gz holding:
#   data/           the files in /data, with every SQLite database copied through its backup API
#   postgres.dump   pg_dump -Fc of the database, when the postgres service answers
# Archives older than CCA_BACKUP_KEEP_DAYS days are deleted.
set -eu

AT="${CCA_BACKUP_AT:-02:00}"
KEEP="${CCA_BACKUP_KEEP_DAYS:-14}"
OUT=/backups

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) backup: $*"; }

run_once() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  work=$(mktemp -d /tmp/cca-backup.XXXXXX)
  mkdir -p "$work/data"

  if [ -d /data ]; then
    # Plain files, leaving out SQLite databases and their journals.
    (cd /data && find . -type f \
      ! -name '*.db' ! -name '*.sqlite' ! -name '*.sqlite3' \
      ! -name '*-wal' ! -name '*-shm' ! -name '*-journal') |
      while read -r f; do
        mkdir -p "$work/data/$(dirname "$f")"
        cp -p "/data/$f" "$work/data/$f"
      done
    # SQLite databases through the online backup API: consistent while the app writes.
    (cd /data && find . -type f \( -name '*.db' -o -name '*.sqlite' -o -name '*.sqlite3' \)) |
      while read -r db; do
        mkdir -p "$work/data/$(dirname "$db")"
        sqlite3 "/data/$db" ".backup '$work/data/$db'"
        log "sqlite $db"
      done
  fi

  if [ -n "${PGPASSWORD:-}" ] && pg_isready -q -t 3; then
    pg_dump -Fc -f "$work/postgres.dump"
    log "postgres $PGDATABASE"
  fi

  name="cortex-coverage-$stamp.tar.gz"
  tar -czf "$OUT/.$name.part" -C "$work" .
  mv "$OUT/.$name.part" "$OUT/$name"
  log "wrote $name ($(du -h "$OUT/$name" | cut -f1))"
  rm -r -- "$work"

  find "$OUT" -maxdepth 1 -name 'cortex-coverage-*.tar.gz' -mtime +"$KEEP" | while read -r old; do
    rm -- "$old"
    log "pruned $(basename "$old")"
  done
}

seconds_until() {
  now=$(date +%s)
  next=$(date -d "$(date +%Y-%m-%d) $1" +%s)
  [ "$next" -gt "$now" ] || next=$((next + 86400))
  echo $((next - now))
}

case "${1:-schedule}" in
  once) run_once ;;
  schedule)
    if ! echo "$AT" | grep -Eq '^([01][0-9]|2[0-3]):[0-5][0-9]$'; then
      log "CCA_BACKUP_AT must be HH:MM, got $AT"
      exit 64
    fi
    log "nightly at $AT ${TZ:-UTC}, keeping $KEEP days"
    while :; do
      sleep "$(seconds_until "$AT")"
      run_once || log "failed, trying again tomorrow"
    done
    ;;
  *)
    echo "usage: backup.sh [schedule|once]" >&2
    exit 64
    ;;
esac
