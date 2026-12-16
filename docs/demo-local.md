# Local presentation demo (HYG-AUDIT-104)

The KlinikMu app on one developer machine, for a presentation: every clinic role, every vendor console role and the public
sites, with about three months of history. Nothing is deployed and nothing leaves the machine. Every clinic, brand, company,
person, address, phone number, identity number and amount in it is invented (synthetic data, MIG-2); a likeness to a real
business or person is a coincidence.

It is two layers on a dedicated PostgreSQL container:

1. The HYG-DEMO-1 staging seed (`scripts/demo/seed.ts`), run with its staging guards as they are. HYG-AUDIT-104 changes it only
   in two ways: it takes its TOTP helper from `scripts/demo/totp.ts`, and one expense line is reworded. Everything else here is
   the second layer.
2. The local presentation layer (`scripts/demo/presentation.ts`). It runs on the local demo database only: the URLs must be
   loopback, as pg parses them (a `?host=` or `?hostaddr=` override is refused), and must all name one database. That database
   must carry the local-demo marker that only `local.ts` sets, must be staging-marked, must hold the base seed, and must not have
   had the layer applied yet. It never runs on staging.

| File | Role |
|---|---|
| `scripts/demo/local.ts` | Launcher: `seed`, `serve`, `sweep [dir]`, `code <who>`, `info` |
| `scripts/demo/postgres-faketime.Dockerfile` | The demo database image: `postgres:16.15-bookworm` plus Debian's `faketime` |
| `scripts/demo/seed.ts` | The staging seed (application writers only); also staging's |
| `scripts/demo/presentation.ts` | The local layer: `history` (past days, under the demo clock) and `today` |
| `scripts/demo/history.ts`, `history-plan.ts` | The day-by-day history runner and its pure, deterministic plan |
| `scripts/demo/brands.ts` | Three more brands, set up through the vendor flows |
| `scripts/demo/billing.ts` | Tagihan Server: fee versions, BILL-31 issuance, payments through the AutoLaris mock |
| `scripts/demo/images.ts` | Synthetic WebP images (logos, heroes, examination photos) |
| `scripts/demo/clock.ts` | The demo clock (libfaketime offset file) |
| `scripts/demo/sweep.ts` | playwright-core coverage sweep: every login, every page in its menu, the public sites |
| `scripts/demo/totp.ts` | RFC 6238 codes and base32 keys |

## Before the first run

- Node 26.13.0 (the repository pin) and `pnpm install`.
- Docker. The first `seed` builds the image `klinikmu-demo-pg:16.15-faketime` (it pulls `postgres:16.15-bookworm` and Debian's
  `faketime` package once). No database URL is needed: the demo no longer uses the test PostgreSQL.
- A standalone build, rebuilt after every `src/` change:
  `heavy-run --lock clinic-dashboard-env --label "demo build" -- pnpm run build`. **Never build while the demo server runs**:
  the build replaces `.next/standalone` under the running server. Stop `serve` first and start it again afterwards.
- The sweep only: `PLAYWRIGHT_CORE` (playwright-core with its Chromium, as for `pnpm ui:run`).

The seed, the layer and the server each start from an explicit environment (an allow-list, as in `scripts/ui-run.sh`). None
of the caller's `OBJECT_STORE_*`, `WHATSAPP_*`, `ALERT_WEBHOOK_*` or `TURNSTILE_*` variables, provider keys or database URLs
reaches them, so WhatsApp, SATUSEHAT, AutoLaris, the object store and Turnstile are always their mock adapters. Unset those
variables in the shell anyway.

## Run it

```sh
# 1. Seed (from scratch every time: the demo container and its volume are recreated). After 08:00 WIB.
heavy-run --lock clinic-dashboard-env --label "demo seed" -- \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/demo/local.ts seed

# 2. Serve (foreground; Ctrl-C stops the server, the database keeps running). Prints the URLs and the login table.
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/demo/local.ts serve

# Optional: check every page (serves, sweeps, stops the server; exits non-zero on any error).
heavy-run --lock clinic-dashboard-env --label "demo sweep" -- \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/demo/local.ts sweep ~/Documents/work/notes/clinic-dashboard/demo-local

# Any time: the URLs and the login table; the current code of one login.
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/demo/local.ts info
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/demo/local.ts code owner
```

`seed` took 1219 s (about 20 minutes) on the last run (2026-12-15). Most of that, 1166 s, is the history, which goes through
the application's writers day by day. For the presentation itself, run `serve` without `heavy-run`, or with a `--timeout`
that covers the session: a server held under `heavy-run` occupies a pool slot for the whole session.

What `seed` does, in order:

1. It creates the state directory `~/.local/share/klinikmu-demo` (0700, outside every repository). Once, it also creates
   `secrets.json` (the Better Auth secret, the HMAC secrets including `PUBLIC_BOOKING_HMAC_SECRET`, and the database login
   passwords), `kek` (the KEK that encrypts identity numbers) and `pg-password`, each 0600.
2. It builds the image when it is missing or older than the launcher expects.
3. It sets the demo clock to 08:00 WIB, 100 days ago (`DEMO_HISTORY_DAYS`, 60 to 200). It then recreates the container
   `klinikmu-demo-pg` and the volume `klinikmu-demo-pgdata` (only those two names, and only with the `klinikmu.demo` label)
   with the PostgreSQL server on that clock.
4. It creates the database `klinikmu_demo`, runs every migration, and marks the database twice: staging
   (`platform_environment`, as `deploy/staging/roles.sh` does) and local demo (a database comment the layer requires). It
   creates the logins `klinikmu_demo_app`, `_auth`, `_vendor` and `_executor`, each LOGIN, NOSUPERUSER and NOBYPASSRLS, and each
   a member of exactly one application group.
5. It runs the staging seed under the same clock, with `DEPLOY_ENV=staging` and its guards unchanged. The seed's "today" is
   therefore the first history day.
6. It runs `presentation.ts history today`: every day from then to today through the writers, then today's open work. Both
   run under the demo clock.
7. It recreates the container on real time, on the same volume.
8. It sets the shared demo password and authenticator key on every demo login (see Logging in).

### The demo clock

[libfaketime](https://github.com/wolfcw/libfaketime) 0.9.10 (Debian bookworm) makes PostgreSQL and the seed's Node processes
read real time plus one offset, kept in `<state>/faketime/offset`.

- **One offset for everyone.** The file is fixed-width, rewritten in place (the container sees it through a read-only bind
  mount) and reread on every clock read (`FAKETIME_NO_CACHE=1`). Monotonic clocks stay real (`DONT_FAKE_MONOTONIC=1`), so timers
  and durations do too.
- **PostgreSQL server only.** In the container, libfaketime is preloaded into the PostgreSQL server alone, through a
  `/usr/local/bin/postgres` wrapper that sets `LD_PRELOAD` only when `KLINIKMU_FAKETIME_FILE` is set. `initdb` and the
  entrypoint's setup run on real time: preloaded into the root entrypoint, libfaketime 0.9.10 creates a shared semaphore that
  the server cannot open after the privilege drop.
- **Forward only, between commands.** The clock only moves forward, and only between commands: the writers run one after
  another, so nothing is in flight when it moves. It never passes real time, and the launcher checks the database clock
  against the expected offset after each container start.

### Persistence

The database lives in the Docker volume `klinikmu-demo-pgdata`. After `seed` the container runs on real time with
`--restart unless-stopped`, so a reboot or a Docker restart keeps the data, still on real time. Only `seed` replaces it. To
remove the demo completely, remove that container and that volume by name:
`docker rm -f klinikmu-demo-pg` and `docker volume rm klinikmu-demo-pgdata`.

Configuration: `DEMO_DB` (default `klinikmu_demo`; never `postgres` or a template), `DEMO_STATE_DIR`, `DEMO_CREDENTIALS_FILE`
(default `<state>/credentials.json`), `DEMO_PORT` (default 3950; never 3000), `DEMO_PG_PORT` (default 55460, on 127.0.0.1
only), `DEMO_HISTORY_DAYS`, and `SWEEP_ROLES` for the sweep (a comma list of credential roles, `public` for the public sites).
The server runs with `DEPLOY_ENV=local`, so every provider is its mock adapter; the database mark stays `staging`, and both are
non-production.

## Where to go

| Surface | URL |
|---|---|
| Clinic app (staff, every brand) | `http://localhost:3950/masuk` |
| Vendor console | `http://vendor.localhost:3950/vendor/masuk` |
| Klinik Estetika Nusantara's public site and booking | `http://booking.localhost:3950/klinik-estetika-nusantara` (`/perawatan`, `/cabang`, `/dokter`, `/booking`) |
| The other brands' public sites | `http://booking.localhost:3950/sekar-ayu`, `/bayu-lestari`, `/nirmala-derma` |
| KlinikMu site | `http://site.localhost:3950/` and `/ajukan-demo` |

Chromium resolves `*.localhost` to the loopback address without a hosts entry, and the sweep uses Chromium. Other browsers are
unverified.

## Logging in

Owner decision (2026-12-15, local demo only): every demo login shares **one password**, and every login with an authenticator
shares **one authenticator key**. Each `seed` makes both anew from a cryptographic random source (the repository is public, so
there are no fixed values), stores them hashed and encrypted in the database the way Better Auth does, and keeps them only in
the credentials file `~/.local/share/klinikmu-demo/credentials.json` (0600, outside the repository). The staging seed never
does this.

- `local.ts info` prints the URLs, the shared password and key, and the login table: role, email, password, authenticator yes
  or no, and login URL.
- Add the key to an authenticator app once per seed (manual entry: time-based, 6 digits, 30 seconds). That one entry gives the
  code for every login. Without an app, `local.ts code <role or email>` prints the current code and how long it stays valid.
- Sign in on `/masuk` (vendor logins: `/vendor/masuk`) with the email and the password, and choose **Masuk**. A login with an
  authenticator then shows **Verifikasi**: enter the 6-digit code and choose **Verifikasi**. Wait until the page has finished
  loading before you submit: a form submitted before the page is ready only reloads it.

| Login | Email | Authenticator |
|---|---|---|
| Vendor: Pemilik Platform (super admin) | `vendor.owner@klinik-estetika.test` | yes |
| Vendor: Onboarding (also Keuangan Vendor) | `vendor.onboarding@klinik-estetika.test` | yes |
| Vendor: Dukungan | `vendor.support@klinik-estetika.test` | yes |
| Vendor: Keuangan Vendor | `vendor.finance@klinik-estetika.test` | yes |
| Vendor: Auditor Vendor | `vendor.auditor@klinik-estetika.test` | yes |
| Owner, Klinik Estetika Nusantara | `owner.demo@klinik-estetika.test` | yes |
| Admin Pusat | `admin-pusat.demo@klinik-estetika.test` | yes |
| Manajer Cabang | `manajer.demo@klinik-estetika.test` | yes |
| Penanggung Jawab Klinik | `pj-klinik.demo@klinik-estetika.test` | yes |
| Petugas Rekam Medis | `rekam-medis.demo@klinik-estetika.test` | yes |
| Front Office / Kasir | `fo.demo@klinik-estetika.test` | no |
| CS Pusat | `cs.demo@klinik-estetika.test` | yes |
| Beauty Consultant | `bc.demo@klinik-estetika.test` | no |
| Dokter | `dokter.demo@klinik-estetika.test` | yes |
| Perawat | `perawat.demo@klinik-estetika.test` | no |
| Terapis | `terapis.demo@klinik-estetika.test` | no |
| Apoteker | `apoteker.demo@klinik-estetika.test` | no |
| Keuangan | `keuangan.demo@klinik-estetika.test` | yes |
| Marketing | `marketing.demo@klinik-estetika.test` | no |
| Pembelian | `pembelian.demo@klinik-estetika.test` | no |
| Auditor | `auditor.demo@klinik-estetika.test` | yes |
| Owner, Klinik Kulit Sekar Ayu | `owner@sekar-ayu.test` | yes |
| Owner, Klinik Estetika Bayu Lestari | `owner@bayu-lestari.test` | yes |
| Owner, Nirmala Derma Center | `owner@nirmala-derma.test` | yes |
| Owner, Derma Prima (tenant still in setup) | `owner@derma-prima-sulawesi.test` | yes |

The three other brands' staff accounts exist (eleven roles each), but their passwords are kept nowhere: present those brands
through their owners.

## What the demo holds

All of it was written by the application's own commands and jobs, with an idempotency key on every command. No row of a domain
table is inserted directly. The exceptions are the Tagihan Server placeholders below and the shared credentials.

**Klinik Estetika Nusantara** (PT Klinik Estetika Demo Nusantara, the staging seed's clinic) has two branches: Kemang (shift
08.00 to 14.30 WIB) and Menteng (15.00 to 20.30 WIB). It has twelve services, the skincare products, three packages, commission
rules and targets, and patients with their consents.

- **History, 100 days back.** The last eight weeks are daily operations at both branches:
  - walk-ins and bookings made ahead and served on their day: check-in, intake, examination with a signed record, consent,
    the beauty consultant's selection, the bill, consumables issued to the room, treatment and dispensing;
  - payments in cash, QRIS, transfer, card and balance, and package sessions redeemed;
  - package sales and balance top-ups;
  - cancellations, no-shows and refunds to balance;
  - every shift's cash close;
  - weekly expenses (utilities on Tuesdays, supplies on Fridays) and purchase orders received on Mondays;
  - leads, surveys, now and then a complaint, and examination photos.

  Before those eight weeks the history is sparse: about one visit every other day per branch. Some part-paid bills become
  piutang, and some of it stays open so that every aging bucket has entries. Commission accrues on performance; a commission
  batch opens each month.
- **The staging seed's own day** is the first history day. Its visits finish on that day through the writers: v6 and v7 are
  package redemptions, v8 (waiting in Antrean Dokter) is examined and treated, and v9 (in Ruang Saya) is treated. Its bookings
  for the following days are served, cancelled or marked no-show on their days.
- **Today**, stamped at the seed's real time, or 20.30 WIB when it runs after 21.00:
  - four open visits: one in Antrean Dokter, one paid and consented in Ruang Saya, one at Kasir without a bill, and one with an
    issued bill still open in Tagihan Terbuka;
  - a service complaint;
  - bookings for the rest of today and about two a day for the next 7 days, plus a day of leave at Menteng;
  - rosters for this week and the next two;
  - SET-35 at 60 minutes, the tax profile (not PKP) and the confirmed payment methods.

  Today's cash shifts stay open, so Kasir and Tutup Kasir work during the presentation.
- **WhatsApp (mock adapters only):** a verified WABA with one number per branch, the recorded templates, and four chats (two
  answered by the front office). Marketing's campaign is scheduled three days ahead. Only the manual `campaign_send` command
  (Kirim sekarang) sends it, and nothing sends it on its own.
- **Public site:** published with six reviewed treatment pages, both branches and the doctor's listing. Booking offers the
  consultation and two facials, and two online bookings wait in Jadwal › Online.

**The other brands** were each set up through the vendor flows: an Ajukan Demo application, then Tenant Baru, the first-owner
invitation (approved by the Platform Owner, accepted), the processor agreement, readiness (staff, credentials, catalog,
supplier and opening stock, the clinical obligations, the checklist), and go-live a week later. Each has its own public site
with a logo and a hero image, and lighter daily history from go-live to today.

| Brand (PT) | City, time zone | Branches | Live since | Notes |
|---|---|---|---|---|
| Klinik Kulit Sekar Ayu (PT Sekar Ayu Estetika Nusantara) | Bandung, WIB | Dago, Buah Batu | 42 days ago | |
| Klinik Estetika Bayu Lestari (PT Bayu Lestari Klinik Indonesia) | Surabaya, WIB | Darmo | 35 days ago | server fee Rp750.000 from the following month |
| Nirmala Derma Center (PT Nirmala Derma Bali) | Denpasar, WITA | Renon, Kuta, Ubud | 28 days ago | pays late: one invoice overdue |

**Vendor console:**
- Ajukan Demo applications across every state: the three brands' own, plus five from today. One of today's became Derma Prima,
  a fifth tenant still in setup in Onboarding.
- A support session waiting for the clinic owner's approval.
- The five vendor logins, and the audit trail of everything above.

**Tagihan Server:**
- Fee versions through the vendor commands, at P-14's default of Rp1.000.000 per tenant per month. Bayu Lestari's lower fee
  was requested by Keuangan Vendor and approved by the Platform Owner.
- Invoices issued by the application's own BILL-31 issuance on their dates: the first prorated from go-live, then one on each
  1st, due on the 10th.
- Payments through Bayar and the AutoLaris mock, settled by the Advice job. Every invoice is paid except Nirmala's newest one
  already due, which stays Lewat jatuh tempo with its reminders.

**Images** are synthetic WebP, drawn from gradients, soft shapes and a monogram (no photograph, person, face or third-party
logo). They are uploaded through the application's writers, so its type sniffing, EXIF refusal and size checks apply. Each
brand's public site has a logo and a hero image, and there are a few examination photos (laser visits, and today's Ruang Saya
visit).

### Placeholders (local only, never in `seed.ts`)

Tagihan Server needs a vendor billing policy and the vendor's tax status, and no application command sets them yet (Q-16 is
open). The layer sets them on the local database only, as the database owner, and labels each value as a demo placeholder:

| Setting | Value in the local demo | Why |
|---|---|---|
| `vendor_billing_policy.channel_fee_bearer` | `tenant` | Bayar accepts only `tenant` (`fee_policy_unsupported` otherwise; T-103: "vendor-bears not built"). With `vendor`, no invoice could be paid. Q-16 decides the real value |
| `vendor_billing_policy.fee_bearer_ref` | `DEMO: Q-16 belum diputuskan (placeholder demo lokal, bukan keputusan)` | Q-16 open |
| `vendor_billing_policy.tax_treatment_ref` | `DEMO: Q-16 perlakuan pajak belum diputuskan (placeholder demo lokal)` | Q-16 open |
| `vendor_profile`: not PKP, `tax_evidence_ref` | `DEMO: status pajak vendor belum diputuskan (placeholder demo lokal)` | The vendor's tax status is undecided; not PKP means no VAT on the demo invoices |
| `autolaris_settlement_rules`: the mock's settled status, confirmed | evidence `DEMO: Q-13 status Advice belum dikonfirmasi (placeholder demo lokal)` | Q-13: AutoLaris has not confirmed its Advice statuses |

## What to know while presenting

- **Seed on the day.** After the seed the database runs on real time. The next day, today's queues are yesterday's and Hari
  Ini starts empty, so seed on the morning of the presentation.
- **Idle locks.** Front Office / Kasir locks after 120 s idle (fixed, IAM-7). Every other role's limit (SET-35) is set to its
  maximum, 60 minutes.
- **Sign-in rate limit.** Better Auth allows three sign-ins per 10 s per address, and every local browser shares one address.
  After three quick sign-ins or wrong codes, wait 10 s.
- **Vendor console.** Every vendor login has an authenticator. A vendor write asks for a fresh code when the last one is older
  than 10 minutes. The seed allows `127.0.0.1/32` on the vendor IP allowlist (enforcement is off by default).
- **No outside calls.** WhatsApp, SATUSEHAT, AutoLaris, the object store and Turnstile are never called. A reply typed in Pesan
  goes to the mock adapter: it is recorded and never delivered. A booking made live on the public Booking page stops at the
  6-digit code, because the code goes to the mock WhatsApp adapter and is shown nowhere. Show the two seeded online bookings
  instead.
- **Do not build while serving** (see Before the first run).
- **The Ringkasan dashboards are slow with the history, and they hold the clinic up while they load.** Each KPI read
  (`dashboard_kpi`) computes the tenant's whole sub-ledger (`subledger_movements`): with the history, about 9 s per read for
  Klinik Estetika Nusantara (4,524 movements) and about 1 s for a brand. Ringkasan Owner makes 28 reads in one transaction,
  and every read holds the tenant's `staff_access` lock (`tenant_actor_lock`) until that transaction ends. So the page takes
  minutes, and meanwhile every other screen of that clinic waits (Kasir, Jadwal, Antrean; measured: `waitlist_list` waited
  behind it). The cause is in `src/` (the `lazy:` ceiling noted in `dashboard_kpi`, migration 0131), not in the demo data,
  and it needs an application fix. Until then, keep away from the Ringkasan, Keuangan › Ringkasan and Laporan pages while
  presenting. The owner, admin pusat, manager, PJ klinik, CS pusat, apoteker and keuangan all land on a Ringkasan page
  after sign-in. Front Office / Kasir, BC, dokter, perawat, terapis and rekam medis land elsewhere. Only Ringkasan Owner
  was measured.

## Coverage

`sweep` signs in through the real screens as every login in the credentials file, with the shared password and key and 10.5 s
between sign-ins (the rate limit). Before it fills a form, it waits until the page has loaded. For each login it opens:

- clinic logins: every page in the role's menu (`menuFor` and `sayaFor` of `src/components/shell/nav.ts`) and one Profil
  Pasien;
- vendor logins: the Konsol Vendor menu and the tenants' own pages (every tenant's for the Platform Owner).

Then it opens the KlinikMu site and the clinic's public site. Per page it records the HTTP status, console errors, failed
requests, and whether `main` shows data (`filled`), data with an empty section (`partial`), only an empty state (`empty`) or
an error. It writes `report.json`, `coverage.md`, full-page screenshots at 1440 px (`1440/`, the first visit of each page) and
each landing page at 390 px (`390/`). It exits non-zero on any error visit, console error, or failed or 5xx request.

Last run (2026-12-15, with the history): stopped by hand after 40 visits. All 30 of Front Office / Kasir's pages loaded (26
filled, 4 partial). As the owner, 6 of the first 10 pages timed out (status 0): Ringkasan Owner, Ringkasan Cabang, Daftar
Tunggu, Jadwal Staf, and two Pengaturan Cabang pages. They waited behind the dashboard reads described above. That run
wrote no `report.json` or `coverage.md`. The ones in the sweep directory are from the last complete run, before the history
(2026-12-15, 551 visits). The same goes for the screenshots that this run did not replace (37 replaced, 162 older).

## Pages that stay empty

Not measured with the history: the sweep above did not complete. Before the history, the pages with only an empty state
were the ones whose data the base seed does not make. Fill this in from `coverage.md` once a sweep completes.
