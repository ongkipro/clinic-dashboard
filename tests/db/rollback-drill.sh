#!/usr/bin/env bash
# Rollback drill (HYG-AUDIT-113, DEL-4): what an application-only rollback does across a release that added a migration. It runs the
# production application resource (deploy/production/compose.yaml: migrate, then app and worker) on throwaway containers:
#   1. the "next release": this image plus one more migration, brought up on an empty database until app and worker are healthy;
#   2. the rollback: this image again on that migrated database. migrate must exit 0, change no migration record, and app and
#      worker must become healthy.
# Only the image names, the two external networks and the KEK file are overridden. No published port, no external call, synthetic
# values only; everything is removed at the end.
# Run: heavy-run --lock clinic-dashboard-env -- tests/db/rollback-drill.sh   (needs Docker; builds the image unless IMAGE= names one)
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
id="rollback-drill-$$"
work="$(mktemp -d)"
image="${IMAGE:-$id-app:previous}"

compose() { # release tag, then compose arguments
  RELEASE="$1" docker compose -p "$id" --env-file "$work/env" -f "$root/deploy/production/compose.yaml" -f "$work/override.yaml" "${@:2}"
}
cleanup() {
  compose previous down -v --remove-orphans >/dev/null 2>&1 || true
  docker rm -f -v "$id-db" >/dev/null 2>&1 || true
  docker network rm "$id-data" "$id-edge" >/dev/null 2>&1 || true
  docker image rm "$id-migrate:previous" "$id-migrate:next" "$id-app:previous" "$id-app:next" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

echo "== images"
[ -n "${IMAGE:-}" ] || docker build -q -t "$image" "$root" >/dev/null
docker tag "$image" "$id-app:previous" 2>/dev/null || true
printf 'FROM %s\nUSER root\nRUN %s\nUSER node\n' "$id-app:previous" "node -e '\
const fs=require(\"node:fs\"),d=\"/app/migrate/drizzle/\",f=d+\"meta/_journal.json\",j=JSON.parse(fs.readFileSync(f)),l=j.entries.at(-1);\
j.entries.push({...l,idx:l.idx+1,when:l.when+1000,tag:\"9999_rollback_drill\"});fs.writeFileSync(f,JSON.stringify(j));\
fs.writeFileSync(d+\"9999_rollback_drill.sql\",\"ALTER TABLE public.tenants ADD COLUMN rollback_drill text;\")'" |
  docker build -q -t "$id-app:next" - >/dev/null
for r in previous next; do
  printf 'FROM %s\nCOPY --chmod=0555 roles.sh roles-entrypoint.sh /app/deploy/\n' "$id-app:$r" |
    docker build -q -t "$id-migrate:$r" -f - "$root/deploy/staging" >/dev/null
done

hex() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
owner="$(hex)"
{
  echo "DB_OWNER_PASSWORD=$owner"
  for r in APP AUTH VENDOR OPERATOR EXECUTOR; do echo "${r}_DB_PASSWORD=$(hex)"; done
  for s in AUTH AFTERCARE IMPORT PIXEL BOOKING SITEPROBE; do echo "SERVICE_BASE64_64_$s=$(hex)"; done
  for k in DATABASE OBJECT_STORAGE BACKUPS LOGS ERROR_TRACKING; do
    echo "RESIDENCY_${k}_PROVIDER=drill"; echo "RESIDENCY_${k}_REGION=local"; echo "RESIDENCY_${k}_COUNTRY=ID"
  done
} >"$work/env"
printf '1:%s\ncurrent=1\n' "$(head -c 32 /dev/urandom | base64)" >"$work/kek"
# As on the host (README.md): owned by the image's uid 1000, mode 0400, whoever runs the drill.
docker run --rm --network none -u 0 -v "$work:/w" --entrypoint sh "$id-app:previous" -c 'chown 1000:1000 /w/kek && chmod 0400 /w/kek'
cat >"$work/override.yaml" <<YAML
services:
  migrate: { image: "$id-migrate:\${RELEASE}" }
  app: { image: "$id-app:\${RELEASE}", volumes: ["$work/kek:/run/secrets/kek:ro"], labels: { traefik.enable: "false" } }
  worker: { image: "$id-app:\${RELEASE}", volumes: ["$work/kek:/run/secrets/kek:ro"] }
networks:
  klinikmu-production: { name: "$id-data" }
  klinikmu-edge: { name: "$id-edge" }
YAML

echo "== database"
docker network create "$id-data" >/dev/null
docker network create "$id-edge" >/dev/null
docker run -d --init --name "$id-db" --network "$id-data" --network-alias klinikmu-db --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_USER=clinic_owner -e "POSTGRES_PASSWORD=$owner" -e POSTGRES_DB=clinic_dashboard postgres:16.15-bookworm >/dev/null
sql() { docker exec "$id-db" psql -h 127.0.0.1 -X -qAt -v ON_ERROR_STOP=1 -U clinic_owner -d clinic_dashboard -c "$1"; }
for _ in $(seq 1 120); do sql 'select 1' >/dev/null 2>&1 && break; sleep 0.5; done
sql 'select 1' >/dev/null

release() { # tag: deploy it as Coolify does (migrate completes, then app and worker) and wait until both are healthy
  local s c status=""
  if ! compose "$1" up -d --no-build --force-recreate >"$work/up.log" 2>&1; then
    tail -5 "$work/up.log" >&2
    compose "$1" logs --no-log-prefix migrate 2>&1 | tail -15 >&2
    echo "ROLLBACK DRILL FAILED: release '$1' did not start" >&2
    exit 1
  fi
  for s in app worker; do
    c="$(compose "$1" ps -q "$s")"
    for _ in $(seq 1 90); do
      status="$(docker inspect -f '{{.State.Health.Status}}' "$c")"
      [ "$status" = healthy ] && break
      sleep 2
    done
    [ "$status" = healthy ] || { compose "$1" logs --tail 30 "$s" >&2; echo "ROLLBACK DRILL FAILED: $s of '$1' is $status" >&2; exit 1; }
    [ "$(docker inspect -f '{{.Config.Image}}' "$c")" = "$id-app:$1" ] || { echo "ROLLBACK DRILL FAILED: $s does not run '$1'" >&2; exit 1; }
  done
  echo "   $1: migrate exited 0, app and worker healthy"
}
record() { sql "select count(*), md5(string_agg(hash || created_at, ',' order by created_at)) from drizzle.__drizzle_migrations"; }

echo "== the next release (one more migration)"
release next
before="$(record)"
echo "== rollback to the previous release"
release previous
compose previous logs --no-log-prefix migrate | grep 'rollback: the database is 1 migration(s) ahead' ||
  { echo "ROLLBACK DRILL FAILED: migrate did not report the rollback" >&2; exit 1; }
[ "$(record)" = "$before" ] || { echo "ROLLBACK DRILL FAILED: the migration record changed" >&2; exit 1; }
sql "select rollback_drill from tenants limit 1" >/dev/null # the newer migration is still in place
echo "ROLLBACK DRILL PASSED (${before%%|*} migrations applied, one of them newer than the image)"
