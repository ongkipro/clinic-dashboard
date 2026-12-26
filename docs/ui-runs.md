# Browser spec runs (HYG-AUDIT-61)

Each browser spec in `tests/ui/*.spec.ts` names its seed on a `// Seed:` header line. The seeds live in
`tests/ui/seeds/*.seed.ts`; they are typechecked with the rest of the repository but are not part of `pnpm test`
(they leave a database behind on purpose). Synthetic data only.

```bash
export TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/postgres   # required: loopback superuser, as for pnpm test
export PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core              # playwright-core 1.64.1 (as ui-nightly.yml) with its Chromium
export QR_DECODER_DIR=/path/to/qr   # tagihan-server only: npm install --prefix /path/to/qr jsqr@1.4.0 pngjs@7.0.0 (as ui-nightly.yml)
heavy-run --lock clinic-dashboard-env -- pnpm ui:run tests/ui/kasir.spec.ts [--build] [--seed tests/ui/seeds/<x>.seed.ts] [VAR=value ...]
```

`scripts/ui-run.sh` per run:

0. drops every caller variable that points the app at an outside service (`OBJECT_STORE_*`, `WHATSAPP_*`, `ALERT_WEBHOOK_*`,
   `TURNSTILE_*`; HYG-AUDIT-99) before the build, the seed, the server and the spec start, so a developer shell holding a store,
   provider or webhook configuration never points a run (or the action sweep's clicks) at it, and the caller's database URLs
   (`DATABASE_URL`, `APP_`, `AUTH_`, `VENDOR_`, `EXECUTOR_DATABASE_URL`: the run brings its own); an explicit `VAR=value` argument
   still passes, for a deliberate run such as the booking spec's G-07 Turnstile test key. `tests/platform/ui-run-env.test.ts`
   classifies every environment name `src` reads and fails on a new one until it is classified, and on any nightly run that
   passes an outside-service name;
1. builds the standalone server when `--build` is passed or `.next/standalone/server.js` is missing, and copies
   `.next/static` and `public/` into it;
2. generates a private KEK file and the HMAC/auth secrets in a `mktemp -d` directory (removed at exit);
3. runs the seed with `tests/ui/seeds/vitest.config.ts`: the RLS harness creates and migrates `rls_<hex>` and the
   seed writes `seed.json` (logins, ids, and `specEnv` variables for the spec); the run's `VAR=value` arguments reach the seed too, after the harness variables (so they can override them: operator use only)
   (tagihan-server `PHASE=B` leaves the fee bearer undecided);
4. takes over that database's harness lifetime lock on the admin database (the seed waits in `_hold-handshake.ts` until the
   runner's request is queued, so the lock passes over without a gap) and a parallel `pnpm test` never sweeps it;
5. serves the build on a free port (app `localhost`, booking `booking.localhost`, vendor `vendor.localhost`, KlinikMu site
   `site.localhost` as `SITE_HOST`, HYG-AUDIT-93) with `HOSTNAME=localhost` and `node --dns-result-order=ipv4first` (so `localhost` binds `127.0.0.1` on a dual-stack runner
   too): with a loopback IP (`127.0.0.1`) Next would send the proxy's site rewrite out as an external request, and with
   `SITE_HOST` and such a `HOSTNAME` the startup check fails, so the server answers every request 500. The server starts from an
   allow-list (`env -i`): `PATH`, `LANG`, `LC_ALL`, `TZ`, `TMPDIR`, the harness's own variables and the run's `VAR=value`
   arguments; nothing else of the caller's environment (a database URL, `PG*`, a provider key) reaches it;
6. runs the spec with `RUN_UI=1`, `BASE_URL`, `BOOKING_BASE`, `VENDOR_URL`, `SITE_BASE`, `SEED`, the seed's `specEnv` and any
   `VAR=value` arguments, and prints the layout and flow summary from `report.json`;
7. stops the server (TERM, then KILL after 5 s) and drops the database and its harness roles under the shared DDL lock;
   a run stopped before the seed named its database drops only `rls_*` databases whose lifetime lock no session of the server has (`pg_locks`, so a run with another
   admin URL is seen too).

Evidence lands in `coverage/ui-runs/<spec>-<epoch>-<random>/` (git-ignored; set `UI_RUN_OUT` to change it).

The verdict (HYG-AUDIT-70) is the judge at the end of `ui-run.sh` (`scripts/ui-judge.mjs`, unit test `tests/platform/ui-judge.test.ts`), the one source of truth for `pnpm ui:run`, `pnpm ui:nightly`
and the nightly workflow. A run FAILS (non-zero) when any of these holds, and its last line says which
(`verdict FAIL: error, 2 false flow(s)` or `verdict PASS`):

- the spec process exits non-zero, or writes no `report.json`;
- `report.error` is set (a spec that caught its own exception still exits 0, so the exit status alone is not enough);
- any flow is `false` (a flow records an expectation met, so a check whose right answer is "absent" is written as
  `menu hides Keuangan: true`, never as a raw `false` fact; other values such as URLs, counts and labels are recorded on purpose),
  or is an object or array with a member that is `false` (one level: a failure detail or a `[check, detail]` pair recorded in
  place of `false`, HYG-AUDIT-92; measurement objects such as public-pixels' `{hits, cookiePath}` and lists of text pass), or is
  not a `[name, value]` pair;
- any layout entry is bad: `overflowX`, `under`, `touch.under`, `unnamed` or `squeezed` non-empty (`wide` is an intentional
  scroll). `layout-bad` lists each entry with `why`;
- `report.console` is not an array (`console not recorded`) or is non-empty (HYG-AUDIT-73). Each spec records `console` errors
  itself (`page.on("console", …)` on every page it opens; audit and nav-sweep also record uncaught `pageerror`s), leaving
  out only answers it expects (401/403/404 prefetches and forbidden-page checks, Chromium's `caret-color` note); the judge
  prints but does not count `net::ERR_NETWORK_CHANGED` (a network interface of the machine came or went); a spec
  without a browser writes `console: []`.

Spec authoring rules learned from the first nightly (HYG-AUDIT-70):

- after a sign-in, wait for the landing page, never for `/` itself: sign-in passes `/masuk/dipulihkan` and `/`, whose streamed
  redirect to the role's landing page can overtake the spec's next `goto` on a slower runner (the specs wait for `^${BASE}/(?!masuk)[^?#]`;
  after Aktifkan on `/aktifkan-2fa` or a code on `/verifikasi`, exclude that path too, since `waitForURL` resolves at once on a
  matching current URL; a role whose landing page is `/` itself would time out there, loudly). A predicate wait on a sign-in page
  also excludes `/` (`u.pathname !== "/" && …`). `tests/platform/ui-spec-waits.test.ts` fails on a bare-root `waitForURL` and on a
  sign-in predicate that does not exclude `/` (HYG-AUDIT-74: the nightly's `situs` run got a null response from `goto("/situs")`);
- write `main:visible` or `getByRole("main")`, never a bare `main`: after a link the page before stays in the document, hidden
  (`cacheComponents`), so a bare `main` finds two. A screen reader meets only the one shown. The same test refuses it;
- many pages show their heading while the rest loads: after a heading wait, call `await loaded(page)` (`tests/ui/support/loaded.ts`) before
  reading the page, or wait for the content itself. `tests/platform/ui-spec-waits.test.ts` names the heading waits that read too early;
- FormSelect / FormCombobox / FormTimePicker are not native controls: pick with `tests/ui/_select.ts` (`pickOption`), read options from the
  open listbox, type into the visible time field, and by keyboard press Enter on the option before Tab;
- a sheet (vaul drawer) re-anchors when a full-page screenshot resizes the viewport: shoot the viewport while a sheet is open.

Specs run on the device system font (DESIGN.md Typography). Local runs and the nightly runner resolve `system-ui` to Noto Sans
(`fonts-noto-core`; the workflow installs it): a runner left on DejaVu Sans renders text wider than any clinic device and
overflowed 390 px @ 200 % layouts only in CI, so the workflow fails when `fc-match system-ui` is not Noto Sans. `tests/ui/seeds/_clinic.ts` is the shared start of the newer seeds (harness, clinics, staff, `as`). A spec's
header names any extra argument, e.g. `public-pixels.spec.ts PIXEL_TEST_STUB_ORIGIN=http://127.0.0.1:47127` (the spec serves
that loopback stub itself).

Two header lines change what the runner does:

- `// Seed: none: … — run: pnpm ui:run tests/ui/<x>.spec.ts.` (controls, form-controls, gallery, layer, overlays, templates): the spec shows the
  component galleries under `/dev`, which a production build refuses, so the runner starts `next dev` on a free port, without a build or a
  database. `next dev` writes to `.next/dev` beside a build and allows one server per tree: a developer's own must be stopped first. React's
  message that it has no `eval()` is not counted (`tests/ui/support/report.ts`, also the report writer of the specs that only ask yes or no);
- `// Server: tests/ui/support/whatsapp-on.mjs` (pesan): the app server loads that file first. This one switches WhatsApp sending on with synthetic
  values made for the run and plays Meta itself; a request to any other host outside this machine is refused.
- `// Breaks: table approvals` or `// Breaks: function compliance_register` (kepatuhan, pengaturan, persetujuan, vendor): the spec gets an
  `ERROR_HOOK`. `$ERROR_HOOK break` takes the reading rights of that one table or function away on the run's own database, `$ERROR_HOOK fix`
  gives exactly those back (`scripts/ui-break.mjs`), so the error state and "Coba Lagi" are seen against a real failure.

A file in `tests/ui` that opens no browser is named `.test.ts`; `tests/platform/ui-nightly-plan.test.ts` refuses a `.spec.ts` there that no run starts.

## Nightly run and NFR re-runs (GAP-13, GAP-14)

`pnpm ui:nightly [spec ...]` (`scripts/ui-nightly.sh`) runs every spec with a `// Seed:` header that names its run through `ui-run.sh`, one
after another, on the existing standalone build (`pnpm run build` first). Runner arguments come from the spec's header
(`ui:run <spec> VAR=value`, and each `(then VAR=value)` note runs it once more; `UI_NIGHTLY_PLAN=1` prints the runs without
running them, pinned by `tests/platform/ui-nightly-plan.test.ts`). It writes `$UI_RUN_OUT/nightly-summary.tsv` (the
exit column is the judge's status) and exits 1 when any run failed; each run is capped at `UI_SPEC_TIMEOUT` seconds (default 1200). `UI_NIGHTLY_SHARD=k/n` takes every n-th run from the k-th on.
`.github/workflows/ui-nightly.yml` runs it in four such shards every night (02:00 WIB) and on demand
(`workflow_dispatch`, optional `specs` list) against a service PostgreSQL with `playwright-core` pinned in the workflow, and
uploads `coverage/ui-runs/` of each shard as the `ui-nightly-evidence-<shard>` artifact.

- `tests/ui/nfr4-sweep.spec.ts` (NFR-4): `/masuk` and every role's landing page and phone tabs at 390/820/1180/1440, each at
  100 % and 200 % text, with the layout rule of `support/layout.ts` and axe-core (WCAG 2.0–2.2 A/AA tags; the repository's
  transitive `axe-core`, or `AXE_CORE_PATH`). Writes `nfr4-sweep.json`, the `M9_BROWSER_SWEEP` input of
  `node tests/milestones/m9/nfr-probes.mjs NFR-4`.
- `tests/ui/action-sweep.spec.ts` (HYG-AUDIT-85): every control in `<main>` of every menu page, once, by the first role whose
  menu holds the page, at 1440 px, after hydration: links are opened (per role), buttons, summaries and tabs clicked, and each is
  judged by its outcome: navigation, dialog, server action, download (an attachment or non-HTML body), native validation (an
  empty required form the browser stopped: its submit is not exercised), a change inside `<main>` or a new overlay, the chosen
  option of a one-of-many group or the current page, an in-page anchor with a target. A control with none is DEAD; a page or
  console error, the error boundary, a bounce to the sign-in or lock page, an unfinished step or controls it cannot read is
  ERROR; both fail the run.
  Disabled controls are listed with their reason (the summary counts those without one); session-ending and external controls
  are listed, never clicked, and so is a confirmation whose question says it ends a person's sessions. `SHARD=k/n` sweeps every n-th page (the nightly runs `1/4` to `4/4`; one shard of two took 842 s);
  `ACTION_SWEEP_BUDGET_S` (default 780, counted from the seed's sign-in so no role meets its 15-minute idle lock) stops
  starting controls after that many seconds and fails the budget flow; more than 200
  controls on a page, a role without a signed-in state or an empty shard also fail. Writes `sweep.json` (every control, its
  outcome, the shard's seconds, redirected pages and pages without a control).
- `tests/ui/nfr2-load.spec.ts` (NFR-2): `scripts/load-probe.mjs` (`pnpm load:probe`) against the local build, signed out
  (`/api/health`, `/masuk`) and with the seed's manager session (`/hari-ini`, `/pasien`, `/antrean`). Writes `nfr2-load.json`. The write targets (booking, treatment finish) have a local
  baseline without a browser: `tests/milestones/m9/nfr2-local.test.ts` (its command is in the file).
  The probe refuses any non-loopback host unless `--allow-host <hostname>` names it; a staging run is the integrator's, after
  a deploy, with a session cookie passed through `--cookie-env <VAR>` (never on the command line).
- `tests/ui/antrean-status.spec.ts`: the Antrean states (check-in → Menunggu → Dipanggil → in treatment on Hari Ini →
  Selesai) by keyboard at 390 and 1440.
