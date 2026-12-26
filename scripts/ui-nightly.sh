#!/usr/bin/env bash
# GAP-13: run every browser spec with a `// Seed:` header that names its run (`pnpm ui:run tests/ui/<x>.spec.ts`) through scripts/ui-run.sh, one
# after another, against the standalone build already in .next/standalone (build first: `pnpm run build`). Used by
# .github/workflows/ui-nightly.yml; runs locally the same way (docs/ui-runs.md). Synthetic seeds only; no third-party calls.
#
#   scripts/ui-nightly.sh [tests/ui/<name>.spec.ts ...]     (default: every one with such a header)
#
# Extra runner arguments come from the spec's own header, e.g. `pnpm ui:run tests/ui/public-pixels.spec.ts PIXEL_TEST_STUB_ORIGIN=...`;
# each `(then VAR=value)` note there runs the spec once more with that value (tagihan-server PHASE=A, then PHASE=B; the action
# sweep's four shards). UI_NIGHTLY_PLAN=1 prints the runs (spec and arguments, one per line) and stops: no build or browser needed
# (tests/platform/ui-nightly-plan.test.ts).
# UI_NIGHTLY_SHARD=k/n keeps every n-th run from the k-th on (the CI matrix); the n shards together are the whole plan. A shard
# without runs (fewer runs than shards) passes; anything but 1 <= k <= n is refused.
# Specs without a seed (`// Seed: none`: the galleries under /dev) run on `next dev` (ui-run.sh). Needs what ui-run.sh needs
# (TEST_DATABASE_URL, PLAYWRIGHT_CORE). Evidence: $UI_RUN_OUT (default coverage/ui-runs)/<spec>-<epoch>-<random>/ per run and
# $UI_RUN_OUT/nightly-summary.tsv (spec, args, exit, seconds, evidence). Exit 1 when any run failed. Each run is capped at
# UI_SPEC_TIMEOUT seconds (default 1200; exit 124 = timed out). Spec paths are given as tests/ui/<name>.spec.ts (a leading ./ is
# stripped so the header lookup matches).
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT" || exit 2
export UI_RUN_OUT=${UI_RUN_OUT:-$ROOT/coverage/ui-runs}

if [ $# -gt 0 ]; then SPECS=("${@#./}"); else mapfile -t SPECS < <(grep -lE '^// Seed: .*ui:run tests/ui/' tests/ui/*.spec.ts tests/ui/*.mjs | sort); fi

# The `pnpm ui:run tests/ui/<spec> ...` part of the header line: VAR=value tokens before "(" are the base arguments, and every
# "(then ...)" note is one more run (other parenthesised notes are ignored).
args_of() { sed -n "s#^// Seed: .*ui:run $1 \\([^(]*\\).*#\\1#p" "$1" | head -1 | grep -oE '[A-Z_][A-Z0-9_]*=[^ ]+' || true; }
thens_of() { grep -m1 "^// Seed: .*ui:run $1 " "$1" | grep -oE '\(then [^)]*\)' || true; }

# The runs, in order: "spec VAR=value ...". A (then ...) note's values replace the base value of the same variable.
RUNS=()
for spec in "${SPECS[@]}"; do
  mapfile -t BASE < <(args_of "$spec")
  RUNS+=("$spec ${BASE[*]}")
  while IFS= read -r note; do
    mapfile -t THEN < <(printf '%s\n' "$note" | grep -oE '[A-Z_][A-Z0-9_]*=[^ )]+')
    NEXT=("${THEN[@]}")
    for a in "${BASE[@]}"; do printf '%s\n' "${THEN[@]}" | grep -q "^${a%%=*}=" || NEXT+=("$a"); done
    RUNS+=("$spec ${NEXT[*]}")
  done < <(thens_of "$spec")
done
if [ -n "${UI_NIGHTLY_SHARD:-}" ]; then
  [[ $UI_NIGHTLY_SHARD =~ ^([1-9][0-9]?)/([1-9][0-9]?)$ ]] && K=${BASH_REMATCH[1]} N=${BASH_REMATCH[2]} && [ "$K" -le "$N" ] ||
    { echo "UI_NIGHTLY_SHARD must be k/n with 1 <= k <= n, got: $UI_NIGHTLY_SHARD" >&2; exit 2; }
  PART=()
  for ((i = K - 1; i < ${#RUNS[@]}; i += N)); do PART+=("${RUNS[i]}"); done
  RUNS=("${PART[@]}")
  [ ${#RUNS[@]} -gt 0 ] || { echo "shard $UI_NIGHTLY_SHARD: no runs" >&2; exit 0; }
fi
if [ "${UI_NIGHTLY_PLAN:-}" = 1 ]; then printf '%s\n' "${RUNS[@]}" | sed 's/ *$//'; exit 0; fi

mkdir -p "$UI_RUN_OUT"
[ -f .next/standalone/server.js ] || { echo "no standalone build: run pnpm run build first"; exit 2; }
SUMMARY=$UI_RUN_OUT/nightly-summary.tsv
printf 'spec\targs\texit\tseconds\tevidence\n' > "$SUMMARY"
FAILED=0

run_one() {
  local spec=$1; shift
  local t0=$SECONDS out rc
  # One hung spec must not eat the job: UI_SPEC_TIMEOUT (default 1200 s; the slowest local run, nfr4-sweep, takes ~400 s) then
  # TERM (ui-run.sh's trap drops the database and stops the server), KILL 30 s later. rc 124/137 is recorded as a failure. The
  # verdict itself (spec exit, report error, false flow, bad layout) is ui-run.sh's judge alone (HYG-AUDIT-70): its exit status.
  out=$(timeout -k 30 "${UI_SPEC_TIMEOUT:-1200}" bash scripts/ui-run.sh "$spec" "$@" 2>&1); rc=$?
  [ "$rc" = 124 ] && out="$out
TIMEOUT after ${UI_SPEC_TIMEOUT:-1200} s"
  printf '%s\n' "$out" | tail -7
  local ev; ev=$(printf '%s\n' "$out" | sed -n 's/^evidence: //p' | tail -1)
  printf '%s\t%s\t%s\t%s\t%s\n' "$spec" "$*" "$rc" "$((SECONDS - t0))" "${ev:-}" >> "$SUMMARY"
  [ "$rc" = 0 ] || FAILED=1
}

for r in "${RUNS[@]}"; do
  read -r -a A <<< "$r"
  echo "::group::$r"
  run_one "${A[@]}"
  echo "::endgroup::"
done
column -t -s $'\t' "$SUMMARY" 2>/dev/null || cat "$SUMMARY"
exit "$FAILED"
