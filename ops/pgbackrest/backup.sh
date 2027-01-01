#!/usr/bin/env bash
# Scheduled backup job (H-07, DR-1, OBS-4, DEC-188, DEC-213), inside the database container:
#   backup.sh <full|diff|incr> [repo]      repo defaults to 2, the off-server repository (deploy/object-storage.md)
# Runs pgBackRest, then records a finished off-server backup with ops_record_backup as the database owner, so /api/health/backup
# reports its age. Nothing is recorded when the backup fails, so a broken job surfaces as backup_missing / backup_stale. Nor is a
# diff/incr recorded while the repository's newest full is older than 8 days: a weekly full that keeps failing must page someone,
# not hide behind daily diffs. repo1 (the local volume) is backed up only so its archived WAL expires (pgBackRest expires WAL per
# repository, behind that repository's backups); it is never recorded, so a working local backup cannot hide a failing off-server one.
# Production schedule (deploy/production/README.md): Coolify scheduled tasks on the database resource.
set -euo pipefail

# Coolify scheduled tasks exec as the image user (root); pgBackRest and the local socket run as postgres.
if [ "$(id -u)" = 0 ]; then exec gosu postgres "$0" "$@"; fi

kind="${1:-}"
repo="${2:-2}"
case "$kind" in full | diff | incr) ;; *) echo "usage: backup.sh <full|diff|incr> [repo]" >&2; exit 2 ;; esac
[[ "$repo" =~ ^[1-4]$ ]] || { echo "repo must be 1-4" >&2; exit 2; }
: "${PGBACKREST_STANZA:?PGBACKREST_STANZA is required}"

pgbr=(pgbackrest "--stanza=$PGBACKREST_STANZA")
sql=(psql -X -v ON_ERROR_STOP=1 -qAt -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}")

if [ "$repo" != 1 ]; then
  "${sql[@]}" -c 'select 1' >/dev/null # a connection or authentication failure stops here with psql's own error
  if ! "${sql[@]}" -c "select 'public.ops_record_backup(text,timestamptz)'::regprocedure" >/dev/null 2>&1; then
    echo "backup.sh: ops_record_backup is missing: deploy the application (its migrate step) before the first backup" >&2
    exit 1
  fi
fi

# stanza-create acts on every repository; run it only when this one has no stanza yet (info status 1 = missing stanza path,
# 3 = missing stanza data), so a local backup does not fail while the bucket is unreachable.
status="$("${pgbr[@]}" "--repo=$repo" --output=json info | grep -o '"status":{"code":[0-9]*' | head -1 | grep -o '[0-9]*$' || true)"
# It needs the archive lock, which PostgreSQL's own WAL push may hold at that moment: pgBackRest then exits 50 at once, so try again
# for up to a minute. Any other error stops here.
if [ "$status" = 1 ] || [ "$status" = 3 ]; then
  for try in {1..60}; do
    rc=0
    "${pgbr[@]}" stanza-create >/dev/null || rc=$?
    if [ "$rc" != 50 ] || [ "$try" = 60 ]; then break; fi
    sleep 1
  done
  if [ "$rc" != 0 ]; then echo "backup.sh: stanza-create failed (pgBackRest exit $rc)" >&2; exit "$rc"; fi
fi

# Wait up to 5 min for WAL archiving (default 60 s can time out under slow bucket uploads; stanza-create rejects this option).
"${pgbr[@]}" "--repo=$repo" "--type=$kind" --archive-timeout=300 backup
if [ "$repo" = 1 ]; then echo "repo1 (local) backup done; not recorded"; exit 0; fi

# The newest backup on this repository and its newest full. pgBackRest takes a full instead of a diff/incr when the repository has
# none, so the recorded kind comes from the repository, not the argument. No jq in the image: PostgreSQL reads the JSON.
info="$("${pgbr[@]}" "--repo=$repo" --output=json info)"
IFS='|' read -r type stop full_stop < <("${sql[@]}" -v info="$info" <<'SQL'
select b->>'type', b->'timestamp'->>'stop',
       (select max((x->'timestamp'->>'stop')::bigint) from jsonb_array_elements(i->0->'backup') x where x->>'type' = 'full')
  from (select :'info'::jsonb as i, (:'info'::jsonb)->0->'backup'->-1 as b) s;
SQL
) || { echo "backup.sh: could not read the backup list of repo$repo" >&2; exit 1; }
[[ "$type" =~ ^(full|diff|incr)$ && "$stop" =~ ^[0-9]+$ && "$full_stop" =~ ^[0-9]+$ ]] || {
  echo "backup.sh: no backup listed on repo$repo after the backup command" >&2
  exit 1
}
if (( $(date +%s) - full_stop > 8 * 86400 )); then
  echo "backup.sh: the newest full backup on repo$repo is older than 8 days; $type not recorded (run backup.sh full)" >&2
  exit 1
fi
"${sql[@]}" -v kind="$type" -v stop="$stop" <<'SQL'
select ops_record_backup(:'kind', to_timestamp(:'stop'::bigint));
select 'recorded ' || kind || ' backup finished ' || finished_at from ops_backup_runs order by id desc limit 1;
SQL
