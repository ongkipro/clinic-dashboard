# Browser spec runs (HYG-AUDIT-61)

Each browser spec in `tests/ui/*.spec.ts` names its seed on a `// Seed:` header line. The seeds live in
`tests/ui/seeds/*.seed.ts`; they are typechecked with the rest of the repository but are not part of `pnpm test`
(they leave a database behind on purpose). Synthetic data only.

```bash
export TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/postgres   # required: loopback superuser, as for pnpm test
export PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core              # playwright-core 1.64.1 (as ui-nightly.yml) with its Chromium
heavy-run --lock clinic-dashboard-env -- pnpm ui:run tests/ui/kasir.spec.ts [--build] [--seed tests/ui/seeds/<x>.seed.ts] [VAR=value ...]
```

`scripts/ui-run.sh` per run:

1. builds the standalone server when `--build` is passed or `.next/standalone/server.js` is missing, and copies
   `.next/static` and `public/` into it;
2. generates a private KEK file and the HMAC/auth secrets in a `mktemp -d` directory (removed at exit);
3. runs the seed with `tests/ui/seeds/vitest.config.ts`: the RLS harness creates and migrates `rls_<hex>` and the
   seed writes `seed.json` (logins, ids, and `specEnv` variables for the spec);
4. takes over that database's harness lifetime lock on the admin database (the seed waits in `_hold-handshake.ts` until the
   runner's request is queued, so the lock passes over without a gap) and a parallel `pnpm test` never sweeps it;
5. serves the build on a free port (app `localhost`, booking `booking.localhost`, vendor `vendor.localhost`);
6. runs the spec with `RUN_UI=1`, `BASE_URL`, `BOOKING_BASE`, `VENDOR_URL`, `SEED`, the seed's `specEnv` and any
   `VAR=value` arguments, and prints the layout and flow summary from `report.json`;
7. stops the server (TERM, then KILL after 5 s) and drops the database and its harness roles under the shared DDL lock;
   a run stopped before the seed named its database drops only `rls_*` databases whose lifetime lock is free.

Evidence lands in `coverage/ui-runs/<spec>-<epoch>/` (git-ignored; set `UI_RUN_OUT` to change it). The exit status is
the spec's own. `tests/ui/seeds/_clinic.ts` is the shared start of the newer seeds (harness, clinics, staff, `as`). A spec's
header names any extra argument, e.g. `public-pixels.spec.ts PIXEL_TEST_STUB_ORIGIN=http://127.0.0.1:47127` (the spec serves
that loopback stub itself). gallery/templates need no seed (`next dev` page).

## Nightly run and NFR re-runs (GAP-13, GAP-14)

`pnpm ui:nightly [spec ...]` (`scripts/ui-nightly.sh`) runs every spec with a `// Seed:` header through `ui-run.sh`, one
after another, on the existing standalone build (`pnpm run build` first). Runner arguments come from the spec's header
(`ui:run <spec> VAR=value`, and a `(then VAR=value)` note runs it again). It writes `$UI_RUN_OUT/nightly-summary.tsv` and
exits 1 when any run failed; each run is capped at `UI_SPEC_TIMEOUT` seconds (default 1200). `.github/workflows/ui-nightly.yml` runs it every night (02:00 WIB) and on demand
(`workflow_dispatch`, optional `specs` list) against a service PostgreSQL with `playwright-core` pinned in the workflow, and
uploads `coverage/ui-runs/` as the `ui-nightly-evidence` artifact.

- `tests/ui/nfr4-sweep.spec.ts` (NFR-4): `/masuk` and every role's landing page and phone tabs at 390/820/1180/1440, each at
  100 % and 200 % text, with the layout rule of `support/layout.ts` and axe-core (WCAG 2.0–2.2 A/AA tags; the repository's
  transitive `axe-core`, or `AXE_CORE_PATH`). Writes `nfr4-sweep.json`, the `M9_BROWSER_SWEEP` input of
  `node tests/milestones/m9/nfr-probes.mjs NFR-4`.
- `tests/ui/nfr2-load.spec.ts` (NFR-2): `scripts/load-probe.mjs` (`pnpm load:probe`) against the local build, signed out
  (`/api/health`, `/masuk`) and with the seed's manager session (`/hari-ini`, `/pasien`, `/antrean`). Writes `nfr2-load.json`.
  The probe refuses any non-loopback host unless `--allow-host <hostname>` names it; a staging run is the integrator's, after
  a deploy, with a session cookie passed through `--cookie-env <VAR>` (never on the command line).
- `tests/ui/antrean-status.spec.ts`: the Antrean states (check-in → Menunggu → Dipanggil → in treatment on Hari Ini →
  Selesai) by keyboard at 390 and 1440.
