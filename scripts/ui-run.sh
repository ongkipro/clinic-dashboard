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
#    vendor hosts; 4. the spec runs as `node <spec> $OUT` with RUN_UI=1, the URLs, SEED and the seed's specEnv;
# 5. the server stops, the database and its harness roles are dropped. Extra VAR=value args go to the seed, server and spec.
# Needs: TEST_DATABASE_URL (a loopback superuser URL, as for `pnpm test`), PLAYWRIGHT_CORE (a playwright-core
# package directory with a Chromium for it). Evidence: $UI_RUN_OUT (default coverage/ui-runs)/<name>-<epoch>/.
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
[ -n "$SEED" ] || SEED=$(sed -n 's#^// Seed: \(tests/ui/seeds/[a-z0-9-]*\.seed\.ts\).*#\1#p' "$SPEC" | head -1)
[ -n "$SEED" ] && [ -f "$SEED" ] || { echo "no seed for $SPEC (add a '// Seed: tests/ui/seeds/<x>.seed.ts' header line or pass --seed)"; exit 2; }
: "${PLAYWRIGHT_CORE:?set PLAYWRIGHT_CORE to a playwright-core package directory}"
: "${TEST_DATABASE_URL:?set TEST_DATABASE_URL to the loopback test PostgreSQL admin URL (as for pnpm test)}"
ADMIN_URL=$TEST_DATABASE_URL
NAME=$(basename "$SPEC"); NAME=${NAME%%.*}
OUT=${UI_RUN_OUT:-$ROOT/coverage/ui-runs}/$NAME-$(date +%s); mkdir -p "$OUT"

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
  # (SWEEP=1) drops, like sweepStaleDatabases, only rls_<hex> databases whose lifetime lock is free: never one in use.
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
            try { await drop(d); } finally { await c.query("select pg_advisory_unlock(hashtext($1))", [d]); }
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
export HOSTNAME=127.0.0.1 NEXT_TELEMETRY_DISABLED=1 ALLOW_INSECURE_APP_URL=1 TRUSTED_IP_HEADER=x-real-ip KEK_FILE=$PRIV/kek
AFTERCARE_OTP_SECRET=$(r); IMPORT_HMAC_SECRET=$(r); PIXEL_CONSENT_SECRET=$(r); PUBLIC_BOOKING_HMAC_SECRET=$(r); SECRET=$(r)
export AFTERCARE_OTP_SECRET IMPORT_HMAC_SECRET PIXEL_CONSENT_SECRET PUBLIC_BOOKING_HMAC_SECRET

PORT=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
BASE="http://localhost:$PORT"; BOOK="http://booking.localhost:$PORT"; VBASE="http://vendor.localhost:$PORT"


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
( cd .next/standalone && exec env -u DATABASE_URL -u VENDOR_DATABASE_URL -u EXECUTOR_DATABASE_URL -u TEST_DATABASE_URL NODE_ENV=production PORT="$PORT" \
    APP_HOST="localhost:$PORT" BOOKING_HOST="booking.localhost:$PORT" VENDOR_HOST="vendor.localhost:$PORT" APP_URL="$BASE" VENDOR_URL="$VBASE" \
    DEPLOY_ENV=local AUTH_DATABASE_URL="$AUTH" APP_DATABASE_URL="$APPDB" BETTER_AUTH_SECRET="$SECRET" "${DBENV[@]}" "${EXTRA[@]}" \
    node server.js > "$OUT/server.log" 2>&1 ) &
SRV=$!
for _ in $(seq 1 120); do curl -sf -o /dev/null "$BASE/masuk" && break; sleep 0.5; done
curl -sf -o /dev/null "$BASE/masuk" || { echo "server did not come up ($OUT/server.log)"; tail -30 "$OUT/server.log"; exit 1; }

set +e
env NODE_ENV=production RUN_UI=1 BOOKING_OTP_DB_URL="$(node -e 'const u = new URL(process.argv[1]); u.pathname = "/" + process.argv[2]; console.log(u.toString())' "$ADMIN_URL" "$DB")" BASE_URL="$BASE" BOOKING_BASE="$BOOK" VENDOR_URL="$VBASE" \
  SEED="$OUT/seed.json" "${SPECENV[@]}" "${EXTRA[@]}" \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/ui/support/ts-ext-hook.mjs --experimental-strip-types "$SPEC" "$OUT" > "$OUT/spec.log" 2>&1
RC=$?
set -e
# The judge (HYG-AUDIT-60, HYG-AUDIT-70): the one verdict of a run. A layout entry is bad on overflowX, `under`, `touch.under`,
# unnamed or squeezed; `wide` is an intentional scroll. A flow is bad when its value is `false`; other values (URLs, counts,
# labels) are recorded on purpose. The run FAILS (exit 1) when the spec exits non-zero, writes no report.json, records an
# error (a spec that caught its own exception and still exited 0), any false flow, any bad layout, or a console error (`report.console`
# must be an array, empty; HYG-AUDIT-73); the last line says why.
node -e '
const fs = require("fs"); const [out, rc] = process.argv.slice(1); const p = out + "/report.json";
if (!fs.existsSync(p)) { console.log("spec exit", rc, "NO report.json (" + out + "/spec.log)"); console.log("verdict FAIL: no report.json"); process.exit(1); }
const r = JSON.parse(fs.readFileSync(p, "utf8")); const lay = r.layout ?? {}; const flow = Array.isArray(r.flow) ? r.flow : [];
const n = (s) => (Array.isArray(s) ? s.length : s ? 1 : 0);
const why = (v) => ["overflowX", "under", "unnamed", "squeezed"].filter((f) => n(v[f])).concat(n(v.touch?.under) ? ["touch"] : []);
const bad = Object.keys(lay).filter((k) => { const v = lay[k]; return v && typeof v === "object" && why(v).length > 0; });
const ff = flow.filter((e) => !Array.isArray(e) || e[1] === false); // a malformed entry counts as a false flow
console.log(`spec exit ${rc} | flows ${flow.length} layouts ${Object.keys(lay).length} | error ${JSON.stringify(r.error ?? null)} | console ${JSON.stringify(r.console ?? null)}`);
console.log("layout-bad", JSON.stringify(Object.fromEntries(bad.map((k) => { const v = lay[k];
  return [k, { why: why(v), under: v.under, touch: v.touch?.under, unnamedBy: v.unnamed ? v.unnamedBy : undefined, squeezed: n(v.squeezed) ? v.squeezed : undefined, overflowX: v.overflowX || undefined }]; }))));
console.log("flow-false", JSON.stringify(ff));
const con = r.console; // the spec own filtered list (errors only; expected 401/403/404 prefetches excluded there)
const conBad = !Array.isArray(con) ? "console not recorded" : con.length ? `${con.length} console error(s)` : "";
const fail = [rc !== "0" && `spec exit ${rc}`, r.error && "error", ff.length && `${ff.length} false flow(s)`, bad.length && `${bad.length} bad layout(s)`, conBad].filter(Boolean);
console.log(fail.length ? `verdict FAIL: ${fail.join(", ")}` : "verdict PASS");
process.exit(fail.length ? 1 : 0);
' "$OUT" "$RC" || { [ "$RC" != 0 ] || RC=1; }
echo "evidence: $OUT"
exit "$RC"
