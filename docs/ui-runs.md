# Browser spec runs (HYG-AUDIT-61)

Each browser spec in `tests/ui/*.spec.ts` names its seed on a `// Seed:` header line. The seeds live in
`tests/ui/seeds/*.seed.ts`; they are typechecked with the rest of the repository but are not part of `pnpm test`
(they leave a database behind on purpose). Synthetic data only.

```bash
export TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/postgres   # required: loopback superuser, as for pnpm test
export PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core              # with a Chromium installed for it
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
