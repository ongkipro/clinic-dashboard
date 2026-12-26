#!/usr/bin/env bash
# archive_command (entrypoint-pgbackrest.sh): pgbackrest-archive-push.sh <stanza> <path of the WAL file>
# Runs pgBackRest's archive-push. When pgBackRest drops the file because the queue passed archive-push-queue-max, it logs "dropped WAL
# file" and reports success, so PostgreSQL counts nothing and the off-server copy has a gap nobody sees (a write burst while the bucket is
# healthy). This wrapper then fails once for that file: PostgreSQL records the failure in pg_stat_archiver (last_failed_time) and tries again
# a second later, which succeeds. /api/health/backup is then `wal_gap_possible`, and alerts, until a backup finished after it
# (src/lib/observability/ops.ts, evaluateBackup). Once per file, never twice in a row: WAL is never held back, which is what the limit is for.
# The name contains "pgbackrest" because `pgbackrest check` and `backup` refuse an archive_command without it.
# lazy: the second per dropped file limits the draining of a burst to about 16 MB/s (one 16 MB file a second); pass the drop through a
# database function instead if bursts ever outrun that.
set -uo pipefail

stanza="${1:?stanza is required}"
file="${2:?WAL path is required}"
rc=0
# The level is given here because the drop is a WARN line: a quieter PGBACKREST_LOG_LEVEL_CONSOLE or conf.d file would hide it from this script.
out="$(pgbackrest "--stanza=$stanza" --log-level-console=info archive-push "$file" 2>&1)" || rc=$?
[ -z "$out" ] || printf '%s\n' "$out" >&2
if [ "$rc" != 0 ] || [[ "$out" != *"dropped WAL file"* ]]; then exit "$rc"; fi

name="${file##*/}"
seen="${PGBACKREST_SPOOL_PATH:-/var/spool/pgbackrest}/dropped-wal-reported"
if [ "$(cat "$seen" 2>/dev/null)" = "$name" ]; then exit 0; fi # reported a moment ago: let PostgreSQL go on
if printf '%s' "$name" 2>/dev/null >"$seen"; then
  echo "WAL file $name was dropped, not archived: failing once so that the backup probe reports a gap; run backup.sh diff" >&2
  exit 1
fi
echo "WAL file $name was dropped, not archived, and $seen cannot be written: the backup probe does not see this gap; run backup.sh diff" >&2
exit 0
