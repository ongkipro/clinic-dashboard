#!/usr/bin/env bash
# Restore drill (DR-1, DR-2, T-005): seed a source database with synthetic rows, take a
# full encrypted pgBackRest backup with the production backup job (backup.sh) into repo2,
# configured the production way (a conf.d file, deploy/production/README.md), write more
# rows, take a diff backup, write more, then restore into a scratch PostgreSQL instance
# (archiving off) and compare row counts and content checksums per table, which proves
# base backup plus WAL replay; the job must have recorded both backups (ops_record_backup). Then the two last-resort commands of
# RELEASE.md (to a backup, and to a time with a UTC offset, both promoting) run against rows written after the target. Uses throwaway containers, a throwaway volume and a
# random cipher passphrase; nothing is kept. Local use and CI only: never point it at
# a real repository.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
id="drill-$(date +%s)-$$"
image="clinic-pgbackrest:drill"
net="$id-net"
repo="$id-repo"
repo2="$id-repo2"
conf="$(mktemp -d)"
dst_data="$id-dst-data"
src="$id-src"
dst="$id-dst"
pass="$(head -c 32 /dev/urandom | base64 | tr -d '/+=' | head -c 40)"
# A named owner role as in production (no "postgres" role): pgBackRest must connect as it (pg1-user).
env=(-e POSTGRES_USER=clinic_owner -e POSTGRES_PASSWORD=drill -e PGBACKREST_STANZA=clinic -e "PGBACKREST_REPO1_CIPHER_PASS=$pass")
# repo2 stands in for the off-server bucket: a second encrypted repository from a conf.d file, as in production.
printf '[global]\nrepo2-path=/var/lib/pgbackrest2\nrepo2-cipher-type=aes-256-cbc\nrepo2-cipher-pass=%s\nrepo2-retention-full=2\narchive-push-queue-max=1GiB\n' \
  "$(head -c 32 /dev/urandom | base64 | tr -d '/+=' | head -c 40)" >"$conf/repo2.conf"
chmod 0755 "$conf" && chmod 0444 "$conf/repo2.conf"
mounts=(-v "$repo:/var/lib/pgbackrest" -v "$repo2:/var/lib/pgbackrest2" -v "$conf:/etc/pgbackrest/conf.d:ro")
# The restore sees repo2 only (repo1 lives on the lost host): base backup and WAL replay must both come from the off-server copy.
restore_mounts=(-v "$repo2:/var/lib/pgbackrest2" -v "$conf:/etc/pgbackrest/conf.d:ro")

cleanup() {
  docker rm -f -v "$src" "$src-drop" "$dst" "$dst-immediate" "$dst-time" >/dev/null 2>&1 || true # -v: their anonymous data volumes
  docker volume rm "$repo" "$repo2" "$dst_data" "$dst_data-immediate" "$dst_data-time" >/dev/null 2>&1 || true
  rm -rf "$conf"
  docker image rm "$image" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
}
trap cleanup EXIT

psql_in() { docker exec -i -u postgres "$1" psql -v ON_ERROR_STOP=1 -qAt -U clinic_owner -d clinic_dashboard "${@:2}"; }
wait_ready() {
  for _ in $(seq 1 120); do
    if docker exec -u postgres "$1" pg_isready -q -U clinic_owner -d clinic_dashboard 2>/dev/null &&
       docker exec -u postgres "$1" psql -qAt -U clinic_owner -d clinic_dashboard -c 'select 1' >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  docker logs "$1" | tail -20 >&2
  return 1
}
# A restored instance accepts connections (hot standby) while it is still replaying WAL;
# compare only after recovery has ended and the server was promoted.
wait_recovered() {
  for _ in $(seq 1 240); do
    if [ "$(psql_in "$1" -c 'select pg_is_in_recovery()' 2>/dev/null)" = "f" ]; then
      return 0
    fi
    sleep 0.5
  done
  echo "restored instance is still in recovery" >&2
  docker logs "$1" | tail -20 >&2
  return 1
}
# pgBackRest check/backup wait 60 s for WAL by default; a busy CI runner can exceed that
# (stanza-create does not take this option).
pgbr=(pgbackrest --stanza=clinic --archive-timeout=300)

docker build -q -t "$image" "$here" >/dev/null
docker network create "$net" >/dev/null
docker volume create "$repo" >/dev/null
docker volume create "$repo2" >/dev/null
docker run --rm -v "$repo2:/r" --entrypoint chown "$image" postgres:postgres /r # a fresh volume is root-owned

echo "== source: start, migrate, seed"
docker run -d --name "$src" --network "$net" "${env[@]}" -e POSTGRES_DB=clinic_dashboard \
  "${mounts[@]}" "$image" >/dev/null
wait_ready "$src"
src_ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$src")"
port_url="postgres://clinic_owner:drill@${src_ip}:5432/clinic_dashboard"
docker run --rm --network "$net" -v "$root:/app:ro" -w /app -e "DATABASE_URL=$port_url" \
  node:26.13.0-bookworm-slim node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON src/db/migrate.ts >/dev/null

seed() { # $1 = number of synthetic tenants, each with 3 branches
  psql_in "$src" <<SQL
insert into tenants_registry (lifecycle_state) select 'provisioning' from generate_series(1, $1);
insert into tenants (id, legal_name, sak_framework)
  select r.id, 'PT Sintetis ' || r.id, 'emkm' from tenants_registry r
  where not exists (select 1 from tenants t where t.id = r.id);
insert into branches (tenant_id, code, name, timezone)
  select t.id, 'CAB' || g, 'Cabang ' || g, 'Asia/Jakarta' from tenants t, generate_series(1, 3) g
  where not exists (select 1 from branches b where b.tenant_id = t.id);
SQL
}
seed 25

echo "== backup job: full backup to repo2 (backup.sh, as Coolify's scheduled task runs it: root, then gosu postgres)"
docker exec "$src" backup.sh full >/dev/null
docker exec -u postgres "$src" "${pgbr[@]}" check >/dev/null

echo "== more rows, then a diff backup, then more rows archived through WAL only"
seed 5
docker exec "$src" backup.sh diff >/dev/null
docker exec "$src" backup.sh full 1 >/dev/null # local repository: backed up, never recorded
if docker exec "$src" backup.sh weekly >/dev/null 2>&1; then echo "RESTORE DRILL FAILED: backup.sh accepted a bad kind" >&2; exit 1; fi
# A failing pgBackRest run (repo3 is not configured) exits non-zero and records nothing.
if docker exec "$src" backup.sh full 3 >/dev/null 2>&1; then echo "RESTORE DRILL FAILED: a failed backup exited 0" >&2; exit 1; fi
# A diff taken while the newest full is older than 8 days is not recorded (clock moved 9 days ahead for backup.sh only).
docker exec "$src" sh -c 'mkdir -p /tmp/fakebin && printf "#!/bin/sh\nexec /bin/date -d @\$((\$(/bin/date +%%s) + 9 * 86400)) \"\$@\"\n" > /tmp/fakebin/date && chmod 0755 /tmp/fakebin/date'
stale="$(docker exec -e PATH=/tmp/fakebin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin "$src" backup.sh diff 2>&1 >/dev/null || true)"
if ! grep -q "older than 8 days; diff not recorded" <<<"$stale"; then
  echo "RESTORE DRILL FAILED: a diff behind a full older than 8 days was not refused: $stale" >&2
  exit 1
fi
recorded="$(psql_in "$src" -c "select string_agg(kind, ',' order by id) from ops_backup_runs")"
if [ "$recorded" != "full,diff" ]; then
  echo "RESTORE DRILL FAILED: the backup job recorded '$recorded', expected 'full,diff'" >&2
  exit 1
fi
repo1_backups="$(docker exec -u postgres "$src" pgbackrest --stanza=clinic --repo=1 --output=json info | grep -o '"label"' | wc -l)"
if [ "$repo1_backups" != 1 ]; then
  echo "RESTORE DRILL FAILED: repo1 holds $repo1_backups backups, expected the one local full" >&2
  exit 1
fi
seed 5
# The last-resort targets: the newest repo2 backup (30 tenants), and this moment (35) in WIB with its offset, as RELEASE.md writes it.
label="$(docker exec -u postgres "$src" pgbackrest --stanza=clinic --repo=2 --output=json info | grep -o '"label":"[^"]*"' | tail -1 | cut -d'"' -f4)"
sleep 2
target="$(TZ=Asia/Jakarta date '+%Y-%m-%d %H:%M:%S')+07"
sleep 2
seed 5 # "after the release"
psql_in "$src" -c "select pg_switch_wal()" >/dev/null
docker exec -u postgres "$src" "${pgbr[@]}" check >/dev/null # waits for the WAL push

# Row count plus an order-independent content checksum per table.
counts_sql="select t, n, md5(h) from (
    select 'tenants_registry' t, count(*) n, string_agg(md5(r::text), '' order by md5(r::text)) h from tenants_registry r
    union all select 'tenants', count(*), string_agg(md5(r::text), '' order by md5(r::text)) from tenants r
    union all select 'branches', count(*), string_agg(md5(r::text), '' order by md5(r::text)) from branches r
    union all select 'scope_map', count(*), string_agg(md5(r::text), '' order by md5(r::text)) from scope_map r
    union all select 'migrations', count(*), string_agg(md5(r::text), '' order by md5(r::text)) from drizzle.__drizzle_migrations r
  ) x order by 1"
expected="$(psql_in "$src" -c "$counts_sql")"
docker stop "$src" >/dev/null

echo "== restore into a scratch instance"
rto_start="$(date +%s)"
restore_into() { # container volume pgbackrest-restore-options... (from repo2, the off-server copy)
  local name="$1" vol="$2"
  shift 2
  docker volume create "$vol" >/dev/null
  docker run --rm --init --network "$net" "${env[@]}" \
    "${restore_mounts[@]}" -v "$vol:/var/lib/postgresql/data" \
    --entrypoint bash "$image" -c '
      set -e
      /usr/local/bin/entrypoint-pgbackrest.sh true
      install -d -o postgres -g postgres -m 0700 "$PGDATA"
      exec gosu postgres pgbackrest --stanza=clinic --repo=2 "$@" restore
    ' restore "$@" >/dev/null
  docker run -d --init --name "$name" --network "$net" "${env[@]}" -e PGBACKREST_ARCHIVE=off \
    "${restore_mounts[@]}" -v "$vol:/var/lib/postgresql/data" \
    "$image" >/dev/null
  wait_ready "$name"
  wait_recovered "$name"
}
restore_into "$dst" "$dst_data" --type=default
rto_elapsed="$(( $(date +%s) - rto_start ))"
actual="$(psql_in "$dst" -c "$counts_sql")"

echo "expected:"; echo "$expected"
echo "restored:"; echo "$actual"
echo "restore_rto_seconds=${rto_elapsed} (NFR-3 target <= 7200s)"
if [ "$expected" != "$actual" ]; then
  echo "RESTORE DRILL FAILED: row counts or contents differ" >&2
  exit 1
fi
if ! grep -q '^tenants|40|' <<<"$actual"; then
  echo "RESTORE DRILL FAILED: rows written after the backup were not replayed" >&2
  exit 1
fi
if [ "$rto_elapsed" -gt 7200 ]; then
  echo "RESTORE DRILL FAILED: RTO ${rto_elapsed}s exceeded the 2 h of NFR-3" >&2
  exit 1
fi
docker rm -f -v "$dst" >/dev/null

# RELEASE.md, last resort: each stops at its target (none of the later rows), leaves recovery by itself and accepts writes.
last_resort() { # name expected-tenants pgbackrest-restore-options...
  local name="$1" want="$2" got
  shift 2
  echo "== last resort ($name): pgbackrest $* restore"
  restore_into "$dst-$name" "$dst_data-$name" "$@"
  got="$(psql_in "$dst-$name" -c "select count(*) from tenants")"
  if [ "$got" != "$want" ]; then echo "RESTORE DRILL FAILED: $name restored $got tenants, expected $want" >&2; exit 1; fi
  psql_in "$dst-$name" -c "insert into tenants_registry (lifecycle_state) values ('provisioning')"
  docker rm -f -v "$dst-$name" >/dev/null
}
last_resort immediate 30 "--set=$label" --type=immediate --target-action=promote
last_resort time 35 --type=time --target-action=promote "--target=$target"

# WAL written faster than archive-push-queue-max allows is dropped: the archive command fails once per dropped file, so pg_stat_archiver, and with it the
# backup probe, sees the gap; then PostgreSQL goes on and pg_wal does not grow. Also with a quiet log level. The repository gets its stanza only after the
# first drop: until then no file can leave the queue, so the second one always passes the limit, on a slow runner too; from then on a file that is alone
# in the queue (below the limit, never dropped) is archived.
echo "== a write burst past archive-push-queue-max"
docker run -d --name "$src-drop" --network "$net" "${env[@]}" -e POSTGRES_DB=clinic_dashboard -e PGBACKREST_ARCHIVE_PUSH_QUEUE_MAX=16MiB -e PGBACKREST_LOG_LEVEL_CONSOLE=error "$image" >/dev/null
wait_ready "$src-drop"
for i in 1 2 3; do psql_in "$src-drop" -c "create table burst$i as select generate_series(1, 200000) x" -c "select pg_switch_wal()" >/dev/null; done
for _ in $(seq 1 120); do
  if docker logs "$src-drop" 2>&1 | grep "was dropped, not archived: failing once" >/dev/null; then break; fi
  sleep 0.5
done
for try in {1..60}; do # exit 50: the WAL push holds the lock at this moment (backup.sh does the same)
  rc=0
  docker exec -u postgres "$src-drop" pgbackrest --stanza=clinic stanza-create || rc=$?
  if [ "$rc" != 50 ] || [ "$try" = 60 ]; then break; fi
  sleep 1
done
[ "$rc" = 0 ] || exit "$rc"
seen=""
for _ in $(seq 1 120); do
  seen="$(psql_in "$src-drop" -c "select last_failed_time is not null and last_archived_time > last_failed_time from pg_stat_archiver")"
  if [ "$seen" = t ] && docker logs "$src-drop" 2>&1 | grep "was dropped, not archived: failing once" >/dev/null &&
     [ -z "$(docker exec "$src-drop" find /var/lib/postgresql/data/pg_wal/archive_status -name '*.ready')" ]; then break; fi
  seen=""
  sleep 0.5
done
if [ -z "$seen" ]; then echo "RESTORE DRILL FAILED: dropped WAL left no failure in pg_stat_archiver, or WAL is held back" >&2; docker logs "$src-drop" 2>&1 | tail -20 >&2; exit 1; fi
echo "RESTORE DRILL PASSED (RTO ${rto_elapsed}s)"
