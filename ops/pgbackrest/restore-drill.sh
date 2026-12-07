#!/usr/bin/env bash
# Restore drill (DR-1, DR-2, T-005): seed a source database with synthetic rows, take a
# full encrypted pgBackRest backup with the production backup job (backup.sh) into repo2,
# configured the production way (a conf.d file, deploy/production/README.md), write more
# rows, take a diff backup, write more, then restore into a scratch PostgreSQL instance
# (archiving off) and compare row counts and content checksums per table, which proves
# base backup plus WAL replay; the job must have recorded both backups (ops_record_backup). Uses throwaway containers, a throwaway volume and a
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
  docker rm -f -v "$src" "$dst" >/dev/null 2>&1 || true # -v: their anonymous data volumes
  docker volume rm "$repo" "$repo2" "$dst_data" >/dev/null 2>&1 || true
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
docker volume create "$dst_data" >/dev/null
docker run --rm --init --network "$net" "${env[@]}" \
  "${restore_mounts[@]}" -v "$dst_data:/var/lib/postgresql/data" \
  --entrypoint bash "$image" -c '
    set -e
    /usr/local/bin/entrypoint-pgbackrest.sh true
    install -d -o postgres -g postgres -m 0700 "$PGDATA"
    su postgres -c "pgbackrest --stanza=clinic --repo=2 --type=default restore" # the off-server copy
  ' >/dev/null
docker run -d --init --name "$dst" --network "$net" "${env[@]}" -e PGBACKREST_ARCHIVE=off \
  "${restore_mounts[@]}" -v "$dst_data:/var/lib/postgresql/data" \
  "$image" >/dev/null
wait_ready "$dst"
wait_recovered "$dst"
rto_elapsed="$(( $(date +%s) - rto_start ))"
actual="$(psql_in "$dst" -c "$counts_sql")"

echo "expected:"; echo "$expected"
echo "restored:"; echo "$actual"
echo "restore_rto_seconds=${rto_elapsed} (NFR-3 target <= 14400s)"
if [ "$expected" != "$actual" ]; then
  echo "RESTORE DRILL FAILED: row counts or contents differ" >&2
  exit 1
fi
if ! grep -q '^tenants|35|' <<<"$actual"; then
  echo "RESTORE DRILL FAILED: rows written after the backup were not replayed" >&2
  exit 1
fi
if [ "$rto_elapsed" -gt 14400 ]; then
  echo "RESTORE DRILL FAILED: RTO ${rto_elapsed}s exceeded NFR-3 4h target" >&2
  exit 1
fi
echo "RESTORE DRILL PASSED (RTO ${rto_elapsed}s)"
