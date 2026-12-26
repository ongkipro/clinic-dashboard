#!/usr/bin/env bash
# shellcheck disable=SC2016  # JavaScript template literals inside single-quoted node -e programs
# HYG-AUDIT-61: run one browser spec (tests/ui/*.spec.ts) against a throwaway database and the standalone build.
# Synthetic data only; every secret is generated per run into a private temp dir and removed afterwards.
#
#   scripts/ui-run.sh tests/ui/<name>.spec.ts [--seed tests/ui/seeds/<x>.seed.ts] [--build] [VAR=value ...]
#   (pnpm ui:run tests/ui/kasir.spec.ts)
#
# 1. the seed (named by the spec's `// Seed:` header line unless --seed) runs through Vitest with
#    tests/ui/seeds/vitest.config.ts: tests/rls/harness creates rls_<hex> on TEST_DATABASE_URL, migrates it and writes
#    $OUT/seed.json (db, authUrl, appUrl, [vendorUrl, executorUrl], specEnv, spec data);
# 2. the runner holds that database's harness lifetime lock (pg_advisory_lock(hashtext(db)) on the admin database, the
#    one sweepStaleDatabases checks) so a parallel harness run never sweeps it;
# 3. .next/standalone (built by --build or an earlier `pnpm run build`) serves on a free port with app, booking and
#    vendor hosts, and clinics on <slug>.klinik.localhost (CLINIC_BASE); 4. the spec runs as `node <spec> $OUT` with RUN_UI=1, the URLs, SEED and the seed's specEnv;
# 5. the server stops, the database and its harness roles are dropped. Extra VAR=value args go to the seed, server and spec.
# Outside services (HYG-AUDIT-99): the caller's OBJECT_STORE_*, AUDIT_COPY_BUCKET, WHATSAPP_*, ALERT_WEBHOOK_*, TURNSTILE_* and CF_SAAS_* variables are dropped
# before anything starts, so the seed, the server and the spec reach only the mock adapters, and so are its database URLs (the run
# brings its own); the server starts from an allow-list (env -i). An explicit VAR=value argument still passes (a deliberate run,
# e.g. the booking spec's G-07 test site key).
# A spec whose header says `// Seed: none: ... ui:run ...` shows the galleries under /dev: `next dev` on a free port, no database, no build.
# A header `// Breaks: table|function <name>` gives the spec an ERROR_HOOK for its error state (scripts/ui-break.mjs).
# A header `// Server: tests/ui/support/<x>.mjs` loads that file into the app server before it starts (whatsapp-on.mjs: sending on, Meta played there).
# Needs: TEST_DATABASE_URL (a loopback superuser URL, as for `pnpm test`), PLAYWRIGHT_CORE (a playwright-core
# package directory with a Chromium for it). Evidence: $UI_RUN_OUT (default coverage/ui-runs)/<name>-<epoch>-<random>/.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
[ $# -ge 1 ] || { sed -n '2,7p' "$0"; exit 2; }
SPEC=$1; shift
SEED=""; BUILD=""; EXTRA=()
while [ $# -gt 0 ]; do
  case $1 in
    --seed) SEED=$2; shift 2 ;;
    --build) BUILD=1; shift ;;
    *=*) EXTRA+=("$1"); shift ;;
    *) echo "unknown argument: $1"; exit 2 ;;
  esac
done
[ -f "$SPEC" ] || { echo "no spec: $SPEC"; exit 2; }
# Every variable that points the app at an outside service (tests/platform/ui-run-env.test.ts lists those src reads).
OUTSIDE_ENV='^(OBJECT_STORE_|AUDIT_COPY_BUCKET|WHATSAPP_|ALERT_WEBHOOK_|TURNSTILE_|CF_SAAS_)'
for v in $(compgen -e); do if [[ $v =~ $OUTSIDE_ENV ]]; then unset "$v"; fi; done
# The run brings its own databases (seed.json): a caller's database URL could name a shared database for a seed's app code.
unset DATABASE_URL APP_DATABASE_URL AUTH_DATABASE_URL VENDOR_DATABASE_URL OPERATOR_DATABASE_URL EXECUTOR_DATABASE_URL
[ -n "$SEED" ] || SEED=$(sed -n 's#^// Seed: \(tests/ui/seeds/[a-z0-9-]*\.seed\.ts\).*#\1#p' "$SPEC" | head -1)
# "// Seed: none": the spec shows the component galleries under /dev, which a production build refuses: `next dev`, no database.
GALLERY=""; [ -n "$SEED" ] || ! grep -q '^// Seed: none: .*ui:run ' "$SPEC" || GALLERY=1
[ -n "$GALLERY" ] || { [ -n "$SEED" ] && [ -f "$SEED" ]; } || { echo "no seed for $SPEC (add a '// Seed: tests/ui/seeds/<x>.seed.ts' header line or pass --seed)"; exit 2; }
: "${PLAYWRIGHT_CORE:?set PLAYWRIGHT_CORE to a playwright-core package directory}"
[ -n "$GALLERY" ] || : "${TEST_DATABASE_URL:?set TEST_DATABASE_URL to the loopback test PostgreSQL admin URL (as for pnpm test)}"
ADMIN_URL=${TEST_DATABASE_URL:-}
NAME=$(basename "$SPEC"); NAME=${NAME%%.*}
RUNS=${UI_RUN_OUT:-$ROOT/coverage/ui-runs}; mkdir -p "$RUNS"
OUT=$(mktemp -d "$RUNS/$NAME-$(date +%s)-XXXXXX") # its own folder: two runs of one spec can start in the same second

if [ -n "$GALLERY" ]; then
  PORT=$(node -e 'const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
  # `next dev` writes to .next/dev, beside a build in .next. One runs per tree: a developer's own `next dev` there makes this one refuse to start.
  env -i PATH="$PATH" HOME="$HOME" NEXT_TELEMETRY_DISABLED=1 node node_modules/next/dist/bin/next dev -p "$PORT" > "$OUT/server.log" 2>&1 &
  SRV=$!
  trap 'for c in $(pgrep -P "$SRV"); do kill "$c" 2>/dev/null; done; kill "$SRV" 2>/dev/null; wait "$SRV" 2>/dev/null || true' EXIT
  BASE="http://localhost:$PORT"
  # The first request builds a page: both are asked here, so that no spec waits for a compiler.
  for u in galeri templat; do for _ in $(seq 1 90); do curl -sf -o /dev/null "$BASE/dev/$u" && break; sleep 1; done; curl -sf -o /dev/null "$BASE/dev/$u" || { echo "/dev/$u did not come up ($OUT/server.log)"; tail -30 "$OUT/server.log"; exit 1; }; done
  RC=0
  env RUN_UI=1 BASE_URL="$BASE" "${EXTRA[@]}" node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/ui/support/ts-ext-hook.mjs --experimental-strip-types "$SPEC" "$OUT" > "$OUT/spec.log" 2>&1 || RC=$?
  node scripts/ui-judge.mjs "$OUT" "$RC" || { [ "$RC" != 0 ] || RC=1; }
  echo "evidence: $OUT"
  exit "$RC"
fi

if [ -n "$BUILD" ] || [ ! -f .next/standalone/server.js ]; then
  pnpm run build > "$OUT/build.log" 2>&1 || { echo "BUILD FAILED ($OUT/build.log)"; tail -20 "$OUT/build.log"; exit 1; }
fi
# The standalone output has no static assets or public/; refresh them so a rebuild never serves stale chunks.
rm -rf .next/standalone/.next/static .next/standalone/public
cp -a .next/static .next/standalone/.next/static
[ -d public ] && cp -a public .next/standalone/public

# Cleanup is armed before anything it removes exists (the KEK dir, the seed, the database, the server).
PRIV=""; SRV=""; DB=""; HOLD=""; SEEDPID=""; SWEEP=""
# Stop a background child and everything under it (pnpm → vitest workers; the server). The children stay in this job's
# process group (no setsid), so heavy-run still reaps them if this script itself is killed.
stop_tree() { local c; for c in $(pgrep -P "$1"); do stop_tree "$c"; done; kill -TERM "$1" 2>/dev/null || true; }
kill_tree() { local c; for c in $(pgrep -P "$1"); do kill_tree "$c"; done; kill -KILL "$1" 2>/dev/null || true; }
# TERM, then KILL after 5 s for a tree that ignores it (a bare run has no heavy-run reaper behind it).
stop() {
  [ -n "$1" ] || return 0
  stop_tree "$1"
  for _ in $(seq 1 50); do kill -0 "$1" 2>/dev/null || break; sleep 0.1; done
  kill -0 "$1" 2>/dev/null && kill_tree "$1"
  wait "$1" 2>/dev/null || true
}
cleanup() {
  set +e # every step runs: a child already gone, or its non-zero status, must not end the cleanup (set -e)
  stop "$SEEDPID"; stop "$SRV"; stop "$HOLD"
  # Drop the run's database and its harness roles under its lifetime lock and the shared DDL lock (tests/rls/harness.ts
  # DDL_LOCK_KEY, HYG-006: a drop never overlaps a CREATE DATABASE). A run interrupted before the seed named its database
  # (SWEEP=1) drops, like sweepStaleDatabases, only rls_<hex> databases whose lifetime lock no session of the server has
  # (pg_locks: a run with another admin URL takes its lock in another database): never one in use.
  if [ -n "$DB" ] || [ -n "$SWEEP" ]; then
    ADMIN_URL=$ADMIN_URL node --input-type=module -e 'import pg from "pg"; const only = process.argv[1] ?? "";
      const c = new pg.Client({ connectionString: process.env.ADMIN_URL }); await c.connect();
      const drop = async (db) => {
        await c.query("select pg_advisory_lock_shared(7202611030)");
        try { await c.query(`drop database if exists ${db} with (force)`); } finally { await c.query("select pg_advisory_unlock_shared(7202611030)"); }
        for (const { r } of (await c.query("select rolname as r from pg_roles where rolname ~ $1", [`^${db}_[0-9]+$`])).rows) await c.query(`drop role if exists ${r}`);
      };
      if (only) {
        if (!/^rls_[0-9a-f]{12}$/.test(only)) process.exit(1);
        await c.query("select pg_advisory_lock(hashtext($1))", [only]); await drop(only);
      } else {
        for (let i = 0; i < 10; i++) { // a killed seed backend may finish its statement before it releases the lock
          let busy = 0;
          for (const { d } of (await c.query("select datname d from pg_database where datname ~ $1", ["^rls_[0-9a-f]{12}$"])).rows) {
            if (!(await c.query("select pg_try_advisory_lock(hashtext($1)) ok", [d])).rows[0].ok) { busy++; continue; }
            try {
              if ((await c.query("select 1 from pg_locks where locktype = $2 and objsubid = 1 and pid <> pg_backend_pid() and ((classid::bigint << 32) | objid::bigint) = hashtext($1)::bigint", [d, "advisory"])).rowCount) { busy++; continue; }
              await drop(d);
            } finally { await c.query("select pg_advisory_unlock(hashtext($1))", [d]); }
          }
          if (busy === 0) break; // the rest belong to live runs (or to this seed, still stopping): retry a few times, never force
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
      await c.end();' "$DB" > "$OUT/drop.log" 2>&1 || echo "WARN: could not drop ${DB:-the interrupted seed database} ($OUT/drop.log)"
  fi
  [ -n "$PRIV" ] && rm -rf "$PRIV"
  rm -rf "$OUT/states" # nav-sweep's per-role session cookies (dead with the database and the secret; not kept as evidence)
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Per-run secrets (never printed, never in the repository).
PRIV=$(mktemp -d); chmod 700 "$PRIV"
r() { openssl rand -base64 48 | tr -d '\n'; }
( umask 077; printf '1:%s\ncurrent=1\n' "$(openssl rand -base64 32)" > "$PRIV/kek" )
# HOSTNAME=localhost (loopback), not 127.0.0.1: Next turns a loopback IP into "localhost" in the URL the proxy sees but not in
# its router, so a proxy rewrite (the clinics and the SITE_HOST pages) would leave as an external request to the app host (the
# startup check refuses a loopback IP: every request answers 500). The server runs with --dns-result-order=ipv4first so "localhost" binds 127.0.0.1,
# the address the free-port check probed, on a dual-stack runner too.
export HOSTNAME=localhost NEXT_TELEMETRY_DISABLED=1 ALLOW_INSECURE_APP_URL=1 TRUSTED_IP_HEADER=x-real-ip KEK_FILE=$PRIV/kek
AFTERCARE_OTP_SECRET=$(r); IMPORT_HMAC_SECRET=$(r); PIXEL_CONSENT_SECRET=$(r); PUBLIC_BOOKING_HMAC_SECRET=$(r); SECRET=$(r)
export AFTERCARE_OTP_SECRET IMPORT_HMAC_SECRET PIXEL_CONSENT_SECRET PUBLIC_BOOKING_HMAC_SECRET

PORT=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
BASE="http://localhost:$PORT"; BOOK="http://booking.localhost:$PORT"; VBASE="http://vendor.localhost:$PORT"; SBASE="http://site.localhost:$PORT"; CLINICS="klinik.localhost:$PORT"


SWEEP=1 # until the seed names its database
# The run's VAR=value arguments reach the seed too (a phase the seed prepares, e.g. tagihan-server PHASE=B; HYG-AUDIT-70).
TEST_DATABASE_URL=$ADMIN_URL UI_OUT=$OUT UI_BASE=$BASE UI_SECRET=$SECRET UI_HOLD_FLAG=$OUT/hold.queued env -u NODE_ENV "${EXTRA[@]}" \
  pnpm exec vitest run --config tests/ui/seeds/vitest.config.ts "$SEED" > "$OUT/seed.log" 2>&1 &
SEEDPID=$!
j() { node -e 'try { const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]; console.log(v ?? "") } catch { console.log("") }' "$OUT/seed.json" "$1"; }
# The seed's harness connection holds pg_advisory_lock(hashtext(db)) until the seed process exits. Queue the runner's own hold
# while it still runs (advisory locks are per database: on ADMIN_URL, where sweepStaleDatabases looks), so the lock passes
# straight to the runner and a parallel sweep never sees it free.
while kill -0 "$SEEDPID" 2>/dev/null && ! [[ $(j db) =~ ^rls_[0-9a-f]{12}$ ]]; do sleep 0.2; done
DB=$(j db)
if [[ $DB =~ ^rls_[0-9a-f]{12}$ ]]; then
  SWEEP=""
  # The hold queues its lock request, then writes UI_HOLD_FLAG; the seed's afterAll (tests/ui/seeds/_hold-handshake.ts) waits
  # for that flag before its worker ends, so the lock passes straight from the seed to the hold. The hold exits by itself if
  # this runner dies without cleanup (its parent changes).
  ADMIN_URL=$ADMIN_URL node --input-type=module -e 'import pg from "pg"; import { writeFileSync } from "node:fs"; const [db, flag] = process.argv.slice(1);
    const parent = process.ppid; setInterval(() => { if (process.ppid !== parent) process.exit(0); }, 2000);
    const c = new pg.Client({ connectionString: process.env.ADMIN_URL }); await c.connect();
    const pid = (await c.query("select pg_backend_pid() p")).rows[0].p;
    const got = c.query("select pg_advisory_lock(hashtext($1))", [db]);
    const w = new pg.Client({ connectionString: process.env.ADMIN_URL }); await w.connect();
    while (!(await w.query("select 1 from pg_locks where pid = $1 and locktype = $2", [pid, "advisory"])).rowCount) await new Promise((r) => setTimeout(r, 50));
    await w.end(); writeFileSync(flag, "queued"); await got; console.log("held");' "$DB" "$OUT/hold.queued" > "$OUT/hold.log" 2>&1 &
  HOLD=$!
else
  DB=""
fi
SEEDRC=0; wait "$SEEDPID" || SEEDRC=$?; SEEDPID=""
[ "$SEEDRC" = 0 ] && [ -n "$DB" ] || { echo "SEED FAILED ($OUT/seed.log)"; grep -E "Error|✗|×|FAIL" "$OUT/seed.log" | head -15; exit 3; }
for _ in $(seq 1 60); do grep -q held "$OUT/hold.log" && break; sleep 0.5; done
grep -q held "$OUT/hold.log" || { echo "could not hold the lifetime lock of $DB"; cat "$OUT/hold.log"; exit 3; }

AUTH=$(j authUrl); APPDB=$(j appUrl); VDB=$(j vendorUrl); XDB=$(j executorUrl)
DBENV=(); [ -n "$VDB" ] && DBENV+=(VENDOR_DATABASE_URL="$VDB"); [ -n "$XDB" ] && DBENV+=(EXECUTOR_DATABASE_URL="$XDB")
mapfile -t SPECENV < <(node -e 'for (const [k, v] of Object.entries(require(process.argv[1]).specEnv ?? {})) console.log(`${k}=${v}`)' "$OUT/seed.json")
# The server starts from an allow-list: these system variables, the harness's own and the run's VAR=value arguments. Nothing
# else of the caller's environment (a database URL, PG*, a provider key) reaches it.
SYS=(PATH="$PATH"); for v in LANG LC_ALL TZ TMPDIR; do if [ -n "${!v:-}" ]; then SYS+=("$v=${!v}"); fi; done
WITH=$(sed -n 's#^// Server: \(tests/ui/support/[a-z0-9-]*\.mjs\).*#\1#p' "$SPEC" | head -1)
PRELOAD=(); [ -z "$WITH" ] || PRELOAD=(NODE_OPTIONS="--import=$ROOT/$WITH")
( cd .next/standalone && exec env -i "${SYS[@]}" "${PRELOAD[@]}" NODE_ENV=production PORT="$PORT" HOSTNAME="$HOSTNAME" NEXT_TELEMETRY_DISABLED=1 \
    ALLOW_INSECURE_APP_URL=1 TRUSTED_IP_HEADER="$TRUSTED_IP_HEADER" KEK_FILE="$KEK_FILE" AFTERCARE_OTP_SECRET="$AFTERCARE_OTP_SECRET" \
    IMPORT_HMAC_SECRET="$IMPORT_HMAC_SECRET" PIXEL_CONSENT_SECRET="$PIXEL_CONSENT_SECRET" PUBLIC_BOOKING_HMAC_SECRET="$PUBLIC_BOOKING_HMAC_SECRET" \
    APP_HOST="localhost:$PORT" BOOKING_HOST="booking.localhost:$PORT" VENDOR_HOST="vendor.localhost:$PORT" SITE_HOST="site.localhost:$PORT" \
    CLINIC_SITE_DOMAIN="$CLINICS" CLINIC_CNAME_TARGET=cname.klinik.localhost SITE_DOMAIN_ADAPTER=mock SITE_PROBE_SECRET="$(r)" \
    APP_URL="$BASE" VENDOR_URL="$VBASE" \
    DEPLOY_ENV=local AUTH_DATABASE_URL="$AUTH" APP_DATABASE_URL="$APPDB" BETTER_AUTH_SECRET="$SECRET" "${DBENV[@]}" "${EXTRA[@]}" \
    node --dns-result-order=ipv4first server.js > "$OUT/server.log" 2>&1 ) &
SRV=$!
for _ in $(seq 1 120); do curl -sf -o /dev/null "$BASE/masuk" && break; sleep 0.5; done
curl -sf -o /dev/null "$BASE/masuk" || { echo "server did not come up ($OUT/server.log)"; tail -30 "$OUT/server.log"; exit 1; }

# The error state of a spec that names what may fail (`// Breaks: table approvals`): scripts/ui-break.mjs, on this run's database alone.
BREAKS=$(sed -n 's#^// Breaks: \(\(table\|function\) [a-z0-9_]*\).*#\1#p' "$SPEC" | head -1)
HOOK=(); [ -z "$BREAKS" ] || HOOK=(ADMIN_URL="$ADMIN_URL" ERROR_HOOK="node '$ROOT/scripts/ui-break.mjs' $DB $BREAKS '$OUT/break.json'")

set +e
env NODE_ENV=production RUN_UI=1 BOOKING_OTP_DB_URL="$(node -e 'const u = new URL(process.argv[1]); u.pathname = "/" + process.argv[2]; console.log(u.toString())' "$ADMIN_URL" "$DB")" BASE_URL="$BASE" BOOKING_BASE="$BOOK" VENDOR_URL="$VBASE" \
  SITE_BASE="$SBASE" CLINIC_BASE="$CLINICS" SEED="$OUT/seed.json" "${HOOK[@]}" "${SPECENV[@]}" "${EXTRA[@]}" \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/ui/support/ts-ext-hook.mjs --experimental-strip-types "$SPEC" "$OUT" > "$OUT/spec.log" 2>&1
RC=$?
set -e
# The judge (HYG-AUDIT-60, HYG-AUDIT-70, HYG-AUDIT-92): the one verdict of a run, its rules in scripts/ui-judge.mjs (unit test:
# tests/platform/ui-judge.test.ts). It exits 1 on any failure; the spec's own exit code is kept when that is already non-zero.
node scripts/ui-judge.mjs "$OUT" "$RC" || { [ "$RC" != 0 ] || RC=1; }
echo "evidence: $OUT"
exit "$RC"
