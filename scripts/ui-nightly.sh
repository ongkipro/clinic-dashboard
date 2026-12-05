#!/usr/bin/env bash
# GAP-13: run every browser spec that names a seed (`// Seed: tests/ui/seeds/<x>.seed.ts` header) through scripts/ui-run.sh, one
# after another, against the standalone build already in .next/standalone (build first: `pnpm run build`). Used by
# .github/workflows/ui-nightly.yml; runs locally the same way (docs/ui-runs.md). Synthetic seeds only; no third-party calls.
#
#   scripts/ui-nightly.sh [tests/ui/<name>.spec.ts ...]     (default: every seeded spec)
#
# Extra runner arguments come from the spec's own header, e.g. `pnpm ui:run tests/ui/public-pixels.spec.ts PIXEL_TEST_STUB_ORIGIN=...`;
# a `(then VAR=value)` note there runs the spec a second time with that value (tagihan-server PHASE=A, then PHASE=B).
# Specs without a seed (gallery, templates, tokens: `next dev` pages) are skipped. Needs what ui-run.sh needs
# (TEST_DATABASE_URL, PLAYWRIGHT_CORE). Evidence: $UI_RUN_OUT (default coverage/ui-runs)/<spec>-<epoch>/ per run and
# $UI_RUN_OUT/nightly-summary.tsv (spec, args, exit, seconds, evidence). Exit 1 when any run failed. Each run is capped at
# UI_SPEC_TIMEOUT seconds (default 1200; exit 124 = timed out). Spec paths are given as tests/ui/<name>.spec.ts (a leading ./ is
# stripped so the header lookup matches).
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT" || exit 2
export UI_RUN_OUT=${UI_RUN_OUT:-$ROOT/coverage/ui-runs}
mkdir -p "$UI_RUN_OUT"
[ -f .next/standalone/server.js ] || { echo "no standalone build: run pnpm run build first"; exit 2; }

if [ $# -gt 0 ]; then SPECS=("${@#./}"); else mapfile -t SPECS < <(grep -l '^// Seed: tests/ui/seeds/' tests/ui/*.spec.ts | sort); fi
SUMMARY=$UI_RUN_OUT/nightly-summary.tsv
printf 'spec\targs\texit\tseconds\tevidence\n' > "$SUMMARY"
FAILED=0

# The `pnpm ui:run tests/ui/<spec> ...` part of the header line: VAR=value tokens before "(" are the base arguments, tokens of a
# "(then ...)" note a second run.
args_of() { sed -n "s#^// Seed: .*ui:run $1 \\([^(]*\\).*#\\1#p" "$1" | head -1 | grep -oE '[A-Z_][A-Z0-9_]*=[^ ]+' || true; }
then_of() { sed -n "s#^// Seed: .*ui:run $1 [^(]*(then \\([^)]*\\)).*#\\1#p" "$1" | head -1 | grep -oE '[A-Z_][A-Z0-9_]*=[^ ]+' || true; }

run_one() {
  local spec=$1; shift
  local t0=$SECONDS out rc
  # One hung spec must not eat the job: UI_SPEC_TIMEOUT (default 1200 s; the slowest local run, nfr4-sweep, takes ~400 s) then
  # TERM (ui-run.sh's trap drops the database and stops the server), KILL 30 s later. rc 124/137 is recorded as a failure, and rc 3
  # marks a run that exited 0 with a false flow.
  out=$(timeout -k 30 "${UI_SPEC_TIMEOUT:-1200}" bash scripts/ui-run.sh "$spec" "$@" 2>&1); rc=$?
  [ "$rc" = 124 ] && out="$out
TIMEOUT after ${UI_SPEC_TIMEOUT:-1200} s"
  # A spec can exit 0 while it records a false flow (review W21-integrated Minor-4): any non-empty flow-false list is a failure (rc 3).
  if [ "$rc" = 0 ] && printf '%s\n' "$out" | grep -q '^flow-false \[\['; then rc=3; fi
  printf '%s\n' "$out" | tail -6
  local ev; ev=$(printf '%s\n' "$out" | sed -n 's/^evidence: //p' | tail -1)
  printf '%s\t%s\t%s\t%s\t%s\n' "$spec" "$*" "$rc" "$((SECONDS - t0))" "${ev:-}" >> "$SUMMARY"
  [ "$rc" = 0 ] || FAILED=1
}

for spec in "${SPECS[@]}"; do
  echo "::group::$spec"
  mapfile -t BASE < <(args_of "$spec")
  mapfile -t THEN < <(then_of "$spec")
  run_one "$spec" "${BASE[@]}"
  if [ ${#THEN[@]} -gt 0 ]; then
    # The (then ...) values replace the base value of the same variable.
    NEXT=("${THEN[@]}")
    for a in "${BASE[@]}"; do printf '%s\n' "${THEN[@]}" | grep -q "^${a%%=*}=" || NEXT+=("$a"); done
    run_one "$spec" "${NEXT[@]}"
  fi
  echo "::endgroup::"
done
column -t -s $'\t' "$SUMMARY" 2>/dev/null || cat "$SUMMARY"
exit "$FAILED"
