# Tasks — Clinic Dashboard

Updated: 2026-12-30 (PR 64 merged: states of HYG-AUDIT-125, -126, -130, -131, -156 and -157; row -158 added for wave 40); 2026-12-30 (PR 63 merged: states of HYG-AUDIT-122 to -125, -127 to -129 and -133; wave 39: states of -125, -126, -130 to -132, rows -156 and -157 added); 2026-12-30 (states of HYG-AUDIT-122 to -125, -127 to -129 and -133 set to what the branch of waves 35 and 37 holds; rows HYG-AUDIT-121 to -155 added: the work of PR 50 to 62, the open work read from the code of `main` `6adf78cb`, what waits for the owner, and what only the production server can prove; one sentence of HYG-AUDIT-115 corrected); 2026-12-27 (work after `HYG-AUDIT-120` on branch `audit-integ` has no rows of its own here: it is listed by subject in `DECISIONS.md` `DEC-230` to `DEC-366`, and what was not tested or reviewed stands in `STATUS.md`, block "Now"; states of HYG-AUDIT-90, -97, -100, -103, -106, -109, -110 and -113 to -120 set to what the branch holds; paths `docs/spec/`, `docs/tasks/`, `docs/evidence/` and `docs/research/` below are in the documentation repository, without the `docs/`); 2026-12-23 (rows HYG-AUDIT-114 to -120 added; states of HYG-012, HYG-AUDIT-54, -90, -97, -100 and -113 corrected)

Kit v0.7, re-validated at G1 on 2026-11-02 (P-27; Q-12 may still change PR-7, PR-9, PR-14, PR-15, PR-18, PR-71, PR-83). Root execution queue of `~/Projects/clinic-dashboard` (DEL-1). Every task traces to exactly one primary `PR-*` in `02-PRD.md`; other IDs are constraints. The state of a `T-*` task lives in `STATUS.md` and `.delivery/`, not here; a hygiene row (`HYG-*`) carries its own state in its last column.

## Rules for the AI

- One task per request; change only `Allowed Paths`; need more → stop and ask. Standing exceptions: tool-written `.delivery/**` records and the `STATUS.md` checkpoint line; a task with `drizzle/**` may add its module's re-export line to `src/db/schema/index.ts`.
- A Done-when that names part of a scenario ("half", "module level") is complete when that part passes; the named later task completes the full §8 scenario.
- Respect `AGENTS.md`: tenant isolation tests for every route/job/export, no secrets, no live provider calls, integer rupiah, idempotency, clinic glossary.
- R3/R4 tasks need an independent review before integration (`cross-cli` or the runtime's review lane).
- A task with UI paths is done only with browser evidence at 390/820/1180/1440 (`ui-validation`).
- `Done when` names the procedure; the result is recorded as evidence only after it runs.

## Summary

| Milestone | Tasks |
|---|---|
| M0 | T-001–T-032 (32) |
| M1 | T-033–T-049 (17) |
| M2 | T-050–T-059 (10) |
| M3 | T-060–T-069 (10) |
| M4 | T-070–T-086 (17) |
| M5 | T-087–T-088 (2) |
| M6 | T-089–T-101 (13) |
| M7 | T-102–T-103 (2) |
| M8 | T-104–T-119 (16) |
| M9 | T-120–T-131 (12) |

## In progress

Active work is tracked in `STATUS.md` (state and next action) and in the task rows under Pending.

## Pending

### Hygiene queue (owner-authorised, runs before the remaining M0 tasks)

Owner instructions 2026-11-04/05 (foundation review: "jika ada bugs dan kekurangan kamu sempurnakan"; DEC-040, DEC-041). These are not `T-*` tasks and trace to no PR: each fixes verified defects in finished M0 work. Each has a plan in `docs/tasks/<ID>.md` and goes through the delivery ledger, independent review (GPT and claude for R3) and a local commit, like a task. Order is binding: one at a time, top to bottom, then T-027, T-028, HYG-013 (added 2026-11-07, DEC-044), HYG-014 (added 2026-11-07, DEC-045), T-032.

| Order | ID | Risk | Scope | Plan | State |
|---|---|---|---|---|---|
| 1 | HYG-006 | R3 | Test harness: database creates never beside other database DDL (advisory lock). Allowed: `tests/rls/harness.ts`, `tests/rls/harness-lock.test.ts`, `tests/db/migrations.test.ts`, docs | `docs/tasks/HYG-006.md` | Done: `3acf40e`; ledger PASS; CI 42164189650 green |
| 2 | HYG-007 | R3 | Second factor: `get-totp-uri` refused, backup codes need a current code, step-up codes counted per account (F1–F3, DEC-041 (1)). Allowed: `src/auth/server.ts`, `src/app/(auth)/security-panel.tsx`, `src/app/(auth)/client.ts`, `tests/auth/**`, docs | `docs/tasks/HYG-007.md` | Done: `34169c8`; ledger PASS; CI 42167939946 green |
| 3 | HYG-008 | R3 | Database authority: actor validity on the wall clock after `staff_access`; operator role re-check and column grants; sweep re-check; offboarding guard; `seq`; TRUNCATE guard. Migration `drizzle/0048_*`; allowed: `drizzle/**`, `src/db/rls/operator.sql`, `tests/rls/**`, docs | `docs/tasks/HYG-008.md` | Done (DEC-043 split): HYG-008a `480c49b` (CI 42174727148 attempt 1 failed on `hosts.spec.ts`, intermittent, owned by HYG-011; attempt 2 passed); HYG-008b `b8c9036` (ledger PASS, review APPROVE, CI 42233523542 green) |
| 4 | HYG-009 | R3 | Clinic write actions refuse a stale context (two tabs); `/staf/<id>` for Admin Pusat; Owner branch settings; context switch honours session revocation. Allowed: `src/app/(app)/**/actions.ts`, forms, `src/modules/org/**`, `drizzle/**` (settings branch rule), tests, docs | `docs/tasks/HYG-009.md` | Done: `74b3714`; pushed, CI 42369917032 green |
| 5 | HYG-010 | R2 | Isolation gate that can fail for cross-tenant writes; outbox negative; `/staf/[id]` not-found; browser runners exit non-zero; stale STATUS/ARCHITECTURE lines; DECISIONS supersedes marks. Allowed: `tests/isolation/**`, `tests/ui/**`, docs | `docs/tasks/HYG-010.md` | Done: `2549b53`; pushed, CI 42369917032 green |
| 6 | HYG-011 | R2 | Measured limits for timing-bound tests (the 5 s test timeout under load was raised to 30 s inside HYG-006, 2026-11-06; what remains: tests whose timing is the point); `hosts.spec.ts` keeps server output and takes a free port. Allowed: `tests/**`, docs | `docs/tasks/HYG-011.md` | Done: `5ec5b63`; pushed, CI 42369917032 green |
| 7 | — | — | Wave gate (CI order locally, image migration, restore drill), push, CI green | `STATUS.md` | Done: wave gate PASS on `5ec5b63`; pushed; CI 42369917032 green |
| 8 | HYG-013 | R3 | Dual-identity revoke (DEC-030 (1), DEC-044; owner 2026-11-07, before T-032): `vendor_dual_identity_clinic_revoke` (Owner only, under `staff_access`; the request kept with the revocation recorded; ends that account's clinic membership in this tenant at once; the vendor account untouched) and "Cabut" in Saya › Akses Vendor. Migration `drizzle/0052_*`; allowed: `drizzle/0052_*`, `drizzle/meta/_journal.json`, `src/modules/vendor/schema.ts`, `src/modules/vendor/staff/staff.ts`, `src/app/(app)/saya/akses-vendor/**`, `tests/vendor/dual-revoke.test.ts`, `tests/db/dual-revoke-drift.*`, `tests/rls/rls.test.ts`, `tests/rls/authority-clock.test.ts`, `tests/isolation/cases/akses-vendor.cases.ts`, `tests/ui/akses-vendor.spec.ts`, docs. Done when: Owner revokes an effective dual identity, the membership ends and its sessions are revoked, a new membership is refused, the vendor account stays active; non-Owner, the subject, another tenant and a second revoke are refused; drift 0051→0052 bounded; mutations caught; browser "Cabut" at 390/820/1180/1440 and 200 %; independent review | `docs/tasks/HYG-013.md` | Done: `07e4181`; pushed, CI 42390961918 green |
| 9 | HYG-014 | R3 | Go-live re-checks the processor agreement (PR-59, DEC-045; owner 2026-11-07, from the T-032 R4 review): `tenant_go_live_blockers` names `agreement:processor_agreement_signed` while the agreement is not open (revoked, replaced, expired). Migration `drizzle/0053_*`; allowed: `drizzle/0053_*`, `drizzle/meta/_journal.json`, `tests/vendor/checklist.test.ts`, `tests/db/agreement-go-live-drift.*`, docs. Done when: a regression (agreement revoked after onboarding, then go-live) fails on the unchanged code and passes after 0053, naming the blocker; drift 0052→0053 bounded; mutations caught; independent review | `docs/tasks/HYG-014.md` | Done: 3871484a; on main (T-032 8f77ce80) |
| 10 | HYG-015 | R2 | One error listener for every test database connection (owner 2026-11-11, "oke lanjut": before M3; DEC-069): `testPool`/`testClient` in `tests/rls/harness.ts` (pool, its clients while checked out, standalone clients); every raw `new pg.Pool`/`new pg.Client` in `tests/**` replaced; guard `tests/rls/pg-listener.test.ts` (TypeScript-AST scan + terminated-backend behaviour). Allowed: `tests/**`, docs. Done when: the guard is red on `f52b793` and green after; no raw construction left outside the harness and the frozen M1/M2 flow tests; mutations caught; full suite green; independent review | `docs/tasks/HYG-015.md` | Done: `fd197f0`; ledger PASS; CI 42960692892 green |
| 11 | HYG-016 | R3 | One clock read per operation and the setup-hook limit (owner 2026-11-13, option A "oke A rekomendasimu"; DEC-088): migration `0092_one_clock` re-creates `vendor_console_support_open`, `media_token_issue` and `stock_vial_open_do` with one `v_now` read after the locks (two reads broke a 600 s token on `media_tokens_check`, made a vial's use-by 24 h + 1 us, and flaked the 45-minute support check); `vitest.config.mts` hooks 300 s. Allowed: `drizzle/**`, `vitest.config.mts`, the three touched test files, `tests/db/one-clock-drift.*`, docs. Done when: the catalog check reads two clock calls at 0091 and one at 0092; exact SQL intervals; mutations caught; full suite green; independent review | `docs/tasks/HYG-016.md` | Done: 1f4302c5; on main (DEC-088) |
| 12 | HYG-017 | R2 | Test container durability and autovacuum (owner 2026-11-14, "oke ikuti rekomendasi", item 4): `compose.yaml` `postgres` service only runs with `fsync=off`, `synchronous_commit=off`, `full_page_writes=off`, `checkpoint_timeout=30min`, `max_wal_size=4GB`, `autovacuum_vacuum_cost_delay=0` (throwaway test databases; `postgres-backup`, CI and production untouched). Allowed: `compose.yaml`, docs. Done when: the six settings read back from the recreated container; `docker compose --profile backup config` changes only the `postgres` command; before/after measurement recorded; full suite green; independent review | `docs/tasks/HYG-017.md` | Done: `3fd09a4`; ledger PASS; CI 43565071441 green |
| 13 | HYG-018 | R1 | Time-of-day test fixtures (owner 2026-11-15, "lanjutkan pengerjaan sekarang", answering the T-085 escalation): the 14 test files' UTC `day()` helper becomes the Asia/Jakarta calendar date (`tests/support/dates.ts` `wibDay`), and `tests/cashier/deposits.test.ts` arrival slots never overlap near midnight (`arrivalSlot`); a unit test proves both at faked night times. Tests only. Allowed: `tests/**/*.test.ts` (the date helper and slot only), `tests/support/dates.ts`, docs | `docs/tasks/HYG-018.md` | Done: 89414b25; on main |
| 14 | HYG-020 | R1 | Consultation re-charge events asserted by type, not by position (Panel 2 supervisor directive 2026-11-16, owner-delegated, after main went red at `672d07f0`: CI 43779280032, `tests/cashier/consultation.test.ts:254`): both events are written in one transaction with equal occurred_at and same-millisecond uuid v7 ids, and TD-50 / DATA-59 define no order among them, so the test asserts exactly one `ConsultationFeeCharged` and one `ConsultationFeeRecharged` and each payload key set by its type. Tests only. Allowed: `tests/cashier/consultation.test.ts` (the assertion block only), docs | `docs/tasks/HYG-020.md` | Done: `75c0fbfb`; ledger PASS; CI 43821069115 green |
| 15 | HYG-021 | R1 | Deposits reschedule targets within the fixture branch's hours (Panel 2 supervisor approval 2026-11-17, owner-delegated; the HYG-018 review P3 follow-up): `quarter(72 h)` / `quarter(80 h)` ended after the fixture's 23:45 closing for now in 23:15:01–23:45:00 / 15:15:01–15:45:00 WIB and the writer refused them (`ERR_VERSION_CONFLICT: slot_taken`, reproduced at a fixed 23:30 target). `withinHours` moves the two reschedule targets back to the last start that ends by 23:45 on the same day; every original start and money assertion unchanged. Tests only. Allowed: `tests/support/dates.ts`, `tests/support/dates.test.ts`, `tests/cashier/deposits.test.ts` (two targets, one proof test, the import), docs | `docs/tasks/HYG-021.md` | Done: `a7b58358`; ledger PASS; CI 43930068483 green |
| 16 | HYG-022 | R2 | Next.js security patch 16.4.3 → 16.4.5 (Panel 2 supervisor decision 2026-11-17, owner-delegated): GHSA-mfr8-8qww-v76h (moderate; vulnerable >=16.3.0 <=16.4.4) made Next's build-time advisory gate stop every `next build` (T-100 close 2). `next` and its paired `eslint-config-next` pinned to 16.4.5 through the package manager; lockfile changes only in the next family. No other upgrade, no config change, the advisory gate left on. Allowed: `package.json`, `pnpm-lock.yaml`, docs | `docs/tasks/HYG-022.md` | Done: `bada9260`; ledger PASS; CI 43953656875 green |
| 17 | HYG-023 | R3 | A-12 VAT at delivery when delivery precedes payment (owner 2026-11-18, T-104 owner authorization: a separate hygiene task after T-104; Panel 2 one-pass decisions Q1–Q5 2026-11-18; DEC-116): `vat_line_deliver` recognises the delivered share's not-yet-recognised VAT (payment writer's rounding, monotone; PKP-at-issue lines with VAT; not while a manual discount is pending) with a `vat_events` row (cause `line_delivery`, effective no earlier than the cutover); called from `treatment_finish` (an addition delivered on an issued line), `invoice_issue` (an addition performed before billing, tax point `finished_at`) `consultation_invoice_issue` (the fee charged) and `discount_sync` (a deferred discount decided, Panel 2 S8); an approved void reverses it in `invoice_void_sync` (cause `line_void`, Panel 2 S7); each one drift-pinned marked block. Visit products handed before any invoice stay recognised at payment (no stored line key; stated limit). Allowed: `drizzle/**`, `tests/tax/vat-delivery.test.ts`, `tests/db/vat-delivery-drift.*`, `src/modules/accounting/schema.ts` (cause list), the Kewajiban label, the T-104 S2 assertion block, docs | `docs/tasks/HYG-023.md` | Done: `14c99035`; ledger PASS; Panel 2 boundary; CI 44369421813 green |

### Documentation maintenance (owner-authorised)

| ID | Risk | Scope and Allowed Paths | Done when |
|---|---|---|---|
| HYG-025 | R1 | Owner checkpoint of both panels and the integrated baseline (2026-11-23). Allowed: `TASKS.md` (this registration only), `STATUS.md`, `BUILD-LOG.md`, `ARCHITECTURE.md` | `pnpm docs:check`, Mermaid parse, map-to-tree invariants, and documentation-only boundary pass. No feature acceptance, activation or deployment. Done (2026-11-23, dc16fd46). |
| HYG-027 | R1 | Unified M8 checkpoint (owner 2026-11-24): ARCHITECTURE System Map (0132, HYG-NAV-1/2, T-117, HYG-026, T-119 evidence), BUILD-LOG, STATUS (open work and owner gates). Allowed: `TASKS.md` (this registration only), `STATUS.md`, `BUILD-LOG.md`, `ARCHITECTURE.md` | `pnpm docs:check`, Mermaid parse, map-to-tree invariants, documentation-only boundary; independent review. No feature acceptance, activation or deployment. Done (2026-11-24, 5bf05c15; CI 45323638379). |

### System audit fixes (owner-authorised 2026-12-01: "review keseluruhan sistem. fungsikan, dan sempurnakan … ui ux halaman per halaman … pastikan presisi")

The whole-system audit of 2026-12-01 (snapshot `0f4192f9`; 7 code lanes, 1 runtime lane, 13 visual lanes; 2,525 browser renders at 390/820/1180/1440 px and 200 % text) found 972 items. Evidence and the full finding list live outside the repository in the audit notes (`system-audit-20261201/`, `FINDINGS.tsv`). Work is split by risk: HYG-AUDIT-1 takes every item whose fix needs no money, auth, tenancy, migration or clinical-signing change; HYG-AUDIT-2 takes the R3 items after HYG-AUDIT-1 lands, each with an independent review; items that need an owner decision wait for it.

| ID | Risk | Scope and Allowed Paths | Done when |
|---|---|---|---|
| HYG-AUDIT-1 | R1 | UI, copy, navigation, wiring of existing readers, states, accessibility, design-system precision and documentation drift found by the audit (classes FIX-SAFE and VISUAL). No migration, no change under `src/auth/**`, `drizzle/**`, `src/db/**`, no new dependency, no new setting. Allowed: `src/app/**`, `src/components/**`, `src/styles/**`, `src/lib/format*`, `src/modules/settings/registry.ts`, `tests/ui/**`, `tests/settings/**`, `scripts/demo/**`, `docs/spec/**`, `DESIGN.md`, `design/**`, `TASKS.md`, `STATUS.md`, `DECISIONS.md`, `ARCHITECTURE.md`, `BUILD-LOG.md`, `README.md`, `deploy/staging/README.md`, `package.json` (scripts only) | typecheck, lint, `pnpm docs:check`, full `pnpm test` on PostgreSQL, `pnpm run build`; browser re-capture of every page as every role at 390/820/1180/1440 and 200 % text with 0 page errors, 0 horizontal overflow, 0 dead internal links and no regression against the audit capture; independent review of the diff Done (2026-12-03, 29b4d2bc; PR #1 CI 46998263462). Target-size baseline: HYG-AUDIT-60.. |
| HYG-AUDIT-2 | R3 | PR-13 (primary; each lane also cites its own PR): the audit's FIX-R3 items, one reviewed slice per lane after HYG-AUDIT-1, five parallel lanes each owning one reserved migration: **clinical** (TOTP-only signing of exams and letters, `exam_cautions` no-allergy rule DEC-139, D-23 vials; `drizzle/0144_audit_clinical.sql`), **public** (G-01 booking Origin/Fetch Metadata and Turnstile, G-07, G-31, G-32, G-33; `0145_audit_public.sql`), **vendor** (A-01 IP enforcement switch DEC-141, A-19 evidence, G-03 support banner, G-04 lifecycle requests, G-28 profile, G-30 invitation for an existing account, G-34; `0146_audit_vendor.sql`), **settings** (SET-47 consent validity, PKP form, stock disposal, roles, import executor path, DEC-140; `0147_audit_settings.sql`), **cashier** (Kasir wiring of additions, consultation fee, deposits, attribution, WhatsApp bill, keyed commission commands; `0148_audit_cashier.sql`), plus the integration hand-off (test inventories, isolation cases, G-23 vendor-host root redirect, G-30 sign-in return-to, docs). Paths named per lane in the lane briefs (outside the repository) | per lane: focused tests + `pnpm test:isolation`, browser evidence, independent R3 review; integration: typecheck, lint, `pnpm docs:check`, full `pnpm test`, `pnpm run build` Done (2026-12-02, e9337b37; migrations 0144–0148; PR #1 CI 46998263462). |
| HYG-AUDIT-3 | R3 | PR-38: SET-35 idle cutoff for non-FO sessions (found by HYG-AUDIT-2 settings). In the auth session gate that applies `IDLE_LOCK_MS` to `IDLE_LOCK_ROLES` (FO, fixed 120 s, IAM-7), add a branch for every other role: idle-lock when `now - last_activity > setting_value_at('SET-35', null, now())->>'batas_sesi'` minutes (default 15) the shortest over the account's clinics (DEC-142); then drop SET-35 from `NOT_ENFORCED` in `src/app/(app)/pengaturan/[grup]/page.tsx`. Allowed: `src/auth/**`, that page, `tests/auth/**`, `tests/settings/**` | `pnpm typecheck`; `vitest run tests/auth tests/settings`: a non-FO session idle past SET-35 locks, FO keeps 120 s, another tenant's SET-35 has no effect; independent R3 review Done (2026-12-02, run `RUN-20261202T113806Z-7494b9b3`). |
| HYG-AUDIT-4 | R3 | PR-56: lifecycle executor worker (G-04, found by HYG-AUDIT-2 vendor). No worker applies an approved suspension, reactivation or exit request; `applyLifecycleRequest` has no caller in `src/`, so an approval stays "Disetujui" and lapses after 30 days. A job on a `clinic_executor` pool (not the worker's `clinic_app` pool) lists `vendor_requests` of those kinds with state `approved` and `consumed_at is null` (a small executor reader), calls `applyLifecycleRequest`, and sends the owner notice (19 §3). Allowed: `src/workers/**`, `src/modules/vendor/lifecycle/**`, `drizzle/**` (one migration for the reader), `tests/vendor/**`, `tests/workers/**`, `tests/isolation/**` | an approved request is applied once (replay applies nothing), billing kinds are never applied, the owner notice names no clinical data; cross-tenant negative case for the job; independent R3 review Done (2026-12-02, run `RUN-20261202T113806Z-7494b9b3`). |
| HYG-012 | R3 | PR-57: remainder of DEC-042 / DEC-141 after the switch built in 0146: the emergency terminal command `pnpm vendor:allow-address` (server terminal, owner database role, adds one range to `vendor_ip_allowlist` while enforcement is on, logged in `vendor_actions`) and optional passkeys (WebAuthn) for vendor accounts, offered and recommended, never required. Allowed: `src/db/**` (the command), `src/auth/**` (passkeys), `drizzle/**`, `tests/vendor/**`, `tests/auth/**`, `deploy/staging/README.md` | the command refuses a range wider than /16 (IPv4) or /32 (IPv6) and logs every outcome; a passkey signs in on the vendor surface and TOTP still works; independent R3 review Decided (2026-12-04, `DEC-160`): deferred — enforcement of the vendor IP allowlist is off by default and passkeys are optional; queue the emergency `vendor:allow-address` command as the first step of switching enforcement on. The command has existed since `HYG-AUDIT-65` (migration `0179`, `DEC-184`); only the optional passkeys are still deferred. |
| HYG-AUDIT-5 | R2 | PR-85: idempotent "Simpan untuk Persetujuan" in Impor Pasien (HYG-AUDIT-2 settings review m4): a double submit or retry stages a second `validated` batch. Carry a per-form key, store it on the batch as a unique (tenant, key), return the existing batch on conflict. Allowed: `src/app/(app)/pasien/impor/**`, `src/modules/import/**`, `drizzle/**`, `tests/import/**` | the same key stages one batch; another key stages a new one; `vitest run tests/import` Done (2026-12-02, run `RUN-20261202T113806Z-7494b9b3`). |
| HYG-AUDIT-6 | R3 | PR-91: narrow `staff_read` and `role_requests_read` RLS to the manager's own branches (HYG-AUDIT-2 settings review m7; today only the Staf loader filters, marked `lazy:` in `src/modules/org/staff/page-data.ts`). Allowed: `drizzle/**`, `src/modules/org/**`, `tests/org/**`, `tests/rls/**`, `tests/isolation/**` | a manager reads no staff or role request of another branch through any reader; owner and Admin Pusat unchanged; independent R3 review Done (2026-12-02, run `RUN-20261202T113806Z-7494b9b3`). |
| HYG-AUDIT-7 | R3 | PR-46: goods receipts post no GL entry (pre-existing; found by the HYG-AUDIT-2 settings re-review): `StockReceived` has no rule in `ledger_post_event`, so GL `inventory` does not equal the stock valuation (`stock_costs.value`) and the DEC-118 / T-104 roll-forward cannot tie. Add the receipt rule (Dr inventory / Cr the payable or clearing account by receipt kind) keyed like `ledger_rule_stock`. Allowed: `drizzle/**`, `src/modules/accounting/**`, `tests/accounting/**`, `tests/inventory/**` | after receipts, consumption, waste and disposal, GL inventory equals the stock valuation per branch; a replayed event posts nothing; independent R3 review Done (2026-12-02, run `RUN-20261202T113806Z-7494b9b3`). |
| HYG-AUDIT-8 | R3 | PR-18: D-06 Resep panel on `/pemeriksaan/[visitId]` (19:91, UX-8 ▸ Resep) over the existing `createPrescription` / `addPrescriptionItem` / `removePrescriptionItem` / `signPrescription` / `getPrescription`, signed with the TOTP step-up (DEC-138 (1)); then restore the Siapkan hint that the doctor signs in Pemeriksaan. Allowed: `src/app/(app)/pemeriksaan/**`, `src/app/(app)/apotek/siapkan/page.tsx`, `tests/pharmacy/**`, `tests/ui/**`, `tests/isolation/**` | pharmacy suite; browser flow doctor → Resep → sign → `/apotek/siapkan` without "Resep belum ditandatangani"; cross-tenant case; independent R3 review Done (2026-12-02, run `RUN-20261202T113806Z-7494b9b3`). |
| HYG-AUDIT-9 | R3 | PR-10: D-07 Foto & Bandingkan on `/pemeriksaan/[visitId]` and the Foto step of `/pendampingan/[visitId]` (C-31): one upload / viewer / compare panel over `src/modules/clinical/media/*` and the token-redeeming route named in `docs/tasks/T-055.md`. Allowed: `src/app/(app)/pemeriksaan/**`, `src/app/(app)/pendampingan/**`, `src/app/api/**` (the media route), `tests/clinical/**`, `tests/ui/**`, `tests/isolation/**` | scenario 02:305 in the browser; another tenant's media id is not found; independent R3 review Done (2026-12-04, superseded by HYG-AUDIT-43, 42dd7523; tests/ui/foto.spec.ts). |
| HYG-AUDIT-10 | R3 | PR-64: G-29 public hero photo and logo: a public-media store on configured object storage (ARCH-9), an upload in `/situs` (type and size check, EXIF strip, content-hash name, audit events of `10`; SVG logos sanitised) and a read route under the booking prefix. Allowed: `src/app/(app)/situs/**`, `src/app/api/v1/public/**`, `src/modules/public-site/**`, `drizzle/**`, `tests/public/**`, `tests/isolation/**` | a 400 KB JPEG with EXIF uploads, publishes and is served 200 `image/jpeg` without EXIF on the booking host; another tenant's path is not found; independent R3 review Done (2026-12-04, wave 18, migration 0173, `DEC-166`): hero photo and logo upload on Situs, served at `/media/public/<slug>/<sha256>.<ext>` from the database or the configured object store. |
| HYG-AUDIT-11 | R3 | PR-87: G-11 `/vendor/tenant` list columns (monthly fee, go-live date, payment status, health) and a status filter: extend `vendor_console_tenants` (new migration). Allowed: `drizzle/**`, `src/app/vendor/tenant/**`, `tests/vendor/**`, `tests/rls/vendor-authority.test.ts` | `tests/vendor/tenants.test.ts` reader shape; entry-point inventory updated; browser at 1280; independent R3 review Done (2026-12-02, run `RUN-20261202T113806Z-7494b9b3`). |
| HYG-AUDIT-12 | R3 | PR-62: G-35 `/vendor/integrasi` WABA quality and messaging limit per tenant and a per-branch breakdown: extend `vendor_console_integrations` (new migration). Allowed: `drizzle/**`, `src/app/vendor/integrasi/**`, `tests/vendor/**` | reader test with one number `yellow` reports `yellow` for the tenant and names its branch; independent R3 review Done (2026-12-02, run `RUN-20261202T113806Z-7494b9b3`). |
| HYG-AUDIT-13 | R3 |Allowed after the answer: `src/app/(app)/pemeriksaan/**`, `src/modules/clinical/records/**`, `tests/clinical/**` | owner answer recorded in `DECISIONS.md`; if a step-up is chosen, a correction without a fresh step-up is refused; independent R3 review Done (2026-12-02, owner "setuju", DEC-145; run `RUN-20261202T113806Z-7494b9b3`). |
| HYG-AUDIT-14 | R1 | PR-65: owner action at release: published public legal pages still carry the old placeholder text (`privasi@klinik.local`, "Platform Clinic Dashboard") until the next publish (HYG-AUDIT-2 public, G-32); each tenant republishes after filling the clinic email, and the release runbook names the step. Allowed: `RELEASE.md`, `deploy/staging/README.md` | every published snapshot on staging is republished and contains no placeholder text (`curl` the legal pages) Owner action at release (RELEASE.md runbook): each tenant republishes its site once so the legal pages carry its own contact. |
| HYG-AUDIT-15 | R3 | PR-13: the allergy caution shows only the most recent allergy fact (`exam_cautions` `DISTINCT ON (f.kind)`, since 0070; DEC-139 limit, final HYG-AUDIT-2 review m1); show every un-cleared allergy of the merge cluster, still excluding `NO_ALLERGY`. Allowed: `drizzle/**` (one new migration), `src/modules/clinical/**`, `tests/clinical/**` | two allergies recorded as separate facts on two visits both show on the sheet, nurse, pharmacist and queue cautions; a doctor's clearing of one leaves the other; independent R3 review Done (2026-12-02, run `RUN-20261202T104817Z-76bd4416`). |
| HYG-AUDIT-16 | R1 | NFR-4: DEC-138 (9) 44 px controls on coarse pointers. No `@media (pointer: coarse)` rule exists yet (HYG-AUDIT-2 browser evidence round 2), so a 820 px touch tablet still gets 36 px controls. Add one rule in the shared form/button primitives and the global stylesheet; 36 px stays for fine pointers. Allowed: `src/components/ui/**`, `src/app/globals.css`, `DESIGN.md`, `tests/ui/**` | a capture at 820 with touch emulation measures no interactive control under 44 px on the clinic pages; mouse emulation keeps 36 px Done (2026-12-02, run `RUN-20261202T104817Z-76bd4416`). |
| HYG-AUDIT-17 | R1 | PR-24: browser evidence gaps left by HYG-AUDIT-2: `tests/ui/kasir.spec.ts` has no BC attribution flow (E1-17), and `/kasir/paket-saldo/<id>` can still show "Pesan Sesi" as a second prominent button. Allowed: `tests/ui/kasir.spec.ts`, `src/app/(app)/kasir/paket-saldo/**` | the kasir spec attributes a package sale to a BC and corrects it at 390/1440; the paket-saldo page shows one prominent button in every state Done (2026-12-02, run `RUN-20261202T104817Z-76bd4416`). |
| HYG-AUDIT-18 | R3 | IAM-8 / PR-91: owner question, then build if chosen: 0151 narrows `staff_read` and `role_requests_read` to own branches for the facility head as well as the manager (W4-org "Needs owner"); 07:39 and 19:153 do not say "own branch" for the facility head, and narrowing shows "Staf" instead of names when the facility head reviews a tenant-wide service. Waits for the owner's answer. Allowed after the answer: `drizzle/**` (new migration), `tests/org/**`, `tests/isolation/**`, `DECISIONS.md` | owner answer recorded in `DECISIONS.md`; if tenant-wide is chosen, a facility head reads another branch's staff and a manager still does not (`tests/org/staff-rls.test.ts`); independent R3 review Done (2026-12-02, owner "setuju", DEC-145; run `RUN-20261202T113806Z-7494b9b3`). (narrowing chosen, DEC-145 (1): FH reads only own-branch and Level 2 staff, `tests/org/staff-rls.test.ts`). |
| HYG-AUDIT-19 | R2 | PR-38 / B-24: owner question (DEC-140 (2)): show SET-41 in Pengaturan with only `cicilan_maks` editable (its back-dated-invoice part stays hidden until built), or confirm it stays hidden. Waits for the owner's answer. Allowed after the answer: `src/modules/settings/**`, `src/app/(app)/pengaturan/**`, `tests/settings/**`, `docs/spec/19-NAVIGATION-PAGE-CATALOGUE.md`, `DECISIONS.md` | owner answer recorded in `DECISIONS.md` (DEC-140 confirmed or amended); if shown, the owner changes `cicilan_maks` and the schedule writer reads the new cap; `mundur` is not editable Done (2026-12-02, owner "setuju", DEC-145; run `RUN-20261202T113806Z-7494b9b3`). |
| HYG-AUDIT-20 | R3 | PR-46: owner / accountant question (DEC-143 (2), A-02): a manual receipt without a supplier (Terima Stok, reason `penerimaan`) credits GRNI that no supplier invoice can clear. Option (a) require a supplier on every manual receipt, with a built-in "Pembelian Tunai" supplier for cash buys; (b) keep GRNI and clear it by manual journal; (c) a dedicated clearing account (CoA row + one-line rule change). Waits for the answer. Allowed after the answer: `drizzle/**` (new migration), `src/app/(app)/stok/**`, `src/modules/inventory/**`, `tests/accounting/**`, `tests/inventory/**`, `DECISIONS.md` | answer recorded in `DECISIONS.md`; if (a), a supplier-less manual receipt is refused and a "Pembelian Tunai" receipt clears through its invoice; GRNI ties to the uninvoiced sub-ledger; independent R3 review Partly done 2026-12-02 (DEC-145 (4)): Terima Stok requires a supplier on screen; open: SQL refusal of a supplier-less receipt (DEC-145 review M2), "Pembelian Tunai" invoice+payment in one transaction (payment command is finance-only), when `stok_awal` is allowed (M1, owner + accountant). Done (2026-12-04, wave 18, migration 0171, `DEC-161`): a supplier-less `penerimaan` is refused in SQL; cash buys clear through an ordinary supplier row. |
| HYG-AUDIT-21 | R3 | PR-46: `StockAdjusted` (stock-count variance, 0077/0078) has no GL rule and the CoA has no count-variance account (W4-ledger review F7), so after a count with a variance GL inventory differs from the valuation. Needs A-02 for the account. Allowed: `drizzle/**` (new migration), `docs/spec/11-BILLING-PAYMENTS.md`, `tests/accounting/**`, `DECISIONS.md` | after a count variance GL inventory equals the stock valuation per branch; a replayed event posts nothing; independent R3 review Done (2026-12-04, wave 18, migration 0171, `DEC-162`): stock-count variance posts once per count to the waste account at moving-average cost, with a guarded backfill. |
| HYG-AUDIT-22 | R3 | PR-44: button and action sweep P1 fixes (static sweep of 597 actions, 2026-12-02, evidence outside the repository): Kirim ke Kasir on the exam sheet, late-correction approval shows the correction, Bahan Tambahan issue and cancel, apotek issue control, special-item marking, patient edit and medical-record copy, Tukar Sesi, payables reversal, clinic-cause appointment cancel, stale idempotency keys (ekspor, DSR, consent text, promo), Admin Pusat role choices, booking step-3 feedback, report download, post-visit survey. Five parallel lanes, each independently reviewed. Allowed: `src/**`, `drizzle/0156_*`–`0160_*`, `tests/**`, `docs/**` | every P1 of the sweep is wired and covered by a test or listed with its blocker; typecheck, lint, docs:check, build and full pnpm test pass Done (2026-12-03, run `RUN-20261202T180948Z-b57cff3d`): 5 lanes plus the integration hand-off (allow-list, isolation cases, Permintaan Tukar Sesi decision, DEC-146–DEC-149); build, full `pnpm test` and browser evidence are the lead's gate before commit. |
| HYG-AUDIT-23 | R3 | PR-7: owner question (DEC-149 gap, HYG-AUDIT-22 clinical review F2/Q2): should check-in record an explicit "tanpa BC" marker (for example `visits.intake = 'not_needed'` set by FO, or a BC assignment at check-in) that the doctor's Kirim ke Kasir path requires? Today a BC who has not opened the intake yet cannot be told apart from a visit without a BC, and the commission attribution is repaired by hand. Waits for the owner's answer. Allowed after the answer: `drizzle/**`, `src/app/(app)/hari-ini/**`, `src/app/(app)/pemeriksaan/**`, `tests/clinical/**`, `tests/isolation/**` | owner answer recorded in `DECISIONS.md`; if a marker is chosen, a doctor confirm on a visit without the marker is refused and a BC-guided visit keeps its attribution; independent R3 review Decided (2026-12-04, `DEC-160`): no "tanpa BC" marker; a missed attribution is repaired through `attribution_correction` (HYG-AUDIT-44 path). Reopen on the first pilot dispute. |
| HYG-AUDIT-24 | R3 | PR-51 / IAM-6: owner question (HYG-AUDIT-22 clinical, Needs owner): break-glass access to a clinical record outside the branch (IAM-6 is still a Proposal). Smallest design: a definer `break_glass_request(visit, reason ≥ 15)` granting 60 minutes of read, audited (`break_glass`), a facility-head notification, and the exam-sheet loader accepting an active grant instead of mapping the refusal to not-found. Waits for the owner's answer. Allowed after the answer: `drizzle/**`, `src/app/(app)/pemeriksaan/**`, `src/modules/clinical/**`, `tests/clinical/**`, `tests/isolation/**` | owner answer recorded in `DECISIONS.md`; if built, a grant expires after 60 min, every use is audited, another tenant's record is never reachable; independent R3 review Decided (2026-12-04, `DEC-160`): not in Release 1 — Permenkes 24/2022 requires access control and audit, not break-glass; IAM-6 stays a Proposal. |
| HYG-AUDIT-25 | R2 | PR-18: owner question (HYG-AUDIT-22 materials, Needs owner): (a) removing a special-item mark: `pharmacy_special_items` is insert-only, so a wrongly listed item cannot be un-listed; smallest design `special_item_retire(catalog_item, reason)` by the pharmacist with facility-head approval, append-only; (b) whether PR-18's special-item exclusion also covers treatment materials (`material_request_create`, `material_issue`, `material_consume` never check the special list). Waits for the owner's answer. Allowed after the answer: `drizzle/**`, `src/app/(app)/stok/**`, `src/modules/pharmacy/**`, `src/modules/inventory/**`, `tests/inventory/**`, `tests/pharmacy/**`, `tests/isolation/**` | owner answer recorded in `DECISIONS.md`; if built, a retired mark keeps its history and the special list reads only live marks; tests and isolation cases pass Done (2026-12-05, wave 19, migration 0175, `DEC-171`/`DEC-172`): special items refused on room request and issue lines; the pharmacist retires a wrong mark with a reason. Paths widened at integration (2026-12-05, integrator under the owner's delegation): `src/app/(app)/ruang/actions.ts`, `src/app/(app)/apotek/actions.ts`, `tests/treatment/**`, `tests/rls/**`, `tests/ui/stok.spec.ts`, `tests/ui/ruang.spec.ts`. |
| HYG-AUDIT-26 | R2 | PR-14: owner question (HYG-AUDIT-22 materials review Q2): should only the requester (and the pharmacist) cancel an open room material request? Today any doctor, nurse or therapist of the branch may. Smallest change: one guard in `material_request_cancel` (`ERR_FORBIDDEN: not the requester` unless pharmacist). Waits for the owner's answer. Allowed after the answer: `drizzle/**`, `src/app/(app)/ruang/**`, `tests/inventory/**` | owner answer recorded in `DECISIONS.md`; if chosen, a second nurse is refused and the requester and pharmacist succeed Decided (2026-12-04, `DEC-160`): keep — cancelling an unissued request has no stock effect and is audited. |
| HYG-AUDIT-27 | R2 | PR-5: owner question (HYG-AUDIT-22 patient review F4): Ubah Data now follows the 07 ● "Patient identity" roles, which include the **doctor**; confirm that a doctor may edit patient demographics, or narrow `patient_update` and `PATIENT_EDITORS`. Waits for the owner's answer. Allowed after the answer: `drizzle/**`, `src/modules/patients/**`, `src/app/(app)/pasien/**`, `tests/patients/**` | owner answer recorded in `DECISIONS.md`; the role list in SQL, UI and tests match it Decided (2026-12-04, `DEC-160`): keep the doctor on Ubah Data (07 ● Patient identity; every edit is a revision with a reason; the NIK path excludes the doctor). |
| HYG-AUDIT-28 | R3 | PR-5 / PR-85: patient record follow-ups not built in HYG-AUDIT-22 (patient lane, Needs owner): completing the identity number of `online_pending` / `opening_import` / `newborn_via_guardian` patients through `patient_update` (sealed number, duplicate bidx refused with a link to Gabung), guardian edits, and a revision history viewer (definer reader of `patient_revisions` for records officer, facility head and owner: field names, editor, time). Allowed: `drizzle/**`, `src/modules/patients/**`, `src/app/(app)/pasien/**`, `tests/patients/**`, `tests/isolation/**` | a duplicate identity is refused, history shows field names only, another tenant's revisions are never read; independent R3 review Done (2026-12-04, wave 18, migration 0172, `DEC-163`/`DEC-164`): patients registered without a NIK gain one through "Lengkapi NIK"; revision viewer and guardian edits deferred. |
| HYG-AUDIT-29 | R1 | PR-49: clinical lead and owner confirmation for Salinan Rekam Medis (DEC-147 pending): FO removed from the copy roles; stopped treatments listed on the patient copy; 17:235 to add the facility head. Allowed after the answer: `docs/spec/17-UX-FLOWS-SCREEN-CONTRACTS.md`, `DECISIONS.md`; a revert of FO touches `drizzle/**`, `src/app/(app)/pasien/**`, `tests/clinical/records.test.ts` | answers recorded in `DECISIONS.md` (DEC-147 status updated); 17 amended; `pnpm docs:check` | Done (2026-12-03, owner, `DEC-147` Accepted: doctor, records officer or facility head produce the copy; front office removed; state recorded 2026-12-07). |
| HYG-AUDIT-30 | R2 | PR-95: owner question (HYG-AUDIT-22 admin, Needs owner): DEC-138 (7) says Owner and Finance download reports, but the nav rows give Laporan Operasional (manager), Stok (pharmacist, purchasing, auditor) and Marketing (marketing, CS) to neither, so those three have no Unduh. Either add owner/finance to those rows (07 Dashboards per KPI) or accept that they cannot be downloaded. Waits for the owner's answer. Allowed after the answer: `src/components/shell/nav.ts`, `src/app/(app)/laporan/**`, `docs/spec/19-NAVIGATION-PAGE-CATALOGUE.md`, `tests/reporting/**` | owner answer recorded in `DECISIONS.md`; Unduh appears exactly where the role can open the report Done (2026-12-04, wave 18, `DEC-165`): Owner opens and downloads every Laporan; Finance also Laporan Stok. |
| HYG-AUDIT-31 | R3 | PR-6 / PR-70: live WhatsApp OTP sender for public booking and aftercare (HYG-AUDIT-22 admin, Needs owner; depends on a Meta / vendor account). Smallest design: an `OtpSenderPort` with a Meta authentication-template adapter (ids-only outbox, code built at send time), a readable mock outbox for synthetic numbers on staging, Turnstile live with it (DEC-138 (5)). No live call without owner approval. Allowed: `src/modules/messaging/**`, `src/app/api/v1/public/**`, `src/workers/**`, `drizzle/**`, `tests/public/**`, `tests/messaging/**`, `tests/isolation/**` | mock adapter and replay fixtures (duplicate, late, bad signature) pass; no clinical content in the message; owner approval recorded before any sandbox call Owner action (RELEASE gate 3); the Meta adapter is prepared behind configuration in wave 18 (`HYG-AUDIT-31` prep). |
| HYG-AUDIT-32 | R2 | PR-78: owner question (HYG-AUDIT-22 admin, Needs owner; 19:170): (a) Google review link after a good score: a keyed `survey_review_request(survey)` once per `review_eligible` survey queuing a utility template with the tenant's Google review URL (a new setting: PR-38 is closed, so a decision is needed) and a WhatsApp care-message consent check; (b) recorded review replies: a `review_replies` table (insert-only, no clinical content) and `review_reply_record` for marketing and the manager; the owner decides the source (manual entry or the Google Business API). Waits for the owner's answer. Allowed after the answer: `drizzle/**`, `src/modules/crm/**`, `src/app/(app)/lead/**`, `src/modules/settings/registry.ts`, `tests/crm/**`, `tests/isolation/**` | owner answers recorded in `DECISIONS.md`; one request per survey, consent respected, replies carry no clinical content Decided (2026-12-04, `DEC-160`): (b) closed by DEC-156 (7); (a) deferred until live WhatsApp (RELEASE gate 3). |
| HYG-AUDIT-33 | R3 | PR-63 / IAM-11: owner question (HYG-AUDIT-22 admin, Not done): removing a Level 2 role by request for Admin Pusat (`staff_role_remove` refuses Admin Pusat on Level 2 roles; `role_request_decide` supports only `change = 'grant'`). Smallest design: `role_request` with `change = 'revoke'` and a decide branch. Waits for the owner's confirmation that it is in Release 1. Allowed after the answer: `drizzle/**`, `src/modules/org/**`, `src/app/(app)/staf/**`, `tests/org/**`, `tests/isolation/**` | owner answer recorded in `DECISIONS.md`; if built, the Owner decides the revoke request and the requester never decides; independent R3 review Decided (2026-12-04, `DEC-160`): not in Release 1 — Admin Pusat is a chain role Undang no longer offers (DEC-156 (1)); the owner removes roles directly. |
| HYG-AUDIT-34 | R1 | PR-10: Patient 360 — fill the placeholder tabs of `/pasien/[id]` (Kunjungan, Rekam Medis summary, Paket & Saldo, Tagihan, Komunikasi) from readers that already exist, each tab gated by the 07 role cells (NEEDS-REVIEW #3). Allowed: `src/app/(app)/pasien/**`, `tests/patients/**`, `tests/ui/**` | every tab shows real data or a truthful empty state for each role at 390/1440; no tab shows data a role may not read Done (2026-12-03, run `RUN-20261202T213150Z-df7ceff8`): `pasien/[id]/tabs.ts` tabs from existing readers with the merge cluster (PR-85), signed-only Resep, contact masking; `tests/patients/profile-tabs.test.ts` incl. the cross-branch merged duplicate (no branch-2 row reaches a branch-1-only role); browser `tests/ui/pasien-360.spec.ts` at 390/1440 (Q6-HANDOFF report). Browser evidence at 820/1180 and 200 % text added by `HYG-AUDIT-39` (REVIEW-Q6-final M2). |
| HYG-AUDIT-35 | R3 | PR-24: manual QRIS tender (`qris_manual`) at Kasir with a reference number and a shift-close line, without a gateway (NEEDS-REVIEW #5). Allowed: `src/app/(app)/kasir/**`, `src/modules/cashier/**`, `drizzle/0161_qris_manual.sql`, `tests/cashier/**` | a QRIS-manual payment settles the invoice, posts like a non-cash tender, appears on the shift close, is idempotent, and is refused across tenants Done (2026-12-03, run `RUN-20261202T213150Z-df7ceff8`): migration 0161, `tests/cashier/qris-manual.test.ts`, the tender-list readers (Keuangan K1, Hari Ini tenders, labels), the isolation attempt, spec 11 BILL-17/BILL-29 and `DEC-150`; independent review REVIEW-Q6-qris F1–F7 closed; kasir browser spec pays by QRIS Manual and the struk shows the reference. MDR and the separate switch: `HYG-AUDIT-37`. Scope extension (owner-approved 2026-12-03 with the wave 7 plan; REVIEW-Q6-final M1; recorded under `HYG-AUDIT-39`): the tender-list readers outside the Allowed paths, `src/app/(app)/keuangan/ringkasan/**`, `keuangan/kewajiban/labels.ts`, `keuangan/mutasi/labels.ts`, `hari-ini/ringkasan/model.ts`, `laporan/_components/load.ts`, `pengaturan/[grup]/page.tsx`, `src/modules/reporting/reports/calculators.ts`, `docs/spec/11` (now `clinic-dashboard-docs`), `tests/payments/**`, `tests/reporting/**`, `tests/isolation/**`. |
| HYG-AUDIT-36 | R1 | PR-24 / DR-3: 58/80 mm receipt print CSS for `/kasir/struk/[id]`, and a paper downtime SOP with printable forms (registration, consent, treatment note, payment) under `docs/ops/` (moved to `clinic-dashboard-docs` `ops/` by the 2026-12-03 port) for DR-3 until back-entry exists (NEEDS-REVIEW #7, #10). Allowed: `src/app/(app)/kasir/struk/**`, `src/app/globals.css`, `docs/ops/**`, `tests/ui/**` | print preview at 58 and 80 mm fits without clipping; the SOP and forms print on A4 Done (2026-12-03, run `RUN-20261202T213150Z-df7ceff8`): receipt print CSS on `data-print="struk"`, `?lebar=58|80` hook and "Cetak di Printer Struk" on `/kasir/struk/[id]`; `tests/ui/struk-print.spec.ts` at 58/80/A4 against the real app; `docs/ops/DR-3-downtime-sop.md` and forms (Draf). Approval and drill: `HYG-AUDIT-38`. |
| HYG-AUDIT-37 | R3 | PR-24: owner question (HYG-AUDIT-35, `DEC-150`): QRIS MDR fees are not modelled. Spec 11 books merchant fees only at gateway settlement (`GatewaySettlementReceived`: Dr Bank + Merchant fee expense / Cr Kliring gateway), which is not built for any tender, so Kliring gateway accumulates EDC and manual QRIS. Smallest design: a Finance "Setoran QRIS/EDC" entry per settlement date (gross, net, fee) posting the spec-11 entry. Also to answer: (b) a separate SET-14 switch for manual QRIS (a PR-38 decision for a new `metode` value); (c) manual QRIS for Isi Saldo, booking DP and receivable collection. Waits for the owner's answer. Allowed after the answer: `drizzle/**`, `src/app/(app)/keuangan/**`, `src/app/(app)/kasir/**`, `src/modules/accounting/**`, `src/modules/cashier/**`, `tests/accounting/**`, `tests/cashier/**`, `tests/isolation/**` | owner answer recorded in `DECISIONS.md`; if built, a settlement clears Kliring gateway to Bank with the fee as an expense, integer rupiah, idempotent, refused across tenants Done (2026-12-05, wave 19, migration 0174, `DEC-169`/`DEC-170`): finance "Setoran QRIS/EDC" clears Kliring gateway and books the MDR as the clinic's expense; a bank reference is unique per tenant. Paths widened at integration (2026-12-05, integrator under the owner's delegation): `tests/rls/**`, `tests/ui/setoran.spec.ts`, `src/app/(app)/audit/labels.ts`. |
| HYG-AUDIT-38 | R2 | DR-3: owner action (HYG-AUDIT-36): approve the paper downtime SOP `ops/DR-3-downtime-sop.md` in `clinic-dashboard-docs` (was `docs/ops/`) and its forms (clinical lead and responsible pharmacist; every *(usulan)* value: 15 min trigger, 2 h owner notice, safe-care limits, payment methods during downtime, no clinical photos, 6-month drill), add the pharmacist-owned prescription and dispensing paper forms, decide the daily printed allergy and medication list, and run a witnessed drill before the first real patient. Allowed: `docs/ops/**` | the SOP is marked approved with the approvers and date; a drill record (date, branch, participants, findings) is in `docs/ops/`; open findings become tasks Owner action: added as a RELEASE.md gate (clinical lead + responsible pharmacist sign DR-3 and run one witnessed drill). |
| HYG-AUDIT-39 | R3 | PR-19: audit follow-up wave 7 (owner "lanjutkan", 2026-12-03): button-sweep P2 items of the kasir / money area (confirm steps on irreversible money actions, unknown-outcome key replay in piutang / keuangan / kasir tutup, role guards matched to 07, `interruptedToBalance` and `cancelInstalmentSchedule` wired, copy that pointed at missing buttons), the commission batch CSV as the monthly PPh 21 input (period column, NEEDS-REVIEW L9), ICD-10 free code entry beside the short picker (NEEDS-REVIEW L4), and the REVIEW-Q6-final M1/M2 records for `HYG-AUDIT-34`/`-35`. Allowed: `src/app/(app)/{kasir,piutang,keuangan,komisi,pemeriksaan}/**`, `src/modules/{cashier,packages,commission,payments,accounting,expenses,balance}/**`, `drizzle/0162_sweep_kasir_p2.sql`, `drizzle/meta/_journal.json`, `tests/{cashier,packages,commission,accounting,expenses,balance,payments,clinical,isolation,rls}/**`, `tests/ui/{kasir,paket-saldo,pasien-360,pemeriksaan,piutang,biaya,komisi}.spec.ts`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each built item has a focused test (keys replay on unknown outcome, guards refuse the roles 07 does not grant, cross-tenant refusal); ICD-10 parser test; `pasien-360.spec.ts` passes at 390/820/1180/1440 and 200 % text; independent review recorded; full checks green Done (2026-12-04, wave 7, e7bc4631; RUN-20261203T153921Z-e4c95733; REVIEW-W7-final). |
| HYG-AUDIT-40 | R1 | PR-10: deferred (owner, 2026-12-03: KlinikMu serves beauty clinics in the Natasha / ZAP mould, not hospitals): no full ICD-10 table. The exam form keeps a 23-code aesthetic-dermatology short list plus free entry of any well-formed code (HYG-AUDIT-39), which covers the diagnoses these clinics record and what a SATUSEHAT Condition needs (code only). Gap: a free-typed code is checked for format only, so a well-formed code that is not in WHO ICD-10 (e.g. an ICD-10-CM-only code) is refused by SATUSEHAT at send, not at entry. Reopen if SATUSEHAT sandbox acceptance (T-102) refuses a short-list or free-typed code, or a tenant asks for searchable names; then source a licensed table (18 §Terminology register) rather than copying one into this public repository. Allowed after reopening: `drizzle/**`, `src/app/(app)/pemeriksaan/**`, `src/modules/clinical/**`, `tests/clinical/**` | reopened by the owner or by a T-102 sandbox refusal Deferred (2026-12-03, owner); reopen trigger: a T-102 sandbox refusal. |
| HYG-AUDIT-41 | R3 | PR-23: owner question (HYG-AUDIT-39 kasir lane, button-sweep P2 role-mismatch): `commission_batch_open` / `commission_batch_submit` admit the manager (`commission_batch_actor(ARRAY['finance','manager'])`, 0102; approval rule `commission_batch` requesters `{finance,manager}`, 0022) and 07 gives Manager ◐ on commission batches, while 17 UX-16 and 19 "Rekap Komisi & Batch" name only Owner and finance and the batch reader refuses a manager, so a manager can open a batch the screen never shows. Choose (a) the manager may open and submit: expose `/komisi` batches to the manager; or (b) finance only: drop `'manager'` from both guards and the 0022 requester row in a new migration and update `tests/commission/commission.test.ts` (MGR `openBatch`). Allowed after the answer: `drizzle/**`, `src/app/(app)/komisi/**`, `src/modules/commission/**`, `tests/commission/**`, `src/components/shell/nav.ts` | the chosen rule holds in SQL, nav and page, with a refusal test for the excluded role. Decided (2026-12-04, owner delegated open decisions to the recommendation; `DEC-152`): (b) finance only; built under `HYG-AUDIT-42`. |
| HYG-AUDIT-42 | R3 | PR-19: audit follow-up wave 8 (owner goal 2026-12-04: work the beauty-clinic priorities in stages): button-sweep P2 items of the klinis area that remain on `main` (Permintaan cancel confirm, decider copy from `can_decide`, consent link only for doctor/nurse; Pendampingan "Konfirmasi & Kirim ke Kasir" confirm step; SATUSEHAT link label; guiding BC control in Pendampingan; open-vial waste from Ruang), `HYG-AUDIT-41` option (b), and the Kasir Buat Tagihan 390 px @200 % overflow. Allowed: `src/app/(app)/{permintaan,pendampingan,satusehat,ruang,kasir,komisi}/**`, `src/modules/{commission,inventory,clinical}/**`, `drizzle/0163_sweep_klinis_p2.sql`, `drizzle/meta/_journal.json`, `tests/{commission,inventory,clinical,klinis,isolation,rls,db,contracts}/**`, `tests/ui/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md`, `DECISIONS.md` | each built item has a focused test (confirm before an irreversible action, guards refuse roles 07 does not grant, cross-tenant refusal for new actions); manager refused on `commission_batch_open`/`submit`; browser evidence at 390/820/1180/1440 and 200 % text for the changed screens; independent review recorded; full checks green Done (2026-12-04, wave 8, 9af38903; RUN-20261203T194944Z-77f31598). |
| HYG-AUDIT-43 | R3 | PR-32: clinical photos at the beauty-clinic minimum (owner goal 2026-12-04; clinical media backend from T-055 had no UI): Foto & Bandingkan on the doctor sheet, BC capture in Pendampingan, Profil Pasien "Foto & Dokumen"; photo route `/pasien/foto/[mediaId]` issuing and redeeming a 60 s token per load (no token in HTML, so lazy images never meet an expired link); browser re-encode to WebP (JPEG fallback when the canvas cannot encode WebP) with EXIF orientation applied and no EXIF/GPS stored, plus a 480 px browser thumbnail; `clinical_photo` consent enforced in `media_add`; compare with plain reasons, never a score; remove with reason and confirm (`DEC-153`, migration `0164`). Allowed: `src/app/(app)/{pemeriksaan,pendampingan,pasien}/**`, `src/modules/clinical/media/**`, `src/modules/clinical/schema.ts`, `src/proxy.ts`, `drizzle/0164_media_webp.sql`, `drizzle/meta/_journal.json`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md`, `DECISIONS.md` | photo upload is refused without consent in SQL; foreign tenant / other branch / other staff token / removed media → 404; WebP sniffing tests; thumbnails served and audited; browser evidence `tests/ui/foto.spec.ts` at 390/820/1180/1440 and 200 % text (stored bytes carry no Exif; lazy grid with width/height); independent review recorded; full checks green Done (2026-12-04, wave 9, 42dd7523; tests/ui/foto.spec.ts). |
| HYG-AUDIT-44 | R3 | PR-23: guiding BC replacement (HYG-AUDIT-42 lane finding). `guiding_bc_assign` replacing an active BC opens an `attribution_correction` approval whose requesters are `{fo_cashier,manager,finance}` (0022), so a BC cannot ask to take over a plan, and no FO/manager screen hosts the replacement. Decided (2026-12-04, owner delegated open decisions to the recommendation): keep the requester set (widening it to `bc` would also let BCs request sale-attribution corrections, a commission-money path); the BC sees the current guiding BC and asks the manager; the manager replaces it from a host on the patient's active plan with a required reason, through the existing approval. Build when a pilot clinic reports a disputed guiding BC. Allowed: `src/app/(app)/{pendampingan,pasien}/**`, `src/modules/commission/**`, `tests/commission/**` | manager replaces with a reason, the approval decides, BC/FO/doctor refused, cross-tenant refused | Done (2026-12-07, wave 30, migration 0182, `DEC-215`): manager-only `guiding_bc_replace` (reason 3–500, an active guiding BC, a current BC of the branch, one pending request) delegates to `guiding_bc_assign`, so the `attribution_correction` approval decides (never the requester; a replay applies nothing); `guiding_bc_manage_plans` feeds Profil Pasien › BC Pendamping; the Pendampingan card tells the BC to ask the manager. BC, FO/cashier, doctor, owner and finance refused at this host (FO/cashier keeps its command-level right, DEC-099 (2)); another tenant's and branch's manager refused. |
| HYG-AUDIT-45 | R3 | PR-18: leftover open vials in a room depot (HYG-AUDIT-42 lane finding: `material_waste` only wastes the unconsumed part of an issued request, while `treatment_get.open_vials` lists leftovers per batch and room depot that belong to no request; REVIEW-W8-final: Stok ▸ Pemusnahan disposes only a whole unfit batch and has no depot choice, so it cannot take a lapsed opened vial of an in-date batch). Decided (2026-12-04, recommendation): build in the stok wave a pharmacist "Buang Sisa Vial" for an opened vial in a room or branch depot — keyed command with a required reason, audited, posting the waste like a disposal (approval above the SET-43 threshold as Pemusnahan does), never deleting stock history — and link it from Ruang's "Sisa vial di ruang". Allowed: `drizzle/**`, `src/app/(app)/{ruang,stok}/**`, `src/modules/inventory/**`, `tests/inventory/**`, `tests/rls/**`, `tests/isolation/**`, `tests/ui/**` | a lapsed opened vial in a room depot is wasted by the pharmacist with a reason (key replay, other roles and other tenants refused) and the Ruang list links there | Done (2026-12-03, wave 10, migration 0165; state recorded 2026-12-07): Buang Sisa Vial for an opened vial in a room or branch depot, linked from Ruang. |
| HYG-AUDIT-46 | R3 | PR-18: audit follow-up wave 10 (owner goal 2026-12-04): button-sweep P2 items of the stok / pembelian / apotek area that remain on `main` (Retur and transfer Batalkan confirm steps; Stok awal costed through `receiveCosted`; Utang Alokasikan and Hapus Harapan Kredit for finance; Depot Ubah; Buka Vial depot choice; actions keep the key on `ERR_IDEMPOTENCY_CONFLICT`) and `HYG-AUDIT-45` Buang Sisa Vial under CD-21 (pharmacist + witness, second approval for every vial, owner tier from SET-43; migration `0165`). The transfer request step stays out of Release 1 (`DEC-154`). Allowed: `src/app/(app)/{stok,pembelian,apotek,ruang,logbook,persetujuan}/**`, `src/modules/{inventory,purchasing,pharmacy,treatment}/**`, `drizzle/0165_sweep_stok_p2.sql`, `drizzle/meta/_journal.json`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md`, `DECISIONS.md` | each built item has a focused test (confirm before irreversible stock/money actions, guards refuse roles 07 does not grant, cross-tenant refusal); the vial disposal posts once only after approval with a witness; browser evidence for stok, pembelian, apotek and ruang at 390/820/1180/1440 and 200 % text; independent review recorded; full checks green Done (2026-12-04, wave 10, 548840ae; RUN-20261203T223849Z-2b649949). |
| HYG-AUDIT-47 | R3 | PR-18: `stock_vial_open_do` (0078) closes a lapsed open vial as `lapsed` when a new vial opens in the same depot without moving its remainder, so the lapsed contents count as sealed, fit stock (HYG-AUDIT-46 lane finding). The UI offers Buka Vial only in depots with no open vial since `HYG-AUDIT-46`, so the pharmacist uses Buang Sisa Vial first; the SQL path still allows it. Fix: refuse `ERR_VERSION_CONFLICT: a lapsed vial is open` while a lapsed vial is open in that depot (CREATE OR REPLACE from the latest body), with a test. Allowed: `drizzle/**`, `src/modules/inventory/**`, `src/app/(app)/stok/**`, `tests/inventory/**`, `tests/stock/**` | opening a vial next to a lapsed open vial is refused in SQL; Buang Sisa Vial then Buka Vial works Done (2026-12-04, wave 12, 0d80661e; migration 0166). |
| HYG-AUDIT-48 | R3 | PR-19: audit follow-up wave 11A, front office (owner goal 2026-12-04): Jadwal "Tandai Tidak Datang" confirm naming the DP forfeit; held rows lead to "Terima DP di Kasir"; Antrean "Cabut" confirm; role-gated links (Pendaftaran Pasien, Buat Janji di Lead, Otomasi service links); promo "Ubah Syarat / Kuota" with notices and the wave 7 key rule; "Turunkan Situs" confirm; public booking resend notice, masked-phone cookie, single-submit lock, slot-full keeps the choice. Decided by recommendation: Google review replies are not recorded in the app (clinics reply in Google Business); live WhatsApp OTP / templates stay blocked on the WhatsApp Cloud API account. Allowed: `src/app/(app)/{jadwal,antrean,pesan,lead,situs,otomasi}/**`, `src/app/(public)/**`, `src/app/api/v1/public/**`, `src/modules/{scheduling,messaging,crm,public-site,promo}/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each built item has a focused test; confirms ask before posting; links only for roles the target admits; browser evidence for jadwal, situs, public booking at 390/820/1180/1440 and 200 % text (Antrean has no browser spec; its Cabut confirm and role-gated link are covered by unit tests — a spec is a known gap); independent review recorded; full checks green Done (2026-12-04, wave 11, c45efd99; Antrean spec gap noted). |
| HYG-AUDIT-49 | R3 | PR-38: audit follow-up wave 11B, admin / settings / reports (owner goal 2026-12-04): confirms on Terbitkan Versi Baru, Tutup Kebocoran, Cabut Sesi, Batalkan undangan, Akhiri duty, harga-cabang Batalkan, libur Hapus; Admin Pusat no longer offered session revoke for Owner / Level-2 holders (SQL still refuses); privacy links for the data-protection duty holder; dead Integrasi nav row removed; Simpan Target feedback; Ringkasan links (owner Ekspor as a plain download, Target & Scorecard, CS low surveys); session commands keyed. Decided by recommendation: Level-2 invitations and role removal stay owner-only direct actions (no Admin Pusat request path); the auditor reader / export and "Kirim Pesan ke Staf" are deferred (rare internal-auditor role in small clinics; staff use their own WhatsApp group). Allowed: `src/app/(app)/{staf,pengguna-akses,privasi,ekspor,katalog,pengaturan,laporan,ringkasan,audit}/**`, `src/app/(app)/kasir/confirm.tsx` (integrator: `ariaLabel`), `src/components/shell/nav.ts`, `src/modules/{org,privacy,export,catalog,settings,reporting,audit}/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each built item has a focused test that fails on revert; session commands replay-safe; browser evidence for staf, privasi, pengaturan, ringkasan at 390/820/1180/1440 and 200 % text; independent review recorded; full checks green Done (2026-12-04, wave 11, c45efd99). |
| HYG-AUDIT-50 | R3 | PR-87: audit follow-up wave 12, vendor console (owner goal 2026-12-04) and `HYG-AUDIT-47`: confirms on tagihan Setujui, tenant lifecycle Tolak and profil evidence Tolak; profil and undangan success notices survive the reload; vendor team "Ubah Peran"; IP allowlist add / remove for the platform owner, refusing to remove the caller's own range; `stock_vial_open_do` refuses while a lapsed vial is open in the depot (migration `0166`). Decided by recommendation: the support SQL keeps admitting the platform owner while the console offers Sesi Dukungan to support / onboarding (`DEC-155`); the billing gates (AutoLaris settled mapping, channel-fee bearer, VAT treatment, vendor PKP) stay owner business decisions; dual identity (IAM-10) deferred. Allowed: `src/app/vendor/**`, `src/modules/vendor/**`, `src/modules/inventory/**`, `src/app/(app)/stok/**`, `drizzle/0166_sweep_vendor.sql`, `drizzle/meta/_journal.json`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md`, `DECISIONS.md` | each built item has a focused test (TEN-17 negatives for new vendor paths; lockout refusal; vial guard); browser evidence for the vendor console screens and stok at 390/820/1180/1440 and 200 % text; independent review recorded; full checks green Done (2026-12-04, wave 12, 0d80661e; DEC-155). |
| HYG-AUDIT-51 | R2 | PR-38: research validation follow-up (owner goal 2026-12-04: decide by the best recommendation and validate it against the research): pilot scope `DEC-156` — Undang limited to the single-clinic roles, ICD-10 short list reordered with the ten most common beauty-clinic diagnoses first (all 23 kept), spec 19 amended for `DEC-154` (transfer request outside the system) and for review replies (done in Google Business Profile). Validation report `RESEARCH-VALIDATION-W12` (DEC-152, DEC-153, DEC-155 and the HYG-AUDIT-44 deferral SUPPORTED; DEC-154, CD-21 and three deferrals WEAK, answered here, by `DEC-156` and by `HYG-AUDIT-52`). Allowed: `src/app/(app)/{staf,pemeriksaan}/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md`, `DECISIONS.md` | role-choice test pins the pilot list and keeps the chain roles on Ubah Peran; ICD test pins the first ten; full checks green Done (2026-12-04, wave 13, 69b571cf; DEC-156). |
| HYG-AUDIT-52 | R3 | PR-18: CD-21 amendment proposal for leftover opened vials (`RESEARCH-VALIDATION-W12` Task 1: WEAK). Today (`HYG-AUDIT-45`/`-46`) every Buang Sisa Vial needs a witness and a second approval, which is the safe reading of CD-21's fixed "vial" trigger but is noisy for the near-daily discard of a reconstituted toxin past its beyond-use time or a single-session filler remainder. Proposed: pharmacist + witness on every leftover (the anti-diversion control); a second approval only when the leftover's value ≥ the SET-43 per-event threshold, for a whole / unopened vial, or for a reason other than lapsed beyond-use time; owner tier unchanged. Originally blocked on the pilot clinic's pharmacist confirming the SOP (Q-12); decided instead by recommendation (see the Done-when cell). Allowed after confirmation: `PLAN.md` CD-21 row, `drizzle/**`, `src/modules/inventory/**`, `src/app/(app)/stok/**`, `tests/inventory/**` | the pharmacist's written SOP is recorded; the trigger matches it in SQL with tests for each branch Done (2026-12-04, owner delegated the decision; legal analogue Permenkes 73/2016 for apotek, clinic standard 34/2021 names no second approver): built in wave 14 as `DEC-157` (migration 0167); the pilot pharmacist's SOP confirmation remains a follow-up — revisit if it differs. |
| HYG-AUDIT-53 | R3 | PR-32 / ARCH-9: S3-compatible object store port (owner 2026-12-04 "Kedepan aja S3 disiapkan"; `DEC-153`, `DEC-158`): native SigV4 client (no dependency), `s3MediaStore` / `s3ExportStore` selected by `OBJECT_STORE_*` (all-or-nothing at app and worker start; absent = database stores, so staging is unchanged until the owner sets them), per-object AES-256-GCM with the data key wrapped by the KEK ring and AAD bound to the tenant object key, the database still authorises every read and write, expired export objects deleted by the existing expiry job in bounded passes; ops guide `deploy/object-storage.md` with the pgBackRest S3 repository template (H-07). Allowed: `src/lib/object-store/**`, `src/modules/clinical/media/**`, `src/modules/clinical/schema.ts`, `src/modules/export/**`, `src/app/(app)/pasien/foto/**`, `src/instrumentation.ts`, worker paths named in `W14-s3-report`, `drizzle/0168_object_store.sql`, `drizzle/meta/_journal.json`, `deploy/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md`, `DECISIONS.md` | SigV4 vectors; MinIO round-trip (RUN_S3) for media, thumbnails and exports; wrong-tenant key and tampered object refused; partial config refused; bounded delete pass; independent review recorded; full checks green Done (2026-12-04, wave 14, 07fb49d4; ledger process-only FAIL, awaiting the owner's acceptance at RELEASE gate 5). |
| HYG-AUDIT-54 | R2 | PR-32: primary-source validation of `DEC-156`–`DEC-158` (`RESEARCH-VALIDATION-W14`: all SUPPORTED, with wording fixes): `DEC-157` evidence now cites the clinic standard (Permenkes 34/2021 Lampiran II G, Peraturan BPOM 5/2026; no witness or second approver required, so ours exceed the minimum); `DEC-156` Pasal 30 sentence corrected (the facility head grants access; late approval covers administrative data; a records officer is a PMIK, not a doctor); export objects moved under a top-level `exports/` prefix so the bucket's noncurrent-version lifecycle rule can never touch clinical media (Pasal 39, 25-year retention); `deploy/object-storage.md` go-live gates (second-region copy + restore drill, scoped lifecycle rule, sub-processor in the processor agreement, Biznet certificates) recorded in `DEC-158`. Allowed: `src/modules/export/**`, `src/workers/**`, `src/app/(app)/staf/**`, `deploy/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md`, `DECISIONS.md` | key-layout test pins `exports/tenants/<tenant>/…`; RUN_S3 MinIO green; full checks green; independent review recorded Done (2026-12-04, wave 15, 537997f8; REVIEW-W15; ledger process-only FAIL, awaiting the owner's acceptance at RELEASE gate 5). |
| HYG-AUDIT-55 | R3 | PR-13: compliance question from `RESEARCH-VALIDATION-W14` — Permenkes 24/2022 Pasal 30(6) limits RME corrections to 2×24 h from input and 30(7) allows a later correction only for *administrative* data with PMIK and/or facility-head approval. The app's late correction (Koreksi rekam medis, approvers records officer / facility head) also covers clinical content. Verify the full Pasal 30 text and Kemenkes guidance; if a late clinical correction is not allowed, limit the late path to administrative fields and offer an addendum (a new signed note that never alters the original) for clinical content. Needs the owner's compliance advisor or Kemenkes guidance before any change. Allowed after decision: `drizzle/**`, `src/modules/clinical/records/**`, `src/app/(app)/{pemeriksaan,persetujuan}/**`, `tests/clinical/**` | decision recorded with the source text; the late path matches it in SQL with tests Done (2026-12-04, wave 16, `DEC-159`, migration 0169): researched against the verbatim Pasal 30 (`RESEARCH-PASAL30`) and decided by recommendation; the clinical lead confirms the addendum form before go-live. Scope grew beyond the Allowed paths above to `src/modules/{clinical,patients,documents,export}/**`, `src/app/(app)/{pasien,templat,audit}/**` (patient identity rule, letters, export, audit labels), recorded in `W16-addendum-report`. |
| HYG-AUDIT-56 | R2 | PR-59: release readiness (owner 2026-12-04 "jalankan keseluruhan bertahap … sempurnakan"): the code / docs items of `production-gate` (project-check 4/4 under Node 26.13.0; secret-scan false positives renamed in test fixtures with values unchanged; TASKS.md "In progress" section), `RELEASE.md` as a Release 1 pilot candidate kept DRAFT (application-only rollback by default; a database restore to the pre-release point only with the owner's written decision) with the open owner gates, a new Antrean browser spec, and the vendor spec flakes fixed at their cause. Allowed: `RELEASE.md`, `TASKS.md`, `tests/**` | `production-gate` stays BLOCKED only on owner gates; antrean spec green; vendor spec 3 consecutive green runs; independent review recorded Done (2026-12-04, wave 16, `REVIEW-W16-release`). |
| HYG-AUDIT-57 | R3 | PR-5: a wrongly entered identity number (NIK) has no correction path at all (pre-existing; `REVIEW-W16-addendum` round 2): `patient_update` never changes it, so a typo stays. Add a correction of the encrypted identity number within 2×24 h by the registrar and after 2×24 h only with PMIK / facility-head approval (DEC-159 rule), re-computing the blind index, audited, with the SATUSEHAT patient re-match queued. Allowed: `drizzle/**`, `src/modules/patients/**`, `src/app/(app)/pasien/**`, `tests/patients/**`, `tests/rls/**`, `tests/isolation/**` | NIK correction works inside and after the window per DEC-159; blind index and SATUSEHAT re-match updated; cross-tenant refused Done (2026-12-04, wave 17, migration 0170, `REVIEW-W17-nik` APPROVE). |
| HYG-AUDIT-58 | R1 | PR-18: fix-forward for CI run 47304545381 (main `a8526f56` red): the DEC-157 month-total test built its three vials concurrently, and each fixture call toggles `opened_vials_guard` off and on, so one call re-enabled the guard before another's backdate (nondeterministic). Fixture now builds the vials sequentially; the disposals stay concurrent; assertions unchanged (10/10 local runs). Integrator note: wave 16 was merged after a red CI because the merge chain did not stop on the CI check; merges now require reading the run conclusion explicitly. Also queued from `REVIEW-W16-final`: the DSR link kind for addenda and orphan late-correction approvals (see `HYG-AUDIT-59`). Allowed: `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | CI green on `main` Done (2026-12-04, 4d5028e2; main CI 47312896060). |
| HYG-AUDIT-59 | R2 | PR-13: two follow-ups from `REVIEW-W16-addendum` / `REVIEW-W16-final`: (1) the privacy-request (DSR) record link does not name the addendum kind, so a patient's access request lists addenda under a generic record link; (2) late clinical correction approvals created before migration 0169 that nobody rejects or cancels stay in Persetujuan as orphans — add a one-line count on Persetujuan and the reject path copy, or close them with a reason in a data migration after the owner confirms none is real. Allowed: `src/app/(app)/{privasi,persetujuan}/**`, `src/modules/{privacy,approvals,clinical}/**`, `drizzle/**`, `tests/**` | DSR export names addenda; no late-correction approval stays open without a visible path Done (2026-12-04, wave 17). |
| HYG-AUDIT-60 | R2 | PR-19 / NFR-4: target-size and layout debt (`TRIAGE-FINAL` Task 2): one shared browser target rule (`tests/ui/support/layout.ts`, WCAG 2.5.8 exemptions for running-text links and visually hidden inputs only) replaces 59 per-spec copies; compact / coarse-pointer controls reach 44 px (tabs, date and select sheets, chips, card links, auth and vendor fields); unused Button `xs` sizes removed. Allowed: `tests/ui/**`, `src/components/{ui,templates}/**`, the page and CSS files named in `W18-layout-report` | every re-run spec shows 0 target flags or a named exemption; no regression at 1440; independent review recorded Done (2026-12-04, wave 18, `DEC-168`, `REVIEW-W18-layout`). |
| HYG-AUDIT-61 | R2 | NFR-4 / test strategy: browser seeds and the runner live in the repository (`tests/ui/seeds/`, `pnpm ui:run <spec>` / `scripts/ui-run.sh`, per-run generated secrets, own throwaway database dropped under the harness DDL lock, trap-safe on interrupt), every spec header names its seed, seeds excluded from `pnpm test` and still typechecked, a 390 px sheet-open flow measures portals. Allowed: `tests/ui/**`, `scripts/ui-run.sh`, `docs/ui-runs.md`, `package.json`, `src/components/ui/form-date.tsx` | every spec runs from the repository alone; no secret in the repository; interrupt leaves nothing behind; independent review recorded Done (2026-12-05, wave 19, `DEC-173`/`DEC-174`, `REVIEW-W19-seeds`). |
| HYG-AUDIT-62 | R3 | PR-3: bugs found by the in-repo seeds (`W19-seeds-report`): (B) after Ubah Kata Sandi the same device was signed out (`SESSION_LOCKED`) — the current, already second-factor-verified session now survives while every other session is revoked, plus `SESSION_LOCKED` copy; (A, C) the audit report link list and the vendor breadcrumb reach the target sizes; (4) the w4-fixb import declaration flow. Allowed: `src/auth/**`, `src/app/(auth)/**`, `src/app/(app)/laporan/audit/**`, `src/app/vendor/_lib/**`, `src/app/(app)/pasien/impor/**`, `tests/**`; widened at integration (2026-12-05, integrator under the owner's delegation) for the vendor-log row and the labels: `drizzle/0176_vendor_password_audit.sql`, `drizzle/meta/_journal.json`, `src/modules/vendor/staff/staff.ts`, `src/app/(app)/audit/labels.ts`, `src/app/vendor/audit/labels.ts`, and the seed-found cabang licence link `src/app/(app)/pengaturan/cabang/page.tsx` | the same device stays signed in after a password change and other sessions are revoked, with tests; tenant-provisioning, nav-routes and w4-fixb specs green; independent review recorded Done (2026-12-05, wave 19, migration 0176, `DEC-175`, `REVIEW-W19-bugs`). |
| HYG-AUDIT-63 | R3 | PR-19 / GAP-07: catalog/price import (`/katalog/impor`, Owner and Admin Pusat; branch prices Owner only) and opening-stock import (`/stok/impor`, pharmacist own branch and purchasing) on the T-128 template → dry run → confirmed apply model; opening stock goes through `stock_receive_costed` (`stok_awal`) and is refused once the branch has other movements; one app-wide quantity rule (`parseQtyId` / `formatQtyId`, DEC-192). Allowed: `drizzle/0177_catalog_stock_import.sql`, `src/modules/import/**`, `src/app/(app)/katalog/**`, `src/app/(app)/stok/**`, `src/app/(app)/_impor/**` (moved from `pasien/impor/sheet-*`), `tests/import/**`, `tests/stock/**`, `tests/isolation/**`, `tests/rls/**`, `tests/ui/**`; widened at integration (2026-12-05, integrator under the owner's delegation) for the quantity rule: `src/app/(app)/{apotek,layanan,logbook,pembelian,pemeriksaan,pendampingan,permintaan,ruang}/**`, `tests/pharmacy/**`, `drizzle/meta/_journal.json` | both imports dry-run and apply with per-row codes, cross-tenant negative tests, `1.000`=1000 / `1,5`=1.5 / `1.00` refused in every quantity form, stored `5.000` re-saves; independent review recorded Done (2026-12-05, wave 20, migration 0177, `DEC-176`..`DEC-179`, `DEC-192`, `REVIEW-W20-import` Rounds 1–4). |
| HYG-AUDIT-64 | R3 | PR-30 / PR-94 / GAP-10, GAP-11: `recall_after_days` (1–730) on the service version; completing an execution creates one BC recall follow-up (savepoint, `RecallFollowUpFailed` ids-only event on failure) with no patient WhatsApp yet (PR-94 message deferred to WhatsApp go-live, DEC-182); the BPOM recall trace includes room-consumed and issued-not-consumed batches. Allowed: `drizzle/0178_recall_after_days.sql`, `src/modules/catalog/**`, `src/modules/crm/**`, `src/modules/pharmacy/**`, `src/app/(app)/layanan/**`, `src/app/(app)/stok/**`, `tests/treatment/**`, `tests/ui/**`; widened at integration (2026-12-05, integrator under the owner's delegation): `src/app/(app)/pasienku/{model,load}.ts` (review-approved path exception), `drizzle/meta/_journal.json` | recall follow-up created once per completed execution and never blocks completion; trace includes room batches; layanan and recall-trace specs green; independent review recorded Done (2026-12-05, wave 20, migration 0178, `DEC-180`..`DEC-183`, `REVIEW-W20-recall`). |
| HYG-AUDIT-65 | R3 | HYG-012 / GAP-27, GAP-17: `pnpm vendor:allow-address <cidr> --reason --operator` (owner DB role only, enforcement must be on, ranges no wider than /16 IPv4 or /32 IPv6, `::ffff:` handled); production vendor client address from Traefik `x-real-ip`; Owner home "Persiapan klinik" card. Allowed: `drizzle/0179_vendor_allow_address.sql`, `src/db/vendor-allow-address.ts`, `src/app/vendor/_lib/**`, `src/app/(app)/ringkasan/**`, `package.json`, `Dockerfile`, `deploy/staging/**`, `tests/vendor/**`, `tests/reporting/**`, `tests/ui/**`; widened at integration (2026-12-05, integrator under the owner's delegation): `drizzle/meta/_journal.json`, and `src/app/(app)/saya/bantuan/page.tsx` (support-session copy found by GAP-16), and from the integrated browser run `src/app/(app)/pasien/baru/forms.tsx` (duplicate-step name link) and `src/app/(app)/keluhan/insiden/[id]/page.tsx` (patient link target) | allow-address refuses non-owner roles and oversize ranges with tests; spoofed `x-real-ip` overwritten by Traefik (verified); persiapan spec green; independent review recorded Done (2026-12-05, wave 20, migration 0179, `DEC-184`..`DEC-186`, `REVIEW-W20-vendorip`). |
| HYG-AUDIT-66 | R3 | OBS-3 / OBS-4 / GAP-04: DB worker heartbeat (`ops_worker_beat`, tenant-bound sessions refused, ≤ 50 ids, 7-day prune), backup age (`ops_record_backup`), `ops_health_snapshot` behind `vendor_guard`; `/api/health/worker` and `/api/health/backup` (status only, details behind `HEALTH_PROBE_TOKEN`, single-flight cache); one webhook alert route (`ALERT_*`, dedupe, rate limit); five runbooks in `OBSERVABILITY.md`. Allowed: `drizzle/0180_ops_probes.sql`, `src/app/api/health/**`, `src/lib/observability/**`, `src/workers/runner.ts`, `src/app/vendor/kesehatan/**`, `OBSERVABILITY.md`, `tests/observability/**`, `tests/platform/**`, `tests/vendor/**`, `tests/isolation/**`, `tests/rls/**`, `tests/ui/**`; widened at integration (2026-12-05, integrator under the owner's delegation): `deploy/staging/compose.yaml` and `deploy/staging/README.md` (pass the probe and alert variables to `app`; the repository has no `.env.example`), `drizzle/meta/_journal.json` | probes report ok/degraded with no tenant data, token gate tested, notifier dedupe/rate limit tested with a stub, vendor-kesehatan spec green; independent review recorded Done (2026-12-05, wave 20, migration 0180, `DEC-187`..`DEC-191`, `REVIEW-W20-ops`). |
| HYG-AUDIT-67 | R2 | NFR-2 / NFR-4 / GAP-13, GAP-14: nightly browser CI (`.github/workflows/ui-nightly.yml` → `scripts/ui-nightly.sh` → `scripts/ui-run.sh`, `playwright-core` 1.64.1 pinned, per-spec 20 min cap) and GitHub-native Dependabot (`DEC-193`, `DEC-194`); `scripts/load-probe.mjs` (loopback unless `--allow-host`, hard ceilings, latency from the scheduled send time, `DEC-195`); the NFR-4 sweep over every role landing page and its phone tabs at 4 widths × 100/200 % with axe (`DEC-196`); Antrean status spec through `treatment_start`; and the defects the sweep found: LinkTabs chips reach the target width, Jadwal Staf week arrows, the Situs publish-blocker links, the Pesan draft sheet keeps its message on every save, the Pesan thread at 200 % text, the Antrean "Dipanggil." live region survives the refresh. The required `ci` check on `main` is a branch-protection setting (owner). Allowed: `.github/**`, `scripts/**`, `tests/**`, `docs/ui-runs.md`, `docs/evidence/**`, `package.json` (scripts); widened at integration (2026-12-05, integrator under the owner's delegation): `src/components/ui/link-tabs.tsx`, `src/app/(app)/{antrean,jadwal-staf,pesan,situs}/**`, and from the review `src/app/(app)/ringkasan/cabang/page.tsx` (owner / admin_pusat routed before the page Suspense boundary and the tenant transaction; still a streamed redirect under the `(app)` layout) with `tests/reporting/pr-33b.test.ts`, the nav-sweep settle in `tests/ui/nav-sweep.spec.ts`, and `scripts/ui-nightly.sh` failing a run that exits 0 with a false flow, and from the integrated browser run `src/app/(app)/pembelian/po/[id]/page.tsx` (supplier link target) | actionlint and shellcheck clean; load-probe test green; on the integrated build (`coverage/ui-runs/`): nfr4-sweep (axe 0), nav-sweep, nav-routes, antrean-status, antrean, pesan, jadwal-staf, situs, pembelian, staf, pulihkan, ringkasan-peran, context exit 0 with no false flow; the remaining seeded specs and `nfr2-load` are left to the first nightly run; independent review recorded Done (2026-12-05, wave 21, no migration, `DEC-193`..`DEC-196`, `REVIEW-W20-qa` Rounds 1–2). |
| HYG-AUDIT-68 | R3 | IAM-15: clinic-staff account and factor recovery. The Owner (fresh TOTP step-up, in-person identity check and note) issues a one-time recovery link from Staf for one staff member (30 minutes, single use, hashed at rest, shown once); the holder sets a new password and enrols a new TOTP, old factor and backup codes are removed, every session is revoked and no session can be created while the reset runs; holder and Owner are notified, Log Audit records issue / use / expiry / cancel with ids only, and the holder sees a one-time notice at the next sign-in. An Owner never recovers an Owner account, an account with another clinic membership or a vendor identity (`DEC-197`..`DEC-200`); Owner and vendor-staff recovery are design-only, and a second approver for clinical signers is an owner decision (`DEC-201`). Allowed: `drizzle/0181_account_recovery.sql`, `src/auth/**`, `src/app/(auth)/**`, `src/app/(app)/staf/**`, `src/app/(app)/audit/labels.ts`, `tests/**`; widened at integration (2026-12-05, integrator under the owner's delegation): `drizzle/meta/_journal.json` | issue / use / expiry / reuse / cancel, owner-cannot-self-recover, mid-reset session race, cross-tenant negative and session-revocation tests; account-recovery spec green at 390/1440/200 %; independent review recorded Done (2026-12-05, wave 21, migration 0181, `REVIEW-W21-recovery` Rounds 1–3). |
| HYG-AUDIT-69 | R3 | SEC: one-time link tokens out of the URL path (from `REVIEW-W21-recovery` Minor-2). Staff, first-Owner and Tim Vendor invitations and the IAM-15 recovery link carry the token only in the URL fragment (`/undangan#…`, `/vendor/undangan#…`, `/masuk/pulihkan#…`): a client component reads it, clears it from the address bar and posts it in the body; the tab keeps it at most 15 minutes and drops it on any terminal outcome (`DEC-202`, `DEC-203`). Old path links still work: the `[token]` route answers with a fixed, token-free page whose nonce script moves the token into the fragment (the first request for an old link was already in the path, documented in `OBSERVABILITY.md`). Signing in from an invitation returns through a token-free cookie. The vendor console gains a sessionless, Origin-checked, POST-only lookup for the Tim Vendor invitation. Whether the production proxy logs paths stays unverified (no production host yet). Allowed: `src/app/(auth)/undangan/**`, `src/app/(auth)/masuk/**`, `src/app/vendor/undangan/**`, `tests/**`, `OBSERVABILITY.md`; widened in the lane (review-approved): `src/auth/{link-token,link-token-client,legacy-link,recovery}.ts(x)`, `src/app/(auth)/verifikasi/page.tsx` (dead path-link builder removed), `src/app/vendor/api/console/[action]/route.ts` (the lookup), `src/modules/org/staff/actions.ts` (link generator) | link generators emit the fragment form; the posted token is accepted; old path links work and their page holds no token; wrong Origin refused; sign-in-and-return flow; pulihkan, staf, vendor-team, tenant-provisioning specs green; independent review recorded Done (2026-12-05, wave 22, no migration, `DEC-202`, `DEC-203`, `REVIEW-W22-linktoken` Rounds 1–2). |
| HYG-AUDIT-70 | R2 | NFR-4 / GAP-13: the nightly browser run is honest and green (first CI run `47524926707`: 12 aborted specs exited 0, 4 false flows, 5 red). `scripts/ui-run.sh` gives one verdict per run: it fails on spec exit, missing `report.json`, `report.error`, any false or malformed flow and any bad layout (`DEC-204`); `ui-nightly.sh` uses that exit status alone. The run's `VAR=value` arguments reach the seed (`DEC-207`). The workflow installs Noto Sans and fails when `system-ui` resolves to anything else (`DEC-205`), and installs the pinned QR decoder. Specs wait for the role's landing page after sign-in (`DEC-206`); spec and seed drift from waves 1–22 fixed without weakening assertions. Real 390 px @ 200 % defects fixed: shared `Row` (title and trailing wrap, chevron stays right), invoice lines, struk labels, komisi, keluhan, pasien, tutup-kasir and vendor card targets, aftercare primary buttons. Aftercare renders per request so its scripts carry the CSP nonce, guarded by `tests/platform/per-request.test.ts` (`DEC-208`). Allowed: `scripts/ui-run.sh`, `scripts/ui-nightly.sh`, `.github/workflows/ui-nightly.yml`, `docs/ui-runs.md`, `tests/**`, `src/components/templates/templates.tsx`, `src/app/(app)/{kasir,keluhan,komisi,pasien}/**`, `src/app/vendor/_lib/console.module.css`, `src/app/(public)/aftercare/**` | every seeded spec exits 0 under the new judge locally (`pnpm ui:nightly`); per-request guard fails without the aftercare layout; independent review recorded; nightly CI green after merge | Done (2026-12-05, wave 23, no migration, `DEC-204`–`DEC-208`, `REVIEW-W23-nightly`). |
| HYG-AUDIT-71 | R3 | DEL / NFR-4: dependency upgrades superseding Dependabot PRs #18–#20: better-auth 1.7.15→1.7.29 (session-revocation and two-factor fixes; the app uses no secondary storage, cookie cache, bearer or jwt plugin, and revokes staff sessions through its own SQL), next and eslint-config-next 16.4.6, TypeScript 6.0.3, lucide-react 1.86, recharts 3.11.3, tailwindcss 4.3.5, eslint 10.16, vitest 5.1.2, `@types/*`, pinned Actions (pnpm/action-setup v6.1.1, setup-node v7.2.0). `tsconfig.worker.json` moves off the TS 6-deprecated node10 resolution to `module: node20` / `moduleResolution: node16` with `types: ["node"]`; the compiled worker is byte-identical to the TS 5.9 output (`DEC-209`). Allowed: `package.json`, `pnpm-lock.yaml`, `tsconfig.worker.json`, `.github/workflows/**`, `src/auth/server.ts` (comment only) | typecheck, lint, build, `pnpm test`, worker compile, `pnpm ui:nightly` 71 runs green; independent review recorded | Done (2026-12-06, wave 24, no migration, `DEC-209`, `REVIEW-W24-deps`). |
| HYG-AUDIT-72 | R2 | NFR-4 / PR-33: browser coverage for the Owner summary trend chart with data (found in wave 24: no seed had K1/K2 money). Seed `ringkasan-owner` builds eight weeks with real commands (kasir invoices and payments, top-ups, the treatment chain, an approved cash refund), one week net negative, read back through `kpi()`; spec `ringkasan-owner` checks hydration, both lines, legend, the Rp0 baseline and negative note, keyboard and pointer tooltips with rupiah values, the data table, and at 390 px with 200 % text the axis size and labels. App fixes found by it: the focusable chart carries the fallback's accessible name; axis text in rem with an auto-width Y axis; round tick steps (`DEC-210`). Allowed: `tests/ui/**`, `src/app/(app)/ringkasan/owner/**` (widened in the lane for the findings) | spec verdict PASS on a fresh build; screenshots reviewed; independent review recorded | Done (2026-12-06, wave 25, no migration, `DEC-210`, `REVIEW-W25-owner-trend`). |
| HYG-AUDIT-73 | R2 | NFR-4 / GAP-13: a browser run fails on console errors and the runner scripts must parse. The `ui-run.sh` judge fails a run whose `report.console` is missing or non-empty; `audit` and `nav-sweep` record console errors and uncaught `pageerror`s on every page (expected 401/403/404 answers and Chromium's `caret-color` note excluded); vitest `shell-syntax` runs `bash -n` on every tracked `*.sh` (an apostrophe in the judge's quoted `node -e` program had made every run exit 2). Allowed: `scripts/ui-run.sh`, `tests/ui/**`, `tests/platform/**`, `docs/ui-runs.md` | full `pnpm ui:nightly` on a fresh build, 72 runs exit 0 with empty console lists; `pnpm test`; independent review recorded | Done (2026-12-06, wave 26, no migration, `DEC-211`, `REVIEW-W26-console`). |
| HYG-AUDIT-74 | R2 | NFR-4 / GAP-13: browser specs never wait for the app root after sign-in (the scheduled nightly `47589378787` on `1c09dfe1` failed `situs` with a null `goto` response: `/` streams a meta-refresh redirect to the landing page, which overtook the next `goto`; the HYG-AUDIT-70 rule had missed `situs` and `tenant-provisioning`). Sign-in waits in `situs`, `tenant-provisioning`, `antrean`, `coarse-pointer`, `pasien-360` and `struk-print` end past `/` (a URL pattern after the root, or a predicate that excludes it); `tests/platform/ui-spec-waits.test.ts` fails on a bare-root wait, a ternary root wait and a sign-in predicate that does not exclude `/`. Allowed: `tests/**`, `docs/ui-runs.md` | the guard red on the six old specs and green after; the six specs verdict PASS on a fresh build; independent review recorded | Done (2026-12-06, wave 27, no migration, `REVIEW-W27-signin-waits`). |
| HYG-AUDIT-75 | R3 | DEL-4 / RELEASE.md owner gate 9: the application-only rollback is a script, `scripts/release-rollback.mjs`, over the Coolify API (`plan`; `rollback --to <commit>`: only a listed rollback image that is not running, then the image current, `running:healthy` for 180 s and `/api/health` + `/api/health/db` 200; `stop` for Release 1, without docker cleanup; nothing changes without `--execute`; https only; configuration from the environment). Drilled on staging (`DEC-212`); the drill found that `stop` also stops a PostgreSQL defined in the same Coolify application, so production runs PostgreSQL as a separate resource. Gate 9 stays open until the script runs against the production host. Allowed: `scripts/release-rollback.mjs`, `tests/platform/**`, `RELEASE.md`, `OBSERVABILITY.md` | fake-API tests green; staging drill back, forward and stop; independent review recorded | Done (2026-12-06, wave 28, no migration, `DEC-212`, `REVIEW-W28-rollback`; ledger run started with requirement NFR-4 by mistake, corrected in the run). |
| HYG-AUDIT-76 | R3 | NFR-3 / DR-1 / RELEASE.md owner gates 2 and 9 (TSK-083 engineering side): the production deploy definition, `deploy/production/` (database and application as separate Coolify resources on the external network `klinikmu-production`; runbook `README.md`), and the backup job `ops/pgbackrest/backup.sh` (pgBackRest on repo2, then `ops_record_backup` as the owner; repo1 backed up for WAL expiry, never recorded) for Coolify scheduled tasks. `roles.sh` accepts staging or production and refuses another environment's marker. Fixes found by the drill: the pgBackRest image sets `pg1-user` (no `postgres` role under a named owner), and the repo2 template no longer repeats `start-fast` / the stanza section. Review fixes: the marker is checked before migrations, URL-safe database passwords, `TURNSTILE_SITE_KEY` passed to `app`, no diff recorded behind a full older than 8 days, `archive-push-queue-max` documented. Allowed: `deploy/**`, `ops/pgbackrest/**`, `tests/platform/**`, `RELEASE.md`, `OBSERVABILITY.md`, `ARCHITECTURE.md` | restore drill green through `backup.sh` and a repo2 conf.d with a named owner role (mutation: without `pg1-user` it fails); local production layout drill (production marker, stop the application with the database healthy, staging migrate refused, S3 TLS repo2 backup and restore); compose invariant test; independent review recorded | Done (2026-12-07, wave 29, no migration, `DEC-213`). |
| HYG-AUDIT-77 | R3 | DEC-144 / DEC-133 / TEN-2: the `clinic_executor` login was never provisioned, so the PR-56 lifecycle executor and Impor Pasien stage/apply were dead on staging. `roles.sh` creates `clinic_executor_login` from `EXECUTOR_DB_PASSWORD` (same validation, member of `clinic_executor` only, CONNECT only); staging and production compose pass `EXECUTOR_DATABASE_URL` to `app` and `worker`; `assertExecutorRole` is now the strict one-group check (`assertAppRole` with `clinic_executor`). Allowed: `deploy/**`, `src/db/rls/context.ts`, `src/modules/import/executor.ts`, `src/workers/runner.ts` (comment), `tests/import/**`, `tests/platform/**`, `ARCHITECTURE.md` | scratch-DB drill: migrations + `roles.sh` create an executor-only login the checks accept; a two-group login is refused (`tests/import/executor-path.test.ts`); compose test pins both URLs; independent review | Done (2026-12-07, wave 30, no migration, `DEC-214`). |
| HYG-AUDIT-78 | R3 | ARCH-9 / HYG-AUDIT-53 follow-up: orphan-object GC (the upgrade named in 0168, `clinical/media/store.ts`, `public-site/media.ts`). ListObjectsV2 in the native S3 client; migration 0183 `object_gc_unreferenced` (unbound `clinic_app` only, read committed, refuses when row security applies to its owner; returns given media keys of a known tenant that no row of that tenant names, re-checked under the upload lock) and a shared per-object upload lock in `media_object_put` / `site_media_put`; worker `runObjectGc` (24 h floor, 5 pages, 500 deletes, 20 s, back-off 30 min, never `exports/`, never fails the tick, holds the locks 10 s after an abandoned delete). Allowed: `src/lib/object-store/**`, `src/modules/clinical/media/**`, `src/modules/public-site/media.ts`, `src/workers/**`, `drizzle/0183_*`, `deploy/object-storage.md`, `RELEASE.md`, `tests/**`, `ARCHITECTURE.md` | parser/signing tests; DB tests (referenced kept, cross-tenant, unknown tenant, upload in flight, row-security guard); job tests (caps, paging, failures delete nothing, abandoned-delete hold); RUN_S3 MinIO case; independent review | Done (2026-12-07, wave 30, migration 0183, `DEC-216`). |
| HYG-AUDIT-79 | R3 | RELEASE.md owner gate 1 / TSK-083 engineering side: production edge rules as code (`deploy/production/traefik/`): own routers on `app` labels (no Coolify Domains), booking host Cloudflare ranges + per-hostname Authenticated Origin Pulls, rate limits, vendor allowlist from a host file, unknown host 404; `poweredByHeader: false`. Allowed: `deploy/production/**`, `tests/platform/**`, `next.config.ts`, `RELEASE.md`, `ARCHITECTURE.md` | `edge-drill.sh` against a real Traefik passes every case; label/middleware test; independent review | Done (2026-12-07, wave 30, no migration, `DEC-218`; owner/host steps remain in `deploy/production/README.md` and TSK-083). |
| HYG-AUDIT-80 | R3 | Wave 30 audit (lane E) fixes: expand-only migration guard (`tests/db/expand-only.test.ts`, stepwise from `ROLLBACK_BASE_MIGRATION` 0143, allow-list with 0169/0172), cross-tenant `allocate`/`writeOff` gate attempts, vendor support-end by a non-opener, exemption texts, `updateDepot`/`setItemClass` gate attempts, worker-runner case drains the backlog, RELEASE.md rollback and object-store notes, dev lockfile refresh (cross-spawn 7.1.2, typescript-eslint 8.74.0). Allowed: `tests/**`, `RELEASE.md`, `pnpm-lock.yaml` | guard green and bites (removed allow-list entry, throwaway dropping migration, stale entry); isolation, vendor and db suites green; `pnpm audit --prod` 0 | Done (2026-12-07, wave 30, no migration, `DEC-217`). |
| HYG-AUDIT-81 | R1 | TSK-083 host follow-ups (owner 2026-12-07: the existing `klinikmu-indo` host is the production server; "rekomendasimu kerjakan saranmu"): `edge-drill.sh` defaults to `traefik:v3.7.20` (the production proxy's version; `TRAEFIK_IMAGE=` overrides, exported to `check-dynamic.sh`); `check-dynamic.sh` parses with the running `coolify-proxy`'s image ID (`--pull never`), prints the image, and fails unless the file provider gave a verdict; README edge step 2 keeps a new `klinikmu.id`-only Origin CA certificate and warns not to reuse the staging one (it covers `*.klinikmu.com`, so ACME would skip Let's Encrypt for app./vendor.; independent review). Records the host and Cloudflare hardening done the same day (BUILD-LOG). Allowed: `deploy/**`, `tests/**`, `RELEASE.md`, `STATUS.md`, `BUILD-LOG.md`, `TASKS.md` | edge drill 45/45 on v3.7.20; `tests/platform` green; typecheck, lint, docs-check green | Done (2026-12-07, wave 31, no migration). |
| HYG-AUDIT-82 | R2 | NFR-4 / GAP-13: browser specs wait for the streamed Foto panel before reading it (the scheduled nightly `48225035093` on `c3228f68` failed `pendampingan` with one false flow, "step 1 in progress, the Foto panel"; the same commit passed on 2026-12-08 and 2026-12-10: `MediaPanel` streams inside `<Suspense>`, so `main` was read while it still showed "Memuat foto"). `pendampingan` and the `foto` no-consent page wait for the panel's empty or refusal text, as `pemeriksaan` already does; the `foto` profile step (after `layouts()` re-navigates; it failed once in this task's own runs) waits for the second photo thumbnail. Allowed: `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | both specs verdict PASS on a fresh build, three runs each (`foto` five more after the profile fix) | Done (2026-12-14, wave 32, no migration). |
| HYG-AUDIT-83 | R1 | PR-90 test time bomb: `tests/purchasing/payables.test.ts` recorded the Rp5,000,000 invoice on the fixed date 2026-11-12 (due 2026-12-12, supplier terms 30 days) and expected `overdue: false`, so it fails from 2026-12-13 on (PR #34 CI `49255765698`). The invoice is dated today (WIB) and the due date expected 30 days later. Allowed: `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `tests/purchasing/payables.test.ts` green on 2026-12-14 | Done (2026-12-14, wave 32, no migration). |

### System review 2026-12-15 (owner-authorised 2026-12-15: "fokus local dulu, review dan menyempurnakan keseluruhan sistem, melengkapinya base on research juga memaksimalkan uiux"; later the same day: complex tasks get their own page, never a modal; a button/action sweep; KlinikMu landing page, register, login and security flows; local only, no deploy while the host is down)

| ID | Risk | Scope and Allowed Paths | Done when | State |
|---|---|---|---|---|
| HYG-AUDIT-84 | R1 | DEL-3 local environment: Node 26.13.0 disappeared from the development machine twice (2026-12-08, 2026-12-14): `mise prune` deletes versions that no tracked config file selects, including versions installed only for `mise exec node@…` (mise docs `cli/prune`), and Node 26 ships without corepack, so the README's `mise exec node@26.13.0 -- <command>` had no pnpm. A project `mise.toml` pinning Node was tried and dropped: inside the repository it takes the developers' global npm CLIs (`claude`, `codex`, `wrangler`, installed under the global Node 24) off `PATH` (REVIEW HYG-AUDIT-84 round 1, reproduced). Instead the README gives a command that works without a config file (`mise exec node@26.13.0 pnpm@12.15.0 -- <command>`, self-reinstalling after a prune), and a drift test keeps `package.json` (`engines`, `devEngines`, `packageManager`), the `Dockerfile` (`NODE_IMAGE`, its pnpm install, every `FROM`) and `ops/pgbackrest/restore-drill.sh` on one Node and one pnpm. Allowed: `mise.toml`, `README.md`, `tests/platform/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `tests/platform/toolchain-pin.test.ts` green and failing on a changed pin; typecheck and lint green | Done (2026-12-15, wave 33, no migration). |
| HYG-AUDIT-85 | R2 | NFR-4 / GAP-13, owner request 2026-12-15 ("does every button do what it says"), L-BTN §5: the per-feature specs click only the controls their flows need. A runtime action sweep (`tests/ui/action-sweep.spec.ts`, the nav-sweep seed: 16 roles, synthetic tenant, throwaway database, 1440 px) takes every menu page once, with the first role whose menu holds it, opens every link in `<main>` (judged per role) and clicks every button, summary and tab on the live page after hydration, judging each by what happened: a navigation, a dialog, a server action, a download (an attachment or non-HTML body, not empty), native validation (the browser stopped an empty required form: that submit is not exercised, and the summary says so), a change inside `<main>` or a new overlay (a running clock excepted), the already-chosen option of a one-of-many group or the current page (`current`; a checkbox, switch or toggle must change), or an in-page anchor whose target exists. A control that did none of these is DEAD; a click or link that raised a page or console error, showed the error boundary or landed on the sign-in or lock page is ERROR, and so is a step the sweep could not finish or a page whose controls it cannot read. Disabled controls are listed with their reason when they have one (the summary counts those without, BTN-44); session-ending and external controls, and a confirmation whose question says it ends a person's sessions (ending a duty or membership, revoking a role or sessions: the sweep's own roles would be signed out, as a first run showed), are listed, never clicked. The report fails when a role has no signed-in state, a shard has no pages, a page has more than 200 controls (Jadwal Staf has about 150), the sweep stopped early or the budget ran out (`ACTION_SWEEP_BUDGET_S`, default 780 s counted from the seed's sign-in and checked per control, so no role starts after its 15-minute idle lock and a shard stays under the nightly's 1200 s cap). Four shards (`SHARD=1/4` … `4/4`, one `(then …)` note each in the header): one shard of two took 842 s of sweep, about 14 minutes from the seed, so `scripts/ui-nightly.sh` now runs every `(then …)` note of a header, not only the first, and `UI_NIGHTLY_PLAN=1` prints its run list without running it (`tests/platform/ui-nightly-plan.test.ts` pins the sweep's four runs, the two-phase spec and the default list). Row actions on seeded rows are a later task (L-BTN §5). Allowed: `tests/ui/action-sweep.spec.ts`, `scripts/ui-nightly.sh`, `tests/platform/ui-nightly-plan.test.ts`, `docs/ui-runs.md`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | all four shards PASS through `scripts/ui-run.sh` (no DEAD, no ERROR, every report flow true) with each shard's duration in the commit message; the nightly plan test and the shell-syntax test green; a DEAD or ERROR that is an app bug gets its own row; typecheck and lint green; independent review | Done (2026-12-15, wave 33). |
| HYG-AUDIT-86 | R3 | PR-13 / D-01 / D-04 clinical signing (system review UIA-01, UIA-02, UIB-05): Tanda Tangani signs the stored draft, so a doctor who typed SOAP or letter text and pressed it without saving signed, and locked, the older text. The sign button now waits while the sheet's SOAP form or the letter draft differs from what this page last stored or loaded ("Ada perubahan yang belum disimpan", with that form's Simpan button beside it; `src/components/ui/unsaved.ts` compares the editor with what it showed after its last saved answer, and only a new answer moves that, so a sheet shown again with Back, which `cacheComponents` keeps in `<Activity>`, stays held), and leaving or reloading with unsaved edits asks first (`beforeunload`; in-app links are not guarded; another tab's save is HYG-AUDIT-90). A refused SOAP save or correction and a refused letter save or correction keep what was typed (React resets every form after an action, refusals included; the editors now default to the typed values, BTN-09 for these forms), the sign stays held, and the refusal is repeated beside it. On the Lembar Pemeriksaan the plan comes before "Langkah berikutnya" in one column (DOM order; the three-pane layout keeps the step under the middle pane), the step names the plan items, and signing a visit without plan items asks once (signing locks the plan). Signing commands, actions and migrations are unchanged. Found by the first browser run and fixed here (scope expansion): after a successful save the shared `FormSelect` showed the previous stored value (React resets the form in the commit that carries the refreshed default, before the picker's reset listener sees it), so the SOAP template picker reverted on screen, held the sign, and a second save wrote the old value back; an uncontrolled `FormSelect` now follows its current default until the user picks, as a native field does, and a reset returns it to that. A second shared defect, found by the review re-run and fixed here: Radix Select also resets itself on its form's reset, to the value it had at mount, through `onValueChange`. A controlled picker took that as a pick on every reset (after a save the SOAP template picker went back to no template, its fields vanished and the sign stayed held), and an uncontrolled one did after Back, where the `<Activity>` reconnect re-adds Radix's listener after `FormSelect`'s (a save after Back wrote the Derajat the page had loaded with back over the stored one); `FormSelect` now ignores picks while its form's reset event is being dispatched (a capture-phase listener on the document keeps it), for React's reset and a reset button alike. Controlled pickers in forms that are not remounted after an answer (impor sheet, pasien baru, privasi permintaan, staf) now keep the user's pick after an action. The two specs record a failed check as `false` with its detail as a separate entry: a detail object in place of `false` passed the run judge (HYG-AUDIT-92). Allowed: `src/app/(app)/pemeriksaan/**`, `src/app/(app)/templat/**`, `src/components/ui/unsaved.ts`, `src/components/ui/form-select.tsx` (expansion), `tests/ui/pemeriksaan.spec.ts`, `tests/ui/templat.spec.ts`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `pemeriksaan` and `templat` browser specs green with the new flows (typed SOAP or letter text holds the sign until saved, the signed version holds the typed text, leaving with unsaved text asks, the one-column order, the zero-item question, the saved pick kept after the save, Back keeps typed text held and the untouched fields show what was stored, a refused save or correction keeps the typed text, the hold and the reason beside the sign, the save after Back keeps the stored pick, after a save the template picker and its picks stay as saved); the browser specs that use `FormSelect` (antrean-status, harga-cabang, staf-kredensial, staf, stok, layanan, antrean, satusehat, tagihan-server, pasien-baru, privasi-permintaan, impor-katalog-stok) still green; typecheck and lint green; independent review | Done (2026-12-15, wave 33). |
| HYG-AUDIT-87 | R2 | Shared form controls (found with HYG-AUDIT-86): `FormSegmented` (`form-segmented.tsx`), `FormDate` and `FormTime` (`form-date.tsx`) reset to the default captured by their previous render, as `FormSelect` did before HYG-AUDIT-86: in a form that is not remounted after each answer, a successful save that changes the stored value shows the previous value again, and the next save writes it back. Apply the HYG-AUDIT-86 rule (follow the current default until the user changes it; a reset returns to it), list the forms that use these controls with a stored default and no per-answer remount, and add one browser check per control where such a form exists. Radix primitives that reset themselves on their form's reset (the HYG-AUDIT-86 Select race): Checkbox (no caller) and Switch (one caller, not in a form); ToggleGroup, under `FormSegmented`, has no reset listener. Callers that can show the stale value (an action form with a stored default and no per-answer remount): the setting editor (`pengaturan/editor.tsx`, keyed by the version in force, so only a refusal: the typed time and Berlaku mulai fell back to the stored ones); Harga Cabang remounts its fields per answer (a regression check only); `FormSegmented` has no such caller, and `FormMonthPicker`, `FormDateTimePicker` and `FormDateRangePicker` have no reset listener (they keep the last value). Allowed: `src/components/ui/form-segmented.tsx`, `src/components/ui/form-date.tsx`, `tests/ui/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each changed control keeps a saved value after the save in a browser spec, or the task records that no caller can show the stale value; the specs that use the controls still green; typecheck and lint green | Done (2026-12-15, wave 33). |
| HYG-AUDIT-88 | R2 | PR-71 queue (system review UIA-03 part 1): on the Antrean board a called patient's Panggil Ulang started on the first room, not on the room she was called to, so a re-call sent her elsewhere unless the front office changed it. The room select of a called ticket now starts on that ticket's room. Part 2 ("Sedang dilayani" on the board) needs a `queue_board` change and stays in the review plan. Allowed: `src/app/(app)/antrean/forms.tsx`, `src/app/(app)/antrean/page.tsx`, `tests/ui/antrean-status.spec.ts`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `antrean-status` browser spec green with the new flow (her Panggil Ulang starts on Ruang Tindakan 2); `antrean` spec green; typecheck and lint green | Done (2026-12-15, wave 33). |
| HYG-AUDIT-89 | R3 | PR-19 money and session commands (system review BTN-02): Isi Saldo (`kasir/paket-saldo`), the request decision (`permintaan`) and Mulai Tindakan (`ruang`) kept their own copy of the retry rule, which took an idempotency conflict as a known answer: after an unknown outcome and an edit the form rotated its key, so a second post could go out under a fresh key (a top-up credited twice). They now use the kasir rule (`kasir/retry.ts` `known`, HYG-AUDIT-39): the key is kept until a known answer. Allowed: `src/app/(app)/kasir/paket-saldo/actions.ts`, `src/app/(app)/permintaan/actions.ts`, `src/app/(app)/ruang/actions.ts`, `tests/cashier/unknown-outcome-key.test.ts`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `tests/cashier/unknown-outcome-key.test.ts` covers the three actions (an idempotency conflict keeps the key); typecheck and lint green; independent review | Done (2026-12-15, wave 33). |
| HYG-AUDIT-90 | R3 | PR-13 / D-01 / D-04 (follow-up of HYG-AUDIT-86 review finding 3): Tanda Tangani compares the editor with what this page last stored or loaded, so with two tabs (or a page left open) tab A can sign the text tab B saved without showing it. The sign form posts the version the page showed (`examinations.updated_at`, the letter's version) and the signing transaction refuses when the stored version is newer ("Isi berubah sejak halaman ini dibuka. Muat ulang untuk melihat versi terbaru."), inside the same transaction as the sign (no check-then-sign gap; the expected version goes to the signing function, so a migration). Allowed: `src/app/(app)/pemeriksaan/**`, `src/app/(app)/templat/**`, `src/modules/clinical/**`, `drizzle/**`, `tests/clinical/**`, `tests/ui/pemeriksaan.spec.ts`, `tests/ui/templat.spec.ts`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | a database test signs with a stale version and is refused, with the current one and succeeds (exam and letter); the browser specs green; typecheck and lint green; independent review | Built on branch `audit-integ` (migration `0191`); on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-91 | R3 | PR-11 procedure consent (system review BTN-01): the signature was state of the component around the keyed capture form, so after a refusal the pad was blank but the old signature was still posted and Tanda Tangani stayed enabled: a consent could be recorded with a signature the pad no longer showed. The signature now lives inside the keyed form and clears with the pad after every answer; the chosen signer stays. From the review, the same rule (the posted signature is the one the pad shows, given over the text and by the signer shown): the form's key carries the consent text hash, so a re-render that changes the text in place clears a pad drawn over the old text (it slipped past the `plan_changed` check); switching Pasien/Wali clears the pad; a stroke ended by pointer cancel or lost capture is exported like one ended by pointer up, and a new stroke withdraws the posted signature until it ends; the pad, Ulangi and the signer wait while a capture is saving. Allowed: `src/app/(app)/persetujuan-tindakan/forms.tsx`, `tests/ui/persetujuan-tindakan.spec.ts`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `persetujuan-tindakan` browser spec green with the new flows (switching the signer clears the pad and the posted signature; a refused capture leaves no posted signature and Tanda Tangani disabled; signing again records the consent); typecheck and lint green; independent review | Done (2026-12-15, wave 33). |
| HYG-AUDIT-92 | R2 | NFR-4 / GAP-13 (found with HYG-AUDIT-86): the `scripts/ui-run.sh` judge fails a run only on a `false` flow, so a spec that recorded a failure-detail object in place of `false` passed: the pemeriksaan HYG-AUDIT-15 allergy flow since d9b3cf3d, and the HYG-AUDIT-86 flows until both specs moved to a `check` helper. Objects stay legal as measurements (public-pixels records `{hits, cookiePath}`), so the judge fails a flow whose value is an object or array with a `false` member (one level; the review found `shell.spec`'s failed-Keluar flow records `[url check, alert text]`), and `docs/ui-runs.md` states the rule. The judge moves from the `node -e` block to `scripts/ui-judge.mjs` (same verdict and output), so a unit test can call it. Allowed: `scripts/ui-run.sh`, `scripts/ui-judge.mjs`, `tests/platform/ui-judge.test.ts`, `docs/ui-runs.md`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | a report with `{a: true, b: false}` fails the judge and so does `[false, "x"]`, while `{hits: 1}` and a list of text pass (`tests/platform/ui-judge.test.ts`); the latest report of every spec under `coverage/ui-runs` re-judged with no new failure | Done (2026-12-15, wave 33). |
| HYG-AUDIT-93 | R3 | RES2-10, -20–23, -28 (DEC-219): KlinikMu's own site on the optional `SITE_HOST`. Host kind `site` in `src/lib/hosts.ts`: exact paths `/`, `/keamanan`, `/kebijakan-privasi`, `/robots.txt`, `/sitemap.xml` and the shared static assets; unset `SITE_HOST` = no site (existing environments unchanged); set, it must be a lower-case host[:port] distinct from the other three; the internal route `/klinikmu` is refused on every host and reserved as a tenant slug, and the site's `/robots.txt` and `/sitemap.xml` are refused on every other host (migration `0184_site_host`, parity with `RESERVED_SEGMENTS`). `src/proxy.ts` rewrites each site path to `src/app/klinikmu` (GET/HEAD only, no Server Action) with a per-response nonce CSP, `private, no-store`, `no-referrer`, nosniff and HSTS without `includeSubDomains`; the rewrite needs a server `HOSTNAME` Next does not rename (`scripts/ui-run.sh` serves with `localhost` and `SITE_HOST`), and with `SITE_HOST` and a loopback-IP `HOSTNAME` the startup check fails (`src/instrumentation.ts`: Next 16 keeps the process up and answers every request 500, the health check included); no `/favicon.ico` on the site host; indexing only with `DEPLOY_ENV=production`; access and audit claims scoped to the application. Pages: Beranda (RES2 §3.3.3 sections 1–9 under the claim gates: problem/solution pairs, per role, security summary, Cara mulai, Biaya "sesuai penawaran", Tanya jawab, closing CTA), `/keamanan` (the checkable list as the code does it today), `/kebijakan-privasi` (application data only, version `2026-12-15`; counsel review before production). SEO: titles 61–66 (convention 55–70) and descriptions 141–150 characters (120–155), `metadataBase` and canonical on `SITE_HOST`, noindex and `robots.txt` Disallow outside production, `sitemap.xml` on the site host only, JSON-LD Organization and WebSite from Profil Vendor (placeholder fields render nothing; PSE number and NPWP never). The "Ajukan Demo" links point to `/ajukan-demo`, built by HYG-AUDIT-94. Allowed: `src/lib/hosts.ts`, `src/proxy.ts`, `src/instrumentation.ts`, `src/app/klinikmu/**`, `drizzle/0184_site_host.sql`, `drizzle/meta/_journal.json`, `tests/platform/**`, `tests/isolation/surfaces.ts`, `tests/ui/site.spec.ts`, `tests/ui/seeds/site.seed.ts`, `scripts/ui-run.sh`, `docs/ui-runs.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `tests/platform/hosts.test.ts`, `tests/platform/hosts.spec.ts`, `tests/platform/per-request.test.ts`, `tests/isolation` and `tests/public/site.test.ts` green; `tests/ui/site.spec.ts` verdict PASS at 390/820/1180/1440 and 200 %; typecheck, lint and docs-check green; independent R3 review | Done (2026-12-15, wave 41, migration `0184_site_host`, `DEC-219`). |
| HYG-AUDIT-94 | R3 | RES2-20, -28, §3.3.4 (DEC-219): "Ajukan Demo" on `SITE_HOST`. `/ajukan-demo` form (`src/app/klinikmu/ajukan-demo`): Nama, Peran, Nama klinik, Kota, Jumlah cabang, Nomor WhatsApp, optional Email, Sistem sekarang and Catatan; a consent checkbox linking `/kebijakan-privasi`, stored with its time and `SITE_PRIVACY_VERSION`; the note "Jangan kirim data pasien"; a thank-you state (`?terkirim=1`) that says what happens next without promising times. A plain form POST to `/api/v1/site/ajukan-demo` (works without JavaScript: 303 back to the page with `terkirim=1` or `galat`/`kolom`, never a field value), enhanced with fetch and JSON so a refused field keeps the input and takes focus. The endpoint is site-host only (`src/proxy.ts`: POST only, no Server Action; refused on the app, booking and vendor hosts; `ajukan-demo` joins the reserved slugs) and checks, in order: the same origin, an urlencoded body (multipart 415, so no file) of a declared length up to 16 KiB, the client address (`TRUSTED_IP_HEADER` in production), the privacy policy version the page showed (a hidden `versi`; missing or another version: `galat=versi`, 409 or a 303 back, with a message to reload and read the new policy), the WhatsApp number, then Turnstile through `src/lib/turnstile.ts` (moved unchanged from the booking OTP route; tests stub `fetch`, local runs take the unconfigured path, never a live call); Turnstile's CSP allowances on this page alone and only with a site key; no analytics or pixel. Storage (migration `0185_site_demo_applications`, expand-only): `site_demo_applications` (vendor-owned, no tenant, with `source`) and `site_demo_application_events` (each state change or note), RLS on and no runtime table privilege; written only through `site_demo_application_submit` (SECURITY DEFINER, `clinic_app`, refused while a tenant context is bound), which validates and length-limits every field, refuses control characters (C0 and C1), bidi marks, overrides and isolates, the zero-width space, the line and paragraph separators, the word joiner and invisible operators, and U+FEFF (the joiners U+200C and U+200D stay: emoji are built with them) in every free-text field, takes only a plain address as Email (`^[a-z0-9._+-]+@([a-z0-9-]+\.)+[a-z]{2,}$`, the same pattern as the table check and the form; the console renders it as a `mailto:` link), names the first bad one, and enforces the quota on a keyed hash of the address's quota key (`hmacHex`, prefix `site_demo_ip:`; `ipQuotaKey` in `src/lib/turnstile.ts`: an IPv4 address whole, an IPv6 address by its /64, an IPv4-mapped one as its IPv4 address; the address is never stored): 5 per key in 24 hours and 100 from everyone per hour. Production precondition: before `SITE_HOST` is set, the site host is served only through a router with `cloudflare-only` and Authenticated Origin Pulls (the `booking-aop` TLS option), like the booking host `klinikmu.id`: the endpoint keys its quota and Turnstile's `remoteip` on `TRUSTED_IP_HEADER` (`cf-connecting-ip` in production), which a DNS-only router passes through from the client (DEC-185); the router is `HYG-AUDIT-100`. Vendor console: the nav item and both pages are named "Pengajuan Demo" (not "Pengajuan": the menu names the queue), for Pemilik Platform and Onboarding only; `/vendor/pengajuan-demo` (newest first, at most 200, counts and a state filter) and `/vendor/pengajuan-demo/[id]` (WhatsApp and email links, clinic, consent time and policy version, Ubah Status with a note, Riwayat) through `vendor_console_demo_applications`, `vendor_console_demo_application` (`vendor_guard`, 12 hours) and `vendor_console_demo_application_set` (`vendor_console_writer`, 10-minute step-up; a stale view is refused as `stale_state`), with `vendor_log` on every outcome, refusals included, and the authority re-check; the IP hash is never returned. States: Baru, Dihubungi, Demo, Penawaran, Ditolak, Jadi Tenant (any to any; the same state needs a note). Follow-up, not built: "Buat Tenant" pre-filling the create form from an application. The application holds none of the create form's legal entity, SAK, branch code or time zone, and its contact is the Owner only when the role says so, so a pre-fill would be a partial guess; it needs the owner's field mapping and a link from the application to the tenant it became (a later row). Allowed: `src/lib/hosts.ts`, `src/proxy.ts`, `src/lib/turnstile.ts`, `src/app/klinikmu/**`, `src/app/api/v1/site/**`, `src/app/api/v1/public/booking/otp/route.ts`, `src/app/vendor/**`, `src/modules/vendor/**`, `drizzle/0185_*.sql`, `drizzle/meta/_journal.json`, `tests/**`, `ARCHITECTURE.md`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `pengajuan-db`: `pnpm exec vitest run tests/vendor/demo-applications.test.ts tests/platform/turnstile.test.ts tests/platform/hosts.test.ts tests/rls/rls.test.ts tests/rls/vendor-authority.test.ts tests/vendor/team.test.ts tests/vendor/tree.spec.ts tests/isolation tests/public/site.test.ts tests/public/booking-step3.test.ts tests/public/booking-feedback.test.ts tests/public/booking.spec.ts tests/db/migrations.test.ts tests/db/expand-only.test.ts` green (definer validation and limits, the plain-address Email rule and the refused invisible characters, both quotas with an IPv6 /64 counted as one address, the endpoint's `galat=versi` refusal, RLS: anonymous and tenant-bound negative, a cross-tenant negative, vendor reads for platform owner and onboarding and refusals for support, vendor finance and the vendor auditor, every outcome logged; the structural lists and the definer allow-list updated); `ui-pengajuan`: `pnpm ui:run tests/ui/pengajuan-demo.spec.ts --build` verdict PASS (submit on the site, then the vendor list, detail and a state change, at 390/820/1180/1440 and 200 % text) and `pnpm ui:run tests/ui/site.spec.ts` still PASS; `src-scan`: `pnpm exec vitest run tests/platform/hosts.spec.ts tests/platform/production-edge.test.ts tests/platform/per-request.test.ts tests/vendor/host.test.ts tests/public/media.test.ts tests/public/pixels.spec.ts tests/public/tree.spec.ts tests/messaging/meta-route.test.ts tests/dec117/dec117-regressions.test.ts tests/auth/step-up.test.ts tests/ui/nav-sweep.spec.ts tests/ui/shell.spec.ts tests/ui/nfr4-regressions.test.ts tests/milestones/m9/nfr8-locale.test.ts tests/auth/link-token.test.ts tests/vendor/checklist-route.test.ts tests/vendor/allow-address.test.ts tests/observability/ops-db.test.ts tests/reporting/pr-33a.test.ts tests/reporting/pr-33b.test.ts tests/rls/harness-lock.test.ts tests/ui/foto.spec.ts tests/ui/situs.spec.ts tests/ui/tokens.spec.ts` green after the build (every test that imports `src/proxy.ts`, `src/lib/hosts.ts` or the vendor console route, or scans `src/` or `tests/`; `hosts.spec.ts` serves the fresh build); typecheck and lint green; independent R3 review | Done (2026-12-15, wave 41). |
| HYG-AUDIT-95 | R3 | PR-19 money and session commands (found by the HYG-AUDIT-89 review): (A) after an unknown outcome a form keeps its idempotency key, but a refusal returned before the database call (field checks, the key, blocked or stale context) still rotates `n`, so the form draws a fresh key and the next press posts again: a cash Isi Saldo whose "Uang diterima" is re-typed too low is refused, and the corrected press credits a second time. The same `next()` pattern is in `kasir/actions.ts` and in the other money helpers of `tests/cashier/unknown-outcome-key.test.ts`. A refusal before the database call keeps `n`: the key is either unused or the one to keep. A malformed key still rotates (it never reached the database, and only a remount draws a valid one; its copy, "Periksa kembali isian", names nothing the user could fix). (B) a response lost after the commit reaches the route's error boundary (`kasir`, `ruang`, `permintaan`, `persetujuan-tindakan` `error.tsx`), which says "Tidak ada yang berubah" while Coba Lagi remounts the form with a fresh key; confirm it in a browser and make the copy true for a failed action (the change may have been saved; reload to see it before repeating). (C, found by the R3 review) with `n` kept the form no longer remounts after a refusal, so the shared two-step `ConfirmSubmit` (`kasir/confirm.tsx`) also closes its question on the form's reset after an answer, focus back on its first button unless the user moved on; and the Catat Biaya sheet keeps its form while a save runs or an error shows (Tutup unmounted it, so a reopened form drew a fresh key after an unknown outcome). Allowed: `src/app/(app)/kasir/actions.ts`, `src/app/(app)/kasir/paket-saldo/actions.ts`, `src/app/(app)/kasir/tutup/actions.ts`, `src/app/(app)/piutang/actions.ts`, `src/app/(app)/keuangan/biaya/actions.ts`, `src/app/(app)/keuangan/buku-besar/actions.ts`, `src/app/(app)/keuangan/kewajiban/actions.ts`, `src/app/(app)/permintaan/actions.ts`, `src/app/(app)/ruang/actions.ts`, the `error.tsx` of those routes and of `persetujuan-tindakan`, `tests/cashier/unknown-outcome-key.test.ts`, one browser spec, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md`; by `expand-scope` after the review: `src/app/(app)/kasir/confirm.tsx`, `src/app/(app)/keuangan/biaya/forms.tsx`, `tests/ui/biaya.spec.ts` | every row of `tests/cashier/unknown-outcome-key.test.ts`, and the kasir payment, keeps `n` on a field refusal and on a blocked or stale context, and rotates it on a malformed key; a browser check that aborts the response of a committed Isi Saldo finds the uncertain copy (layout checks at 390/820/1180/1440 and 200%) and, after Coba Lagi, the balance grown once; `tests/ui/biaya.spec.ts`: a refused Batalkan Biaya closes its question with focus on its button, and after a refusal Tutup keeps the Catat Biaya form and its key; the browser specs of every `ConfirmSubmit` route green; typecheck and lint green; independent review | Done (2026-12-15, wave 33). |
| HYG-AUDIT-96 | R3 | PR-19 follow-up of HYG-AUDIT-95 (its R3 review): the same pre-database `next()` rotation remains in the `komisi`, `pembelian`, `stok`, `apotek` and `pendampingan` actions (for example Tandai Dibayar in `komisi/actions.ts`), and the error boundaries over those routes' actions (their own `error.tsx`, else `(app)/error.tsx`) still say "Tidak ada yang berubah". Apply the HYG-AUDIT-95 rule (a refusal before the database call keeps `n`; a malformed key rotates) and its lost-answer copy (read-only reporting boundaries keep theirs: a failed page load changed nothing). The Jurnal Manual, PPN and Setoran QRIS/EDC sheets keep their form on an error but not while a save runs, so Tutup pressed during a save that ends in an unknown outcome remounts them with a fresh key (`!open && !s.error` needs `&& !pending`: `keuangan/buku-besar/forms.tsx`, twice in `keuangan/kewajiban/forms.tsx`). Also: with `n` kept, an identical refusal pressed twice no longer re-inserts its `role="alert"`, so a screen reader may say nothing the second time; announce it again. Found while building it and in its R3 review: (1) (the review) React 19 resets a form after every action (`requestFormReset` before it runs, `form.reset()` when the answer commits), so with `n` kept a native checkbox or radio controlled by `checked` shows its mount value while the state keeps the choice, and the next submit sends the screen: Serahkan's handover checks (6 of 7 ticked, then 0 of 7 would be recorded, read from the code), the piutang refund destination (Tunai became Saldo, irreversible) and Barang kembali utuh, the Catat Biaya fund source, the Selesai Tindakan outcome, the komisi value kind, the permintaan kind, the Impor synthetic declaration. `defaultChecked` instead (React keeps it in step with the state), or `onReset` preventDefault where no picker listens for the reset (the Impor apply form, as its dry run form); `tests/ui/form-reset-checked.test.ts` lists every `<input checked>` in `src` with the reason it is safe or `HYG-AUDIT-103`. (2) (while building) Tutup or Batal unmounted a keyed form while a save ran or an error showed in kasir (Ajukan Void, Izinkan Mulai Sebelum Bayar, Refund DP) and ruang (Selesai Tindakan, Bahan Tambahan: a second click would create a second material request): `!s.error && !pending`, as the named sheets. (3) (while building) Impor Stok Awal's apply refusals keep `n`, so its apply alert (and the dry run's) re-inserts per answer. Allowed: those action, form and `error.tsx` files, the kasir, ruang, permintaan, piutang, keuangan/biaya forms, `src/app/(app)/_impor/sheet-view.tsx`, `src/components/ui/refusal-alert.tsx`, `tests/cashier/unknown-outcome-key.test.ts`, `tests/context/stale-context.test.ts` (the stok receive control now carries a supplier and a unit cost), `tests/ui/**`, `tests/rls/pg-listener.test.ts` (HYG-015: the piutang spec's read-back client, with its listener, joins the exempt list), `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each converted action has a row in `tests/cashier/unknown-outcome-key.test.ts` (a refusal before the database call and a blocked or stale context keep `n`, a malformed key rotates it); the boundaries' copy matches HYG-AUDIT-95; a browser check hears a repeated identical refusal (the alert re-announced); the form-reset scan green; for each form that could store a wrong value (apotek, piutang, biaya, ruang outcome, komisi, permintaan) a browser flow that changes the choice, is refused before the database, fixes the field, submits and asserts the stored value (ruang's identity and the Impor declaration only looped: the server checks them again); the whole `pnpm test`; typecheck and lint green; independent review | Done (2026-12-15, wave 35). |
| HYG-AUDIT-97 | R3 | ARCH-3 / SEC-21 follow-ups of HYG-AUDIT-93 (its round-4 review): (1) the app host allows any path whose first segment, as sent, does not have the tenant-slug shape (`SLUG`): dotted (`/ads.txt`, `/.env`), underscore (`/wp_login`), upper case (`/Masuk`), non-ASCII, over-long, or followed by a public page (`/a.b/perawatan`); Next matches routes exactly, so these reach the `(public)/[slug]` routes (a dotted name answered a 200 error page). Refuse them on the app host with the plain 404, checked after `SHARED`: every app route's first segment has the slug shape (the route manifest's only others are `[slug]`, `_global-error` and `_not-found`), and `/_next/image` is unused; record the rule in `DECISIONS.md`, since it constrains later root-level files (a manifest, `/.well-known/`, an icon). (2) `/favicon.ico` is in `SHARED`, but the build has no icon, so on the app, booking and vendor hosts it falls through the same way: drop it from `SHARED` until an icon ships (and the app branch's `pathname === "/favicon.ico"` in `src/proxy.ts`, then dead, and the `hosts.ts` comments). (3) `src/lib/object-store/config.ts` says the startup call in `src/instrumentation.ts` "stops the server before it serves a request": false for the app server, which answers every request 500 (Next 16.4 keeps the process up after `register()` throws); its line-2 "refuses to start" holds for the worker (it exits 1). (4) `OBSERVABILITY.md` app-down first checks: a startup-check failure (partial `OBJECT_STORE_*`, an object store without `KEK_FILE`, `SITE_HOST` with a loopback-IP `HOSTNAME`) shows as 500 on every request with "Failed to prepare server" in the log, while the log still says Ready. Allowed: `src/lib/hosts.ts`, `src/proxy.ts`, `src/lib/object-store/config.ts`, `DECISIONS.md`, `tests/platform/hosts.test.ts`, `tests/platform/hosts.spec.ts`, `OBSERVABILITY.md`, `ARCHITECTURE.md`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `tests/platform/hosts.test.ts`: `/ads.txt`, `/.env`, `/wp_login`, `/Masuk`, `/a.b/perawatan` and `/favicon.ico` refused on the app host, `/favicon.ico` on the booking and vendor hosts, and every staff path and `/_next/static/…` still allowed; `tests/platform/hosts.spec.ts`: `/ads.txt` on the app host answers `[404, "refused"]`; the comment and the `OBSERVABILITY.md` entry say what the server does; a `DECISIONS.md` row states the app-host rule; typecheck and lint green; independent review | Built on branch `audit-integ`; on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-98 | R2 | NFR-4 build hygiene (found by the HYG-AUDIT-95 review): Tailwind has no source rule, so it scans every file outside `.gitignore` except the kinds it always skips (binaries, CSS, lock files): `tests/`, `scripts/`, `docs/` and the root Markdown files included. A class-like word there ships as CSS: a spec that set a zoom utility's class name on `<html>` to measure 200% text shipped that utility (about 4× text), and this row's own wording would ship it again. Limit the scan to `src` with `@import "tailwindcss" source("../")` in `src/styles/tokens.css` (`@source not` would have to list every path outside `src`). One file outside `src` stays a source (found by the review): `tests/ui/nfr4-regressions.test.ts`, whose rendered mode (`RUN_UI=1`) styles a hand-written fixture with the built CSS, so its fixture classes must still be built; that check now first asserts the fixture's own pill colour, because unstyled it passed every contrast check (black on white). Allowed: `src/styles/tokens.css`, `tests/ui/nfr4-regressions.test.ts`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | after a build, a probe word found only outside `src` (for example a utility name written only in `TASKS.md`) has no rule in `.next/static/chunks/*.css`, and the built CSS selectors before and after differ only by classes that appear in no `src` file and not in that test; the NFR-4 rendered mode (`RUN_UI=1`) green, and red on a build without that source; typecheck, lint and build green; independent review | Done (2026-12-15, wave 34). |
| HYG-AUDIT-99 | R2 | NFR-4 harness safety (found by the HYG-AUDIT-85 review): `scripts/ui-run.sh` starts the production server with the caller's environment and unsets only the database URLs, so a developer shell that holds an outside service's configuration (object store, alert webhook, WhatsApp/Meta, SATUSEHAT, Turnstile secret, …) would point a browser run, and the action sweep's clicks, at that service. Both: the caller's `OBJECT_STORE_*`, `WHATSAPP_*`, `ALERT_WEBHOOK_*` and `TURNSTILE_*` variables are dropped before the build, the seed, the server and the spec start (a seed runs app code too: the ekspor seed runs the export worker), and so are the caller's database URLs (the run brings its own; review), and the server starts from an allow-list (`env -i`: system variables, the harness's own and the run's `VAR=value` arguments), so a browser run reaches only the mock adapters; an explicit `VAR=value` still passes (the booking spec's G-07 Turnstile test key). Allowed: `scripts/ui-run.sh`, `tests/platform/**`, `docs/ui-runs.md`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | a structural test lists each outside-service variable the server reads (`src/**`) and fails when `ui-run.sh` would pass one through; one browser spec green after the change; typecheck and lint green; independent review | Done (2026-12-15, wave 34). |
| HYG-AUDIT-100 | R3 | G-07, DEC-138 (5), DEC-185, DEC-219: follow-ups of HYG-AUDIT-94 (its R3 review). (a) A production edge router for `SITE_HOST` with `cloudflare-only` and Authenticated Origin Pulls (the `booking-aop` TLS option), like the booking host `klinikmu.id` (`deploy/production/compose.yaml`, `deploy/production/traefik/klinikmu-edge.yaml`): the site endpoint keys its quota and Turnstile's `remoteip` on `TRUSTED_IP_HEADER` (`cf-connecting-ip` in production), which a DNS-only router passes through from the client (DEC-185, `src/app/vendor/_lib/server.ts`), so `SITE_HOST` stays unset until this router exists. Also the `TRUSTED_IP_HEADER` comment in `deploy/production/compose.yaml` (lines 60–63), which still says only the booking-host routes read it. (b) `verifyTurnstile` (`src/lib/turnstile.ts`) checks the `hostname` in Cloudflare's siteverify answer against the host the request came to: the booking host and the site share one site key, so a token solved on one is accepted on the other; both callers pass their host (the site route `src/app/api/v1/site/ajukan-demo/route.ts` too). (c) The booking per-IP quota (`src/modules/public-site/booking/db.ts`, `hmacHex('ip:' + address)`) counts an IPv6 address by its /64 like the site (`ipQuotaKey`, `src/lib/turnstile.ts`): today anyone holding an IPv6 /64 rotates through it past the limit. Allowed: `deploy/production/**`, `src/lib/turnstile.ts`, `src/app/api/v1/public/booking/**`, `src/app/api/v1/site/**`, `src/modules/public-site/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | the edge config tests green with the `SITE_HOST` router (`cloudflare-only`, `booking-aop`): `tests/platform/production-edge.test.ts`, `tests/platform/production-compose.test.ts` and `deploy/production/traefik/check-dynamic.sh`; the `deploy/production/traefik/edge-drill.sh` drill recorded with the site host among its cases; `tests/platform/turnstile.test.ts`: an answer whose `hostname` is not the request's host is refused (`fetch` stubbed, no live call); a booking quota test: two addresses in one IPv6 /64 share the per-IP limit and another /64 does not; typecheck and lint green; independent review | Built on branch `audit-integ` (the repository parts of (a), (b) and (c)); on `main` since 27 December 2026 (PR 45). Open: the owner names the `SITE_HOST` domain, and the host steps of `deploy/production/README.md` Edge step 7. |
| HYG-AUDIT-101 | R2 | NFR-4 harness, wave 41 on wave 34: after the rebase, `tests/platform/ui-run-env.test.ts` (HYG-AUDIT-99) fails on wave 41's reads `SITE_HOST` and `HOSTNAME` (`src/lib/hosts.ts` `siteHostnameError`), and its server-start patterns expect `node server.js` where wave 41 starts `node --dns-result-order=ipv4first server.js`. Classify both as INTERNAL (a host label, and the bind address the harness sets) and accept node flags before `server.js`. The rebased `scripts/ui-run.sh` keeps the `env -i` allow-list and passes `SITE_HOST` and `HOSTNAME=localhost` explicitly. Allowed: `tests/platform/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `ui-run-env` green; the `/proc` proof on the rebased runner; the site, Ajukan Demo, public booking and vendor specs on the `env -i` server; the action sweep's four shards; typecheck and lint green; independent review | Done (2026-12-15, wave 41). |
| HYG-AUDIT-102 | R2 | NFR-4 test hygiene (HYG-015), found by PR #37's CI `49489705035`: the site and Ajukan Demo browser specs (HYG-AUDIT-93, -94) open a raw `pg.Client` without an `error` listener, so a backend terminated while the client is idle fails the run as an unhandled error, and `tests/rls/pg-listener.test.ts` refuses the construction. They run under plain node, which cannot load `tests/rls/harness`, so like the booking and stok specs each attaches its own listener and is exempt from the structure scan; in every exempt browser spec, each raw client's variable name must carry an `.on("error", …)` call (read from the AST and matched by name, so a commented or quoted listener, or `req.on("error")`, never counts). Allowed: `tests/rls/pg-listener.test.ts`, `tests/ui/site.spec.ts`, `tests/ui/pengajuan-demo.spec.ts`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `pg-listener` green, its planted controls (a commented, quoted or other-object listener, an unassigned client) refused; the site and Ajukan Demo specs PASS; typecheck and lint green; independent review | Done (2026-12-15, wave 41). |
| HYG-AUDIT-103 | R3 | PR-19, PR-38, NFR-1 (found by the HYG-AUDIT-96 R3 review): the same React 19 form reset outside the HYG-AUDIT-95/-96 forms. A native checkbox or radio controlled by `checked` in a form that survives its action shows its mount value after the reset and sends it on the next submit. The sites `tests/ui/form-reset-checked.test.ts` lists, by exposure: forms not keyed on `n`, which survive every answer (katalog and layanan DP, pendampingan same-fact and no-allergy; the same-fact box has no `name`, so only the screen diverges); pengaturan `editor.tsx` (`Field` renders the inputs inside the SettingEditor form, not keyed on `n`: it stays mounted after a refusal, a save closes it); privasi cross-border (survives only an unknown outcome); and seven latent sites whose actions move `n` on every answer today, so the keyed form remounts (katalog harga cabang mode ×2, keluhan kind, persetujuan-tindakan signer, satusehat mode ×2 and confirmation): they break only if their action adopts the `HYG-AUDIT-95` keep-`n` rule. The scan does not cover a controlled native `<select value>`, `formAction` on a button of a form without `action`, what an `onReset` handler does, or `checked` passed through a wrapper component or spread props (the Radix Switch in saya/tampilan, outside any form); none is a live site today. Per site: does the form survive an action (not keyed on `n`, or `n` kept)? Then `defaultChecked`, or `onReset` preventDefault where no picker listens for the reset (persetujuan-tindakan: React's reset puts the signer radios back while the guardian fields stay, `HYG-AUDIT-91` review); move every entry of the scan's list to fixed or safe. Allowed: those form files, `tests/ui/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | no `HYG-AUDIT-103` entry left in the scan's list; per changed form a browser flow (choice changed, a refusal or a second save, the stored value asserted); typecheck and lint green; independent review | Built on branch `audit-integ`; on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-105 | R3 | SEC-7 / IAM-1 sign-in hygiene, found during the 2026-12-15 local presentation demo (a scripted vendor sign-in stalled; the server-rendered sign-in was a bare `<form class=…>`): 32 `<form>`s in 19 files declared neither `method` nor `action`, so until React hydrates each is a GET form, and an early click, a password manager's auto-submit or a slow network sends every named field in the address (the address bar, the browser history, a reverse proxy's access log; the `Referer` is not a path, every app and vendor page sends `Referrer-Policy: no-referrer`). Exposed: the staff and vendor sign-in (email, password), Verifikasi (2FA code), Aktifkan 2FA's first step (password), the security panel (current and new password, code) and the vendor console forms (an owner's name and email, billing amounts, reasons); five more mount only after client state or an effect (Aktifkan 2FA's code step, the vendor invitation, a checklist row edit, a session extension, a lifecycle request), so they had no such window. Each gets `method="post"`: after hydration nothing changes (31 submit through an `onSubmit` whose first statement is `preventDefault()`; the read-only Otomasi scenario form has only disabled fields and no submit control); before it the app host answers the URL-encoded POST with the page again (Next.js runs no Server Action for it) and the vendor host refuses it with its plain 404 (SEC-21). From the review: a string `action` without a method is a GET too. ListPage's search (`templates.tsx`) and Jual Cepat's product search now say `method="get"`, and the SATUSEHAT NIK lookup form takes a function only (its type also allowed a URL; production passes a function). `tests/ui/form-method.test.ts` reads every `<form>` in `src` with the TypeScript checker and accepts `method="post"`, an `action` that is a function by its type (an index lookup can be undefined), or a listed GET form with its listed fields, where a component tag without a `name` counts as `<Tag>`, a spread inside the form as `{...}` and raw HTML (`dangerouslySetInnerHTML`) inside it as `{html}`; a tag named `form`, or whose type can be the string "form" (the literal, a union or an intersection holding it, any string type, `any`, or a type parameter whose constraint can be), in any case, counts as a form; a bare form, a string `action`, a function `action` not written exactly `action` (React drops it), a spread on the form, `formMethod`, a string `formAction`, a form's `method` or `action` or a button's `formAction` written twice (attribute names in any case; a `name` written twice is listed as `{name,name}`), a JavaScript file under `src` (the compiler does not type-check it, so its types prove nothing), a file under `src` the compiler can read (every `.ts`, `.tsx`, `.js`, `.jsx` and their `.m` / `.c` forms, a dot-directory such as `app/.well-known`, a `.min.js` and a file or directory linked in included) that imports, re-exports, `import()`s or `require()`s a module the compiler resolves to a form file of next (next/form) or radix-ui (its Form, from @radix-ui/react-form, and the Primitive of radix-ui/internal and @radix-ui/react-primitive), by name when it does not resolve, radix-ui's Form or all of radix-ui, and an unlisted `form="…"` attribute fail. Not claimed: a form built or changed outside JSX (`createElement`, `cloneElement`); a field inside JSX that a call or a variable returns; what a component inside a GET form renders (the test names what each sends, nothing checks it); a `formMethod`, `formAction` or `form` carried by a spread; the fields a caller passes through ListPage's `search` or the report view's `keep`; a type that is wrong about a value (a cast, a non-null assertion, a suppressed type error such as `@ts-expect-error`, a type a package declares); a module name that is not a string literal; a module loaded through another name (an alias of `require`, `createRequire`); what code outside `src` renders or passes to a component in `src` (it is not read, and a JavaScript file there is not type-checked); what a listed field holds (the list pins its name, not an input's type or what is typed in it); a form package installed after this test. `tests/ui/form-method.spec.ts` submits both sign-ins with JavaScript off. Allowed: the 19 form files, `src/components/templates/templates.tsx`, `src/app/(app)/kasir/jual-cepat/page.tsx`, `src/app/(app)/satusehat/nik-lookup.tsx`, `tests/integrations/satusehat/lookup-unit.test.ts`, `tests/ui/form-method.test.ts`, `tests/ui/form-method.spec.ts`, `tests/ui/auth-screens.mjs` (review r5: its expected 401s), `tests/ui/tenant-provisioning.spec.ts` (review r5: a wait), `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `form-method` green with its planted controls and red on the base (the 32 bare forms and the 3 with a string or string-typed `action`); the form-method spec red on the base (the email and the password in the address) and green on the fix; typecheck, lint and docs green; independent review; before the wave merges, the auth-screens, vendor, vendor-team, tenant-provisioning and vendor-tagihan specs and the unit suite PASS | Done (2026-12-16, wave 42). |
| HYG-AUDIT-106 | R3 | PR-76 / DEC-060 (found by the HYG-AUDIT-105 review; on `main` since T-076): Kasir ▸ Paket & Saldo searches a patient through ListPage's search, a GET form, so the name or No. RM lands in `/kasir/paket-saldo?cari=…`: the address bar, the browser history and the access logs of the proxy in front. PR-76 sends patient queries in the request body, excluded from logs. The search becomes a Server Action form (POST) like Pasien ▸ Daftar Pasien: the query and the hits live in the action's state, the address stays `/kasir/paket-saldo`, and a `cari` in an old link is ignored. A static test lists ListPage's search callers and decides each (staff and supplier names in `/staf?cari=` and `/pembelian/pemasok?cari=` included), so a patient search never takes that road again. The spec has one JavaScript-off flow: the HYG-AUDIT-105 review read in Next.js that a Server Action form submitted before hydration is refused (`Origin: null` under `no-referrer`), which leaks nothing but is not yet observed. Allowed: `src/app/(app)/kasir/paket-saldo/**`, `src/components/templates/templates.tsx`, `src/app/(dev)/dev/templat/page.tsx`, `tests/ui/form-method.test.ts`, `tests/ui/paket-saldo.spec.ts`, `tests/packages/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | the paket-saldo spec finds a patient by name and by No. RM with no query in any request URL, shows the minimum-length, no-match and refusal states, and is red on the base; the role rules of the page unchanged; typecheck, lint, docs and the unit suite green; independent review | Built on branch `audit-integ` (`src/app/(app)/kasir/paket-saldo/search-action.ts`); on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-107 | R2 | Owner request 2026-12-16 (dotfiles `codemap`; DEC-151 docs layout): the repository has no table of contents of its code, so every agent session scans the tree to find where a feature lives, and the `ARCHITECTURE.md` System map still describes wave 22 (migrations to `0181`). A root `CODEMAP.md` in the dotfiles format links every module, route group, script and test area with its rule, and is searchable with `codemap --find`; `AGENTS.md` points to it and asks for `codemap --changed <base>` / `codemap --check` at the end of a task; `pnpm docs:check` requires the file and runs `codemap --check` where the tool is installed (CI has no dotfiles, so it says SKIP there). `ARCHITECTURE.md` is brought to the code at `08d12146`: header and stack, the System map diagram (site host, Turnstile, AutoLaris mock, executor pool), Selected capabilities and the rows the code contradicts. Allowed: `CODEMAP.md`, `ARCHITECTURE.md`, `AGENTS.md`, `scripts/check-docs.mjs`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `codemap --check` passes; ten plain-language lookups (English and Indonesian) rank the owning path first; `docs:check` passes with codemap installed, fails when codemap fails and says SKIP without it; every corrected ARCHITECTURE row cites the code it was checked against; independent review | Done (2026-12-16, wave 43). |
| HYG-AUDIT-108 | R3 | NFR-2 / PR-33 (found by the 2026-12-15 local demo: Ringkasan Owner was slow to open): on the demo clinic (782 visits; measured again 2026-12-16) its 28 KPI reads took 103 s, and for a 7-day window K2 took 8.7 s, K5 15.7 s and K7 8.1 s, because `subledger_movements` (0174) scanned every invoice line of the tenant for each treatment execution and called `package_plan_service` for each line without a plan item (10.1 of its 10.8 s), K2 and K7 read every day ever recorded for a 7-day window, and K5 read the whole ledger twice; and every dashboard reader took the tenant's exclusive `staff_access` lock (`dashboard_actor` → `tenant_actor_lock`), so a 28-read page held up every clinic writer until it ended. Migration 0186 adds `subledger_performance` (the delivered values of a time window, joined on the visit with a new `invoices (tenant_id, visit_id)` index), rewrites `subledger_movements` with identical rows (performance arm through it; joins where it scanned per row; the local day once), gives `kpi_k2_facts` a window that K2 and K7 use (the digest keeps the all-days call), reads the movements once for K5, turns JIT off on these readers, and makes `dashboard_actor` judge the actor with `approval_actor` (wall clock, no lock: DEC-220). No table, figure, role or route changes. Allowed: `drizzle/0186_dashboard_reads.sql`, `drizzle/meta/_journal.json`, `src/modules/cashier/schema.ts` (the index), `tests/accounting/**`, `tests/tax/vat-delivery.test.ts`, `tests/import/import.test.ts`, `tests/milestones/m8/m8-flow.test.ts`, `tests/rls/authority-clock.test.ts`, `tests/rls/rls.test.ts`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md`, `DECISIONS.md`, `ARCHITECTURE.md` (added after review round 3) | the 0174 / 0131 bodies and the new ones return the same rows for every fixture tenant of the ledger, accounting, VAT-delivery, opening-import and M8 suites (ledger, K2 facts of every day, the one-day window of every day with K2 facts and of the days either side, the all-days window), again after an execution is returned to a package session (which must remove its row from the old body) and after a delivery is moved to 20:00 UTC (whose local day must then differ from its UTC day), inside the rolled-back transaction; each of the five fixture files (ledger, accounting, VAT delivery, opening import, M8) asserts the arms it reaches; the dashboard and report readers refuse an actor ended before the call and answer while a writer holds `staff_access`; expand-only, typecheck, lint, docs and the unit suite green; the demo-clinic timings recorded; independent review | Done (2026-12-16, wave 44). |
| HYG-AUDIT-109 | R3 | NFR-2 / PR-33 (found by HYG-AUDIT-108 on a scratch copy at 40 times the demo volume: 31,280 visits on one tenant, about 104 days at NFR-2's 300 visits a day): with 0186 the owner summary's 28 KPI reads take 12.7 s in all (K5 2.0 s, K17 1.1 s, K4 0.9 s, each K1, K2 and K3 read 0.1 to 0.6 s), K9 (recommendation to selection) takes 168 s for one day, K11 (a new patient's second visit within the SET-22 days) 31 to 43 s, K5 2.6 to 2.8 s, and K2 and K7 1.9 s for 31 days. K9 runs a branch-price and a selection subquery for every plan item of the tenant, and `selection_items` has no index starting with `(tenant_id, plan_item_id)`; K11 looks for a second visit with an EXISTS over the whole visits CTE for every first visit, and reads SET-22 per row; K5 reads the whole sub-ledger (`subledger_movements`); the digest reads the K2 facts of every day (`kpi_k2_facts(v_t)`, 3.8 s there) for one day; K7's cost parts read every day; K4 and K17 are a stock at the period's end, computed from every row up to it; and Ringkasan Keuangan also calls `subledger_rollforward` and `recon_report`, which each read the whole sub-ledger and take the `staff_access` lock (DEC-220 left them unchanged). NFR-2 asks for a dashboard p95 under two seconds at 5 branches and 300 visits a day and names no history depth, and a reader that reads every day grows with the history, so a pass at one depth does not hold at a longer one. Window each reader whose definition allows it, so that its cost follows its window and not the history; let each reader compute only the rows its definition uses (K5 computes every sub-ledger and keeps four of them; 0186 did this for K2 with `subledger_performance`) and each page compute the rows its readers share once (Ringkasan Keuangan computes the whole sub-ledger in K5, in the roll-forward and in `recon_report`); and index what remains (an index also declared in its table's Drizzle schema). If a page's reads still cannot fit without a stored balance or aggregate, which would supersede DEC-121 (computed on read; no table, no stored aggregate, no refresh job), the task stops there as BLOCKED: it records each reader's p95 on that page and the part of its definition that needs every row, and asks for that decision; a stored balance then gets its own task, with its job and a cross-tenant negative test. Allowed: one new migration, `drizzle/meta/_journal.json`, `src/modules/*/schema.ts` (index declarations only), `src/modules/reporting/**`, `src/modules/accounting/subledgers/**`, `src/app/(app)/ringkasan/**`, `src/app/(app)/keuangan/ringkasan/**`, `src/app/(app)/hari-ini/ringkasan/**`, `src/app/(app)/pasienku/**`, `tests/reporting/**`, `tests/accounting/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md`, `ARCHITECTURE.md` | on a synthetic copy with 5 branches holding a year at NFR-2's rate (about 110,000 visits on one tenant; HYG-AUDIT-108's 40-times copy kept the demo's branches, so this copy's method is recorded with it), the reads each dashboard page makes (`/ringkasan/owner` with its branch pages, `/ringkasan/cabang`, `/ringkasan/cs`, `/ringkasan/admin-pusat`, the six role homes of `/ringkasan/peran`, `/pasienku`, `/hari-ini/ringkasan`, `/keuangan/ringkasan`), made as the page makes them (the owner page's attention reads included), take under 2 s in all at the 95th percentile of 200 runs (the statistic `tests/milestones/m9/nfr-probes.mjs` uses for NFR-2), this is the reads' share of NFR-2 only, not a page's p95 (session, context and rendering included), which the M9 probe measures for the one page set as `M9_PERF_PATHS.dashboard` and for no other page; every reader whose SQL changes returns the same rows as before for every fixture tenant; independent review | Built on branch `audit-integ` (migration `0187`); on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-110 | R3 | Spec `11` money rules (found by the HYG-AUDIT-108 review; on `main` since 0121): `subledger_movements` rebuilds the VAT of an interrupted treatment before the VAT cutover with a numeric division that the bigint result rounds (0174 body, kept by 0186), while its writer truncates (0121:352), so the reconstruction can differ by up to 1 rupiah per interruption, and a value under 0.5 comes back as an amount-0 row (the final `amount <> 0` compares the numeric before the bigint cast). The `dashboard_kpi` drill rows are ordered by a key that ties (a K5 settlement and its VAT row). Make the reconstruction truncate as the writer does, with a fixture that shows the 1-rupiah case, and give the drill rows a total order. Allowed: one new migration, `drizzle/meta/_journal.json`, `tests/accounting/**`, `tests/reporting/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | a fixture interruption whose VAT has a fraction gives the writer's amount in the ledger; drill rows in one order every call; the HYG-AUDIT-108 equality check updated to the corrected body; independent review | Built on branch `audit-integ` (migration `0235`); on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-112 | R2 | SEC-10 supply chain (CI's `pnpm audit --prod` gate), found by PR #38's CI `49812071334` (2026-12-16): advisory GHSA-rfgr-cjwv-66j6 (node-semver, Regular Expression Denial of Service in range parsing, moderate) fails the audit step for every branch, through semver 7.8.5 (next › sharp) and 6.3.1 (next › styled-jsx › @babel/core and its @babel/helper-compilation-targets). The lockfile moves both within their declared ranges to the patched 7.8.6 and 6.3.2 (`pnpm audit --fix=update`); `package.json` and `pnpm-workspace.yaml` do not change. Allowed: `pnpm-lock.yaml`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | `pnpm install --frozen-lockfile` passes; `pnpm audit --prod` finds no known vulnerability; typecheck and lint pass (lint loads the eslint plugins that take the new versions); sharp loads through next with semver 7.8.6; independent review; the PR's CI green (it also runs the unit suite and the build) | Done (2026-12-16, wave 43; PR #39 CI 49830240853 green) |
| HYG-AUDIT-113 | R3 | DEL-4 (rollback = redeploy the previous image; migrations backward compatible), found by the wave 43 review, not yet run: a rollback to an image older than the newest applied migration likely fails. The previous image's `migrate` step throws `applied migration … has no file in drizzle/` (`src/db/migrate.ts`, the drift check), the migrate entrypoint runs with `set -eu` (`deploy/staging/roles-entrypoint.sh`, staging and production), and `app` and `worker` start only after it completes successfully (`deploy/*/compose.yaml`), while `RELEASE.md` (Rollback procedure) says the previous image's `migrate` "finds nothing to apply". Prove it on a scratch database first (apply the newer migrations, run the older image's migrate), then fix the smaller side (what `migrate` does on a rollback, or the runbook) and correct `RELEASE.md`, the header of `scripts/release-rollback.mjs` ("never touches the database") and `CODEMAP.md`. Allowed: `src/db/migrate.ts`, `deploy/staging/roles-entrypoint.sh`, `deploy/staging/compose.yaml`, `deploy/production/compose.yaml`, `scripts/release-rollback.mjs`, `RELEASE.md`, `CODEMAP.md`, `tests/db/`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | a scratch drill rolls back across a release that added a migration and reaches healthy `app` and `worker` (or the runbook's stated alternative is drilled); `RELEASE.md` says what `migrate` does on a rollback; typecheck, lint, the unit suite; independent review | Built on branch `audit-integ`; drill `tests/db/rollback-drill.sh`; on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-114 | R3 | PR-14, PR-15, PR-19, PR-21, PR-22, `DEC-090`, `BILL-1`, `BILL-14`, `BILL-27`: money follows what was refunded, delivered and paid (defects of the 2026-12-23 system review, reproduced first). A refunded treatment or paid addition does not start and a pending cash refund holds the start until it is decided; a treatment without a payment, package session, released addition or free redo does not start; a visit does not close over a performed, counted treatment that nothing pays for; a refund cancels the waiting dispensing of the refunded line only, also for visit products; two partial returns go back to their own batch and depot; a refund approved while the treatment runs reverses revenue; a goodwill refund before performance leaves the line's liability at 0; a receivable paid in full withdraws its waiting write-off request; an imported opening deposit can be attached to an appointment (Kasir, Paket & Saldo, DP Booking). Not built, owner: undoing a patient merge after money moved, a DP held when the service was never billed, a second bill after a full refund. Needs `0187` (`HYG-AUDIT-109`) first. Allowed: `drizzle/0188_refund_follows_money.sql`, `drizzle/meta/_journal.json`, `src/modules/cashier/deposits/**`, `src/modules/pharmacy/**`, `src/app/(app)/{apotek,hari-ini,kasir,piutang,ruang}/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each defect has a test that fails without `0188` and passes with it; cross-tenant, other-branch and role refusals of the deposit form tested; RLS and isolation suites, the unit suite, typecheck and lint green; browser specs dp-awal, antrean-status and paket-saldo green; independent review | Built on branch `audit-integ` (migration `0188`); on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-115 | R3 | PR-23, PR-25, PR-26, spec `11`, `DEC-143`: ledger and commission corrections (defects 34, 36, 37 and 38). A BC attributed after a cheaper substitution or a refund is not paid the removed commission again; a package close clears the paid but unused dearer-substitution difference from the liability its payment was credited to, also when the reversed VAT exceeds the package's remaining money; the journal CSV is selected, dated and ordered by booked date and gains `tanggal_transaksi`; the sub-ledger roll-forward cuts each row at its own branch's midnight. Not built, owner or accountant: defects 33 (rules that never pay) and 35 (deduction recovered from a batch), and closes already posted. Found then and repaired by migration `0207`: a package close that moves no money but reverses VAT posted nothing, and a dearer difference refunded before its session was still recognised as revenue. Allowed: `drizzle/0189_ledger_commission_fixes.sql`, `drizzle/meta/_journal.json`, `src/modules/accounting/ledger/**`, `tests/accounting/**`, `tests/commission/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each defect has a test that fails on the old function bodies and passes on the new; ledger and sub-ledger agree in every scenario; accounting, commission, RLS and isolation suites, typecheck and lint green; independent review | Built on branch `audit-integ` (migration `0189`); on `main` since 27 December 2026 (PR 45). The package-close split stays a draft under accountant evidence A-02. |
| HYG-AUDIT-116 | R3 | PR-10, PR-13, PR-14, PR-16, PR-17, PR-45, PR-74, `CLIN-019`, `DEC-074` (1): stock and clinical corrections (defects 39, 41, 42 server side, 45 and 46) with `HYG-AUDIT-90`. A transfer whose source batch is recalled, quarantined or in temperature excursion is not received; a lapsed opened vial never turns back into sealed stock and is refused when it had lapsed before the treatment started; a plan change or substitution on an item already started, stopped or finished on the visit is refused at proposal and at approval; the letter PDF prints the signature in branch time; an allergy cleared by mistake can be put back in the same unsigned examination (the button is a form follow-up). Not built, owner: an allergy when no BC did the intake (40), handing over an examination (43), writing off a supplier credit (49). Allowed: `drizzle/0190_stock_clinical_fixes.sql`, `drizzle/0191_sign_shown_version.sql`, `drizzle/meta/_journal.json`, `src/modules/clinical/**`, `src/modules/documents/**`, `src/modules/inventory/materials/**`, `src/app/(app)/{pembelian,pemeriksaan,permintaan,ruang,templat}/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each defect has a test that fails without the migrations and passes with them; a start and an approval at the same moment let only one through; cross-tenant cases; RLS and isolation suites, typecheck and lint green; browser specs pemeriksaan and templat green; independent review | Built on branch `audit-integ` (migrations `0190` and `0191`); on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-117 | R3 | PR-2, PR-6, PR-71, PR-83, `DEC-051`, `DEC-054`, `IAM-16`: the front desk and online booking respect live appointments (defects 3, 5, 9, 10, 30 server side, gap 3 in part). A walk-in for a patient who has an appointment at that branch today is refused with its time and service, unless the user opens a separate visit (audited); a branch closure over live appointments is refused with the list, unless confirmed (audited); a wrong code keeps the chosen treatment, branch, doctor and date; a second confirmation shows the booking already made; ending a staff member's access tells how many appointments remain in that name. Open, owner: what happens to those appointments, and a no-show for a patient who has a visit that day. Allowed: `drizzle/0192_front_live_appointments.sql`, `drizzle/meta/_journal.json`, `src/modules/org/**`, `src/modules/scheduling/**`, `src/modules/visits/**`, `src/app/(app)/{antrean,jadwal-staf,pengaturan/cabang}/**`, `src/app/(public)/[slug]/booking/**`, `src/app/api/v1/public/booking/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each defect has a test that fails before the fix and passes after it; cross-tenant cases; public, scheduling, visits, RLS and isolation suites, typecheck and lint green; browser spec public-booking green; independent review | Built on branch `audit-integ` (migration `0192`); on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-118 | R3 | PR-4, PR-28, PR-31, PR-69, PR-83, PR-94, `DEC-102`, `DEC-106`, `W-05`: messaging recovery and worker isolation (defects 16 to 23, 55 and 56). Every WhatsApp event type is stored or refused by itself, so one bad event does not block a delivery; replies to the H-3 message work; the claim rechecks the appointment, the consent and the branch's 07:00 to 21:00 window; a send that surely did not leave is retried after 5, 10, 20 and 40 minutes and fails at the fifth attempt, and an unknown outcome is never sent again by itself; a send without an answer for 15 minutes counts as a failure in the health readers; the Pesan forms keep their idempotency key after an unknown outcome; seven worker scans run once per clinic in their own transaction with a 15 s lock limit. Not scheduled by this row: `runOutboundDispatch` still has no process that runs it. Allowed: `drizzle/0193_messaging_recovery.sql`, `drizzle/0194_worker_scans_per_clinic.sql`, `drizzle/meta/_journal.json`, `src/modules/messaging/**`, `src/modules/crm/**`, `src/modules/{org/licences,packages,safety}/**`, `src/modules/visits/schema.ts`, `src/lib/each-tenant.ts`, `src/workers/**`, `src/app/(app)/{kampanye,otomasi,pesan}/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each defect has a test that fails before the fix and passes after it; no live provider call; one clinic's failing scan leaves the other clinics' work committed; messaging, CRM, workers, RLS and isolation suites, typecheck and lint green; independent review | Built on branch `audit-integ` (migrations `0193` and `0194`); on `main` since 27 December 2026 (PR 45). |
| HYG-AUDIT-119 | R3 | ARCH-3, ARCH-9, SEC-21, DEL-4: operations and hosts (defects 51 to 54) with `HYG-AUDIT-97`, the repository parts of `HYG-AUDIT-100`, and `HYG-AUDIT-113`. The last-resort restore commands promote the server and name repository 2, and `/api/health/db` answers 503 while the server is in recovery; the restore target carries its time offset; the backup probe stays degraded (`wal_gap_possible`) after archiving recovers until a newer off-server backup exists; the go-live check of the bare booking host expects 404 with `x-host-policy: refused`. Known limit: write-ahead log dropped by a write burst while the bucket is healthy is not visible to the probe. Allowed: `deploy/**`, `ops/**`, `scripts/release-rollback.mjs`, `src/db/migrate.ts`, `src/lib/**`, `src/proxy.ts`, `src/app/api/**`, `src/app/vendor/kesehatan/**`, `src/modules/public-site/booking/**`, `tests/**`, `RELEASE.md`, `OBSERVABILITY.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | the done-when of `HYG-AUDIT-97`, `-100` and `-113`; the restore, rollback and edge drills recorded; platform, observability, RLS and isolation suites, typecheck and lint green; independent review | Built on branch `audit-integ`; on `main` since 27 December 2026 (PR 45). The host steps are not done. |
| HYG-AUDIT-120 | R3 | IAM-7, SET-35, CD-10, `DEC-142`: the idle lock counts real input (defect 50). The clinic shell reports a key press or a tap with an empty same-origin `POST /api/v1/activity`, at once and then at most every 15 s; the server alone decides; a held key and pointer movement are not input; the first input after the device slept is reported at once. The 120 s lock, SET-35 and the 12 h session end do not change. Allowed: `src/auth/**`, `src/app/api/v1/activity/**`, `src/app/(app)/layout.tsx`, `src/components/shell/activity.tsx`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | someone typing a long form is not locked at 120 s and an untouched page is; a report never extends the 12 h session end; auth, RLS, isolation and platform suites, typecheck and lint green; browser spec idle-lock green; independent review | Built on branch `audit-integ`; on `main` since 27 December 2026 (PR 45). |

### Work of 27 to 30 December 2026, and what is open (read from the code of `main` `6adf78cb` on 30 December 2026; states brought up to `main` `ef49cec8` and the branch of wave 39)

HYG-AUDIT-121 is done. HYG-AUDIT-122 to -133 and -156 to -158 need no answer of the owner; each row owns its folders. `STATUS.md`, block "Now", says what each wave holds and what is on `main`. HYG-AUDIT-134 to -147 wait for the owner. HYG-AUDIT-148 to -155 can only be proven on the production server.

| ID | Risk | Scope and Allowed Paths | Done when | State |
|---|---|---|---|---|
| HYG-AUDIT-121 | R3 | PR-86 and PR-87, with PR-3, PR-6, PR-10, PR-27, PR-33, PR-61, PR-64, PR-68, PR-85, NFR-2 and NFR-4: the work merged from 27 to 30 December 2026. PR 50 (`0647`, `DEC-368`): the staff's sign-in pages in the clinic's own look. PR 51 (`0648` to `0652`, `DEC-369` to `DEC-373`): the time of a treatment plan, one WhatsApp confirmation per booking, the DP on the Halaman Pasien with a simulated provider only, a desk booking that waits for its DP, the WhatsApp bill without a link. PR 52 (`0653`, `0654`, `DEC-374`, `DEC-375`): the port for a clinic's own WhatsApp, and Minta Produk Lagi. PR 53 (`0655`, `DEC-376`): the owner types in the data of the clinic's payment provider. PR 54: the newest flows walked in a browser and repaired. PR 55 (`0656`, `DEC-377`): the bill made for a patient's request is shown there; a production server without its secrets refuses to serve. PR 56: Next.js 16.5.3 and seven more packages. PR 57 (`0657`, `0658`, `DEC-378`): repairs of a UI/UX review (79 findings) and a faster Ringkasan Owner. PR 58 (`0659`, `0660`, `DEC-379` to `DEC-381`): the amount of an imported DP hidden from front office, closing a billing review, Sisa Bahan in one submit. PR 59 (`DEC-382`): repairs after a picture review. PR 60 (`0661`, `DEC-383`): a late payment of a clinic's KlinikMu bill is booked. PR 61 (`DEC-385`): public pages, first round. PR 62 (`DEC-384`): the console of KlinikMu's own team on the shared parts of the clinic app. Allowed: `src/**`, `drizzle/0647_sign_in_looks.sql` to `drizzle/0661_late_paid.sql`, `tests/**`, `scripts/**`, `ops/**`, `package.json`, `pnpm-lock.yaml`, the documents in the root folder | each part has its tests; CI and the browser specs green; the independent review of a part stands in its row of `DECISIONS.md` | Done (2026-12-30, PR 50 to 62). CI of `main` green (run `52574560181`); every browser spec green in two runs, not yet in one (`HYG-AUDIT-132`). No live call to Meta, AutoLaris or a payment provider was made. |
| HYG-AUDIT-122 | R3 | PR-10, PR-9, PR-32, PR-74, PR-85: examination and intake. (1) An examination left open in an older tab overwrites the newer text without a warning (`exam_save`, `0612`); signing already compares what the page showed. (2) An answer taken back in Pendampingan stays stored and still reaches the doctor (`intake_save`, `0218`). (3) The doctor can still choose a product that the clinic has stopped, because the list holds every active catalog version. (4) The import of old patients leaves out the allergy column without a word when its heading is misspelled (`src/modules/import/sheet.ts`). (5) A letter is refused for a visit closed before today (`letter_create`, `0075`). (6) Compare who sees the photo panel in Ruang with `DEC-278`. Needs a migration. Allowed: `src/app/(app)/pemeriksaan/**`, `src/app/(app)/pendampingan/**`, `src/app/(app)/ruang/**`, `src/app/(app)/templat/**`, `src/app/(app)/_impor/**`, `src/modules/import/**`, `src/modules/clinical/**` (not `records/pdf.ts`), `drizzle/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each point has a test that fails before the repair; clinical, import, RLS and isolation suites, typecheck and lint green; browser evidence; independent review | Merged with PR 63 (2026-12-30): outside review in parts, CI green; browser runs in `STATUS.md`. `0662`, `0663`; `DEC-386` to `DEC-389`. |
| HYG-AUDIT-123 | R3 | PR-41, PR-19, PR-44: what the clinic no longer sells. (1) A package cannot be taken off sale: the cashier is offered every package with an active version (`kasir_patient_sale_options`, `0277`). (2) A stopped product still stands in Daftar Harga, while the cashier's product list already hides it (`kasir_counter_items`, `0388`). (3) "Buka retur" on an approval opens an address that has no page (`src/app/(app)/persetujuan/subject-model.ts`). Needs a migration. Allowed: `src/app/(app)/katalog/**`, `src/app/(app)/layanan/**`, `src/app/(app)/stok/**`, `src/app/(app)/pembelian/**`, `src/app/(app)/persetujuan/subject-model.ts`, `src/modules/packages/**`, `src/modules/catalog/**`, `drizzle/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | a package taken off sale is not offered any more, and sessions already sold stay usable; each point has a test; catalog, cashier, RLS and isolation suites, typecheck and lint green; browser evidence; independent review | Merged with PR 63 (2026-12-30): outside review in parts, CI green; browser runs in `STATUS.md`. `0664`; `DEC-391`. |
| HYG-AUDIT-124 | R3 | PR-5, PR-2, PR-3, PR-43, PR-49, PR-78, NFR-8: patients, staff and complaints. (1) The name of a staff member comes from the invitation, is printed on prescriptions and cannot be corrected; the sign-in e-mail cannot be changed either. (2) A patient under 18 without a guardian on file cannot be saved in Lengkapi Data (`0226`), and no page adds a guardian to an existing patient; `DEC-164` put guardian changes off. (3) The page of a complaint is where a call to the patient is written down, but it does not show her number. (4) Catat Survei offers at most 50 visits of the last 14 days, and the patient page shows at most 20 visits; neither says so. (5) Logbook and Keluhan write the time in WIB for a branch in WITA or WIT too. Needs a migration. Allowed: `src/app/(app)/pasien/**` (not `impor`), `src/app/(app)/staf/**`, `src/app/(app)/keluhan/**`, `src/app/(app)/logbook/**`, `src/app/(app)/lead/**`, `src/app/(app)/kampanye/**`, `src/modules/patients/**`, `src/modules/org/staff/**`, `drizzle/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each point has a test; a corrected name keeps the old one in the history and on papers already signed; patient, staff, RLS and isolation suites, typecheck and lint green; browser evidence; independent review | Merged with PR 63 (2026-12-30): outside review in parts, CI green; browser runs in `STATUS.md`. `0665`, `0666`; `DEC-392` to `DEC-394`. |
| HYG-AUDIT-125 | R3 | PR-7, PR-6, PR-71, PR-76, PR-83: front desk. (1) The patient search at the desk stops at 20 names without saying so (`0574`). (2) "Pasien Datang" pressed for the wrong patient cannot be undone. (3) Antrean does not refresh by itself, as Hari Ini, Ruang and Pemeriksaan do. (4) "Panggil Ulang" makes no sound on the queue screen, which speaks only when the number changes (`src/app/layar-antrean/[token]/refresh.tsx`). (5) The pages of Jadwal move by arrows and "Hari ini" only; no date can be picked (`DateSteps`, `src/app/(app)/jadwal/daftar/view.tsx`). (6) While a booking is made, the desk is not shown the patient's other appointments and paid sessions. Needs a migration. Allowed: `src/app/(app)/antrean/**`, `src/app/(app)/hari-ini/**`, `src/app/(app)/jadwal/**`, `src/app/(app)/jadwal-staf/**`, `src/app/layar-antrean/**`, `src/components/patients/**`, `src/modules/scheduling/**`, `src/modules/visits/**`, `drizzle/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each point has a test; an arrival taken back leaves the appointment as it was and stands in Log Audit; scheduling, visits, RLS and isolation suites, typecheck and lint green; browser evidence; independent review | Points (1) to (4): merged with PR 63 (2026-12-30): outside review in parts, CI green; browser runs in `STATUS.md`. `0667`; `DEC-395`. Points (5) and (6): merged with PR 64 (2026-12-30), not deployed; runs in `STATUS.md`. `0670`; `DEC-403`, `DEC-404`. |
| HYG-AUDIT-126 | R3 | PR-19, PR-20, PR-23, PR-96: cashier, debts and commission. (1) Isi Saldo and the first count of the drawer do not repeat the typed amount under the field, as other money fields do, so an extra zero is easy to miss. (2) The page of a debt says "Hanya pengingat, bukan utang. Sesi terbuka setelah pasien membayar.", a sentence for a package paid in parts (`src/app/(app)/kasir/paket-saldo/forms.tsx`). (3) Tagihan Terbuka adds up only the first 200 bills (`kasir_queue`, `0364`), and Belum Dijadwalkan counts packages that end before their next session only among the first 200 (`0376`). (4) A commission slip gives numbers per kind of work, not the transactions behind them (`commission_slip`, `0349`). (5) Shift Kasir and the page of a debt lead front office and finance to Persetujuan, which refuses them. Needs a migration. Allowed: `src/app/(app)/kasir/**`, `src/app/(app)/piutang/**`, `src/app/(app)/komisi/**`, `src/app/(app)/keuangan/**`, `src/app/(app)/laporan/**`, `src/modules/cashier/**`, `src/modules/commission/**`, `drizzle/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each point has a test; totals agree with the database above 200 rows; cashier, commission, RLS and isolation suites, typecheck and lint green; browser evidence; independent review | Merged with PR 64 (2026-12-30), not deployed; runs in `STATUS.md`. `0669`; `DEC-405` to `DEC-407`. Point (4) is for Owner, finance and auditor; the staff member's own slip did not change. |
| HYG-AUDIT-127 | R2 | PR-59, PR-2, PR-44, PR-97: opening a clinic. (1) The Owner's list can end with "Semua syarat sudah lengkap. Setelah dibuka, pasien bisa dilayani.", but it never names two papers that the first real patient in production also needs: the DPIA and the appointment of a data officer (`real_patient_gate`, `0133`). (2) Whoever made a request reads "Penyetuju lain di klinik ini yang memutuskan", also when the clinic has no other approver (`src/app/(app)/persetujuan/[id]/page.tsx`). (3) The setup list says of a therapist with a checked certificate that no treatment can start in her name, although that certificate is enough for facial and body treatments (`0447`). (4) Rekap untuk Dinas shows a records officer a link to the waste logbook, a page that the menu of this role does not have. (5) The page of a request in Persetujuan writes every time in WIB, also for a branch in WITA or WIT. No migration. Allowed: `src/app/(app)/ringkasan/**`, `src/app/(app)/kepatuhan/**`, `src/app/(app)/persetujuan/[id]/**`, `src/app/(app)/pengaturan/**`, `src/app/(app)/saya/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each point has a test; typecheck and lint green; browser evidence | Points (1) to (4): merged with PR 63 (2026-12-30): outside review in parts, CI green; browser runs in `STATUS.md`. Point (5): Ready (2026-12-30). |
| HYG-AUDIT-128 | R3 | PR-62, PR-53, PR-61, PR-64: the console of KlinikMu's own team. (1) Beranda, the bell and the menu do not count the billing reviews that wait for somebody (`vendor_home_queue`, `0660`). (2) The form of a support session offers kinds of data that the console cannot show afterwards; 16 kinds have a view (`src/modules/vendor/support/view.ts`). (3) On a tablet the words on the buttons of Situs Klinik are cut off (`src/app/vendor/domain/`). Needs a migration. Allowed: `src/app/vendor/**`, `src/modules/vendor/**`, `drizzle/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each point has a test; vendor, RLS and isolation suites, typecheck and lint green; browser evidence at 820 and 1180; independent review | Merged with PR 63 (2026-12-30): outside review in parts, CI green; browser runs in `STATUS.md`. `0668`; `DEC-396`. |
| HYG-AUDIT-129 | R3 | PR-36, NFR-1, NFR-3: the server files. (1) In production the database accepts a real patient only after the storage locations were confirmed for the running release (`real_patient_gate`, `0133`). No command and no step of the release runbook writes that confirmation; `attestResidency` (`src/modules/platform/residency/gate.ts`) is called by tests only. (2) The containers in `deploy/production` and `deploy/staging` have no limit on the size of their logs. (3) The backup job does not say how long it waits for the archive, while the restore drill waits up to 300 seconds (`ops/pgbackrest/`). No migration. Allowed: `src/modules/platform/residency/**`, one new command in `scripts/`, `Dockerfile`, `deploy/**`, `ops/**`, `RELEASE.md`, `OBSERVABILITY.md`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | the command confirms a right setup, refuses a wrong one and is a step of `RELEASE.md`; the restore drill green; platform suite, typecheck and lint green; independent review | Merged with PR 63 (2026-12-30): outside review in parts, CI green; browser runs in `STATUS.md`. `DEC-397`. |
| HYG-AUDIT-130 | R2 | PR-64, PR-6, PR-70, PR-87: words and codes of the public pages. (1) The code for a patient's page goes out without the button part of its template (`src/modules/crm/aftercare/aftercare.ts`), while `deploy/whatsapp.md` says that Meta wants the code twice, in the text and in the button. (2) Booking says that the code comes from the clinic, but the number of KlinikMu sends it (`src/modules/public-site/booking/model.ts`). (3) A drawn example on KlinikMu's own site shows a face with fewer spots at the second visit, which can be read as a promise (`src/app/klinikmu/fitur/_rekam.tsx`). No migration. Allowed: `src/app/(public)/**`, `src/app/klinikmu/**`, `src/modules/public-site/**`, `src/modules/crm/aftercare/**`, `src/app/(app)/situs/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | the message of the code has the button part in the mock port; the sentence names the real sender; public suites, typecheck and lint green; browser evidence | Merged with PR 64 (2026-12-30), not deployed; runs in `STATUS.md`. `DEC-398`, `DEC-399`, `DEC-402`. |
| HYG-AUDIT-131 | R2 | PR-74, PR-86, NFR-4: shared parts and papers. (1) A signed medical letter is a title, the text and a line for the signature, without letterhead (`src/modules/documents/documents.ts`), and no printed paper carries the clinic's logo. (2) On a tablet a press on a date field opens the calendar and also asks for the keyboard (`src/components/ui/form-date.tsx`). (3) On an upright tablet the parts of the patient profile stand behind one button. (4) The menu shows the first letters of the clinic's name, not its logo. (5) Compare where the clinic's own accent colour is worn with `DESIGN.md`, section Direction. No migration. Allowed: `src/components/ui/**`, `src/components/print/**`, `src/components/shell/**`, `src/modules/documents/**`, `src/modules/clinical/records/pdf.ts`, `src/app/(app)/layout.tsx`, `DESIGN.md`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | browser evidence at 390, 820, 1180 and 1440 and with 200% text; the papers printed to a file and looked at; typecheck and lint green | In progress (2026-12-30): merged with PR 64, not deployed. Left: the logo in the menu while Halaman Masuk is off (needs a function in the database). |
| HYG-AUDIT-132 | R2 | PR-86, PR-87, NFR-2, NFR-4: proof that is missing. (1) One green run of every browser spec in one go on `main`. (2) Pictures of the daily pages with filled lists; most pictures come from nearly empty clinics. (3) A check in the engine of Safari, because the rooms use iPads: every spec runs in Chromium only. (4) The local measurement of NFR-2 with the 300 visits a day it names (`NFR2_VISITS=109500`, `tests/milestones/m9/nfr2-local.test.ts`); so far it ran with 100. No migration. Allowed: `.github/workflows/**`, `scripts/ui-*`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | the numbers of the runs stand in `STATUS.md`, and the result files of NFR-2 and NFR-4 are in the evidence folder of the documentation repository | Point (1): reached on `6adf78cb` (2026-12-30, runs `52588260879` and `52642194790`); owed again on a newer `main`. Points (2) to (4): Ready (2026-12-30). |
| HYG-AUDIT-133 | R1 | PR-86 and PR-87: the documents follow `main`: `STATUS.md`, `TASKS.md`, `README.md`, `ARCHITECTURE.md`, the line about the look in `AGENTS.md`, and the documentation repository (its copy of this file, the specification, the handbooks of KlinikMu's team). Allowed: these files and `BUILD-LOG.md`, `DESIGN.md`, `tests/contracts/**` | `pnpm docs:check` passes with the documentation repository beside it; no sentence names a page, function or number that the code does not have | Done (2026-12-30), merged with PR 63. |
| HYG-AUDIT-134 | R3 | PR-11, PR-10: must a doctor sign on every visit, also for a repeat facial or the next session of a paid package? Today no treatment starts before the examination of that same visit is signed (`treatment_start_check`, `0447`), so nothing can start on a day without a doctor. Allowed: `DECISIONS.md`; the change itself gets its own row | the answer of the owner and of a clinic's responsible doctor stands in `DECISIONS.md` | Owner action (2026-12-30): decide. |
| HYG-AUDIT-135 | R3 | PR-3, PR-63: may an owner who is a doctor hold both roles in one account? The scenario of PR-3 has such an owner. Today nobody can change their own roles (`role_assign`, `0048`), and the first Owner of a clinic gets the role Owner only (`0289`). Allowed: `DECISIONS.md`; the change itself gets its own row | the answer stands in `DECISIONS.md` | Owner action (2026-12-30): decide. |
| HYG-AUDIT-136 | R3 | PR-63, PR-16, PR-23, PR-85: who does the work of a pharmacist, manager, finance or records officer in a clinic that has none of them? Today only a pharmacist gives material out to a room (`0314`), only a pharmacist or manager counts the stock (`0078`), only a pharmacist puts received medicine into stock (`0527`), only finance starts and pays a commission batch (`0304`, `0534`), and only a records officer merges two records of one patient (`0067`). Allowed: `DECISIONS.md`; the change itself gets its own row | the answer per kind of work stands in `DECISIONS.md` | Owner action (2026-12-30): decide. |
| HYG-AUDIT-137 | R2 | PR-3, PR-38: the lock of the front desk. After 120 seconds without input it asks for the whole password, at least 15 characters (`src/auth/policy.ts`). Keep it, or allow a short PIN on the same device? `DEC-142`, which keeps the 120 seconds, still waits for the owner's confirmation. Allowed: `DECISIONS.md`; the change itself gets its own row | `DEC-142` is confirmed or replaced | Owner action (2026-12-30): decide. |
| HYG-AUDIT-138 | R2 | PR-87, PR-64: the direction of the look of KlinikMu's own site and of the sites of clinics, and whether KlinikMu's site names a price. Today it names what the price depends on, never an amount (`DEC-230` (8)). Allowed: `DECISIONS.md`; the change itself gets its own row | the choice stands in `DECISIONS.md` | Owner action (2026-12-30): decide. |
| HYG-AUDIT-139 | R3 | PR-58, PR-85: shall KlinikMu's team fill in branches, catalog, imports and branding for a new clinic? The permission and its check exist (`src/modules/vendor/onboarding/onboarding.ts`), but no page uses them. Allowed: `DECISIONS.md`; the change itself gets its own row | the answer stands in `DECISIONS.md`, and PR-58 says the same | Owner action (2026-12-30): decide. |
| HYG-AUDIT-140 | R2 | PR-27, PR-6, PR-69: WhatsApp and Turnstile. KlinikMu needs a verified Meta business, one number, the five `WHATSAPP_*` values and the Turnstile keys; each clinic needs its own number and approved templates. Until then queued messages wait (`src/lib/sending.ts`) and online booking cannot send its code (`src/modules/public-site/booking/open.ts`). Steps: `deploy/whatsapp.md`; `RELEASE.md` gate 3. Allowed: settings of the environment, `RELEASE.md`, `STATUS.md` | gate 3 closed with its evidence in `RELEASE.md` | Owner action (2026-12-30): open the accounts. |
| HYG-AUDIT-141 | R2 | PR-55, PR-61: the nine fields of KlinikMu's company profile on production: legal name, NIB, PSE number, NPWP, Meta Business ID, website, privacy address, support e-mail, support phone. While one is empty or holds an example value, no clinic can be opened (`vendor_go_live_blockers`, `0133`). The same check asks where each of five kinds of data is stored. The bank account for the clinics' bills is not part of that check and must be filled in too. Allowed: the page Profil Perusahaan and Tagihan Server, `RELEASE.md`, `STATUS.md` | the console shows no missing field on production | Owner action (2026-12-30): fill in the data. |
| HYG-AUDIT-142 | R3 | PR-57: two people at KlinikMu with their own sign-in and authenticator. Whoever asks for the invitation of a clinic's first Owner cannot approve it (`0307`), and no clinic can be opened without a Pemilik Platform and a second person with the role Keuangan (`0133`). Allowed: the page Tim of the console, `STATUS.md` | the page Tim on production names no missing approver | Owner action (2026-12-30): name the people. |
| HYG-AUDIT-143 | R3 | PR-97, PR-36, PR-59: papers. From KlinikMu the text of the data agreement; from each clinic the signed agreement, the DPIA and the appointment of a data officer (`0133`), a legal opinion on its site that is renewed every 12 months (`0030`), and the signed procedure for a day without the system (`HYG-AUDIT-38`). From the clinical lead or a compliance adviser the word on the form of an addendum (`HYG-AUDIT-55`), from the pharmacist the word on opened vials that are left over (`HYG-AUDIT-52`). `RELEASE.md` gates 4, 6, 7, 8 and 11. Allowed: `RELEASE.md`, `STATUS.md`, the documentation repository | each gate closed with its evidence in `RELEASE.md` | Owner action (2026-12-30): obtain the papers. |
| HYG-AUDIT-144 | R3 | PR-36, NFR-3, NFR-7: the production server, its storage and its addresses: the steps of `deploy/production/README.md` and `deploy/object-storage.md`, and `RELEASE.md` gates 1, 2, 9 and 12. Allowed: `RELEASE.md`, `STATUS.md`, `deploy/**` | each gate closed with its evidence in `RELEASE.md` | Owner action (2026-12-30): approve each step. |
| HYG-AUDIT-145 | R2 | PR-62, PR-80, NFR-1: where an alarm goes. Without `ALERT_WEBHOOK_URL` no alarm is sent (`src/lib/observability/alert.ts`), and a monitor outside the server must call `/api/health/worker` and `/api/health/backup` (`OBSERVABILITY.md`). The daily summary by e-mail needs a mail provider and a sender domain; its port is a mock (`src/modules/reporting/digest/delivery.ts`). Allowed: settings of the environment, `OBSERVABILITY.md`, `STATUS.md` | an address for alarms, a monitor and a mail provider are chosen and written in `DECISIONS.md` | Owner action (2026-12-30): choose. |
| HYG-AUDIT-146 | R3 | PR-68, PR-61, PR-35: outside services. A provider for the payments of patients (`DEC-376`); the answer of AutoLaris on which status means paid and how long it keeps answering (Q-13, `DEC-383`); access to SATUSEHAT (`T-102`). Until then all three run on mock ports. Allowed: `DECISIONS.md`; each adapter gets its own row | the provider and the two answers stand in `DECISIONS.md` | Owner action (2026-12-30): choose and ask. |
| HYG-AUDIT-147 | R2 | PR-59: the owner's yes for bringing staging to `main`, then the owner's own walk through J1 to J11 there (J9 and J11 also belong to `T-131`), and the owner's yes for the independent review of the release head (`RELEASE.md` gate 10). Staging runs `c73fef1e` (PR 48) by the last record. Allowed: `STATUS.md`, `RELEASE.md`, the evidence folder of the documentation repository | each walk has its signed sheet in the evidence folder; gate 10 closed | Owner action (2026-12-30): approve the update, then walk. |
| HYG-AUDIT-148 | R3 | PR-36: confirm the storage locations on the production server with the command of `HYG-AUDIT-129`, then register the first patient there. Allowed: `RELEASE.md`, `STATUS.md` | the patient is accepted; without the confirmation the same registration is refused | Deferred (2026-12-30); reopen trigger: the production server stands (`HYG-AUDIT-144`). |
| HYG-AUDIT-149 | R3 | PR-36, NFR-3: a backup into the real bucket and a restore from it. Until now both ran only between containers in CI. `RELEASE.md` gate 2. Allowed: `RELEASE.md`, `STATUS.md`, the evidence folder of the documentation repository | the report of the restore names its duration and how much data was lost | Deferred (2026-12-30); reopen trigger: the production server stands (`HYG-AUDIT-144`). |
| HYG-AUDIT-150 | R3 | PR-59, NFR-1: going back to an older version, and the rules for who can reach which address, on the production server. `RELEASE.md` gates 1 and 9. Allowed: `RELEASE.md`, `STATUS.md` | both gates closed with the output of the drill | Deferred (2026-12-30); reopen trigger: the production server stands (`HYG-AUDIT-144`). |
| HYG-AUDIT-151 | R3 | PR-27, PR-6, PR-69, PR-70: real sending by WhatsApp: the codes for booking and for the patient's page, the templates, a reminder. Allowed: `STATUS.md`, `RELEASE.md` | each kind of message arrives on a phone of the project, never on that of a patient | Deferred (2026-12-30); reopen trigger: the production server stands (`HYG-AUDIT-144`). It also needs `HYG-AUDIT-140`. |
| HYG-AUDIT-152 | R3 | PR-64: a clinic's own domain, with its certificate and booking on it. Allowed: `STATUS.md`, `RELEASE.md` | the site and booking open on the own domain, and another clinic's pages do not | Deferred (2026-12-30); reopen trigger: the production server stands (`HYG-AUDIT-144`). |
| HYG-AUDIT-153 | R2 | PR-62, NFR-1: memory, disk and size of the logs while clinics work and a new version is put in place. Allowed: `OBSERVABILITY.md`, `STATUS.md` | the measured figures stand in the evidence folder of the documentation repository | Deferred (2026-12-30); reopen trigger: the production server stands (`HYG-AUDIT-144`). |
| HYG-AUDIT-154 | R2 | PR-62, PR-80: an alarm that reaches a phone, and the mail records of the domain (SPF, DMARC). Allowed: `OBSERVABILITY.md`, `STATUS.md` | a stopped worker in a drill is reported on the phone | Deferred (2026-12-30); reopen trigger: the production server stands (`HYG-AUDIT-144`). It also needs `HYG-AUDIT-145`. |
| HYG-AUDIT-155 | R2 | PR-6, NFR-2: speed over the real network and on a phone. Allowed: `STATUS.md`, the evidence folder of the documentation repository | the result file of the load probe is in the evidence folder | Deferred (2026-12-30); reopen trigger: the production server stands (`HYG-AUDIT-144`). |
| HYG-AUDIT-156 | R3 | PR-64 to PR-67, PR-38, PR-6, PR-83, PR-87: public pages and their editor, found while wave 39 was built. (1) The home photo and the logo of a site cannot be removed. (2) A treatment page does not say how to prepare. (3) The practice hours of a doctor on the site go out of date without a word. (4) The editor does not name what still waits to be published. (5) With booking closed the patient starts an empty chat. (6) The source of a visitor is lost at the second page. (7) A wrong number in Ajukan Demo cannot be corrected, and Cara Mulai leaves out steps. Needs a migration. Allowed: `src/app/(app)/situs/**`, `src/app/(app)/pengaturan/**`, `src/app/(app)/jadwal/[id]/**`, `src/app/(public)/**`, `src/app/klinikmu/**`, `src/app/api/v1/site/**`, `src/modules/public-site/**`, `src/lib/icons/**`, `drizzle/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each point has a test; a snapshot published before still opens; public, vendor, RLS and isolation suites, typecheck and lint green; browser evidence; independent review | Merged with PR 64 (2026-12-30), not deployed; runs in `STATUS.md`. `0671`; `DEC-400`, `DEC-401`, `DEC-408` to `DEC-412`. The outside review did not read point (7). |
| HYG-AUDIT-157 | R3 | NFR-2: speed of the slowest readers, measured on a filled local database (migration `0672`). (1) 22 indexes: patient, plan, chat and number lookups, and the visit on 13 tables that a visit fills. (2) Same rows from new bodies: lost patients, packages, material usage, K4, K10 and K11, guiding BC, contact state, the scope of the contact clearing. (3) `inbox_send_queue` refuses a template of category authentication. Left at about 1 s: `contact_clearing_due`, `stock_journal_export`, `report_k23`, `subledger_rollforward`. Allowed: `drizzle/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | the same rows as before; a new table with a visit makes `tests/reporting/report-speed.test.ts` fail until its index is decided; measured times in `BUILD-LOG.md`; independent review | In progress (2026-12-30): built and tested by named files; outside review read, two findings repaired; merged with PR 64, not deployed. |
| HYG-AUDIT-158 | R3 | PR-10, PR-14, PR-71, PR-44, PR-19, PR-3, NFR-1: a clinic where several doctors and nurses work at the same time (wave 40). (1) A patient has no doctor before the examination, and two people can call one number to two rooms. (2) Nobody sees which nurse has a patient in Ruang Tindakan, and the clock tells only who set it. (3) A request that keeps the cashier waiting is seen only by who opens Persetujuan. (4) The Owner cannot invite the central roles. (5) The waiting saves of one clinic hold up the others. Needs migrations. Allowed: `src/app/(app)/**`, `src/modules/**`, `src/db/rls/**`, `src/lib/**`, `deploy/production/**`, `drizzle/**`, `tests/**`, `TASKS.md`, `STATUS.md`, `BUILD-LOG.md` | each point has a test; commission, performer and the appointment stay as they were; visits, treatment, approvals, RLS and isolation suites, typecheck and lint green; browser evidence; independent review | Built on branch `wave-40` (2026-12-30), migrations `0673` to `0676`, `DEC-421` to `DEC-435`; not deployed; state in `STATUS.md`. |

### Navigation hygiene (owner-authorised 2026-11-23; orphan routes found by the T-130 audit)

| ID | Risk | Scope and Allowed Paths | Done when |
|---|---|---|---|
| HYG-NAV-2 | R3 | PR-86: 10 orphan nav routes over existing readers and commands: `/jadwal/{daftar,online,tunggu}`, `/pasien/{gabung,keluarga}`, `/layanan/paket`, `/stok/{depot,pemusnahan}`, `/keuangan/ekspor`, `/kasir/pengaturan-bayar`. No migration, no `nav.ts` edit (rows exist). Allowed: those 10 route dirs, `tests/ui/hyg-nav-2*.test.ts`, `tests/isolation/cases/hyg-nav-2.cases.ts`, `tests/isolation/surfaces.ts` | typecheck, lint, full `pnpm test:isolation`, `tests/ui/hyg-nav-2*`, browser at 390/820/1180/1440 × 100/200%; independent R3 review Done (2026-11-23, 009b3366; CI 45141633374). |
| HYG-NAV-1 | R3 | PR-86: 10 orphan nav routes: `/saya/{target,jadwal,notifikasi,tampilan,bantuan}`, `/staf/target`, `/persetujuan/{koreksi,matriks}`, `/lead/{tindak-lanjut,survei}`, plus `ApplyTampilan` mounted in `src/app/(app)/layout.tsx`. No migration. Allowed: those 10 route dirs, `src/app/(app)/layout.tsx`, `tests/ui/hyg-nav-1.test.ts`, `tests/isolation/cases/hyg-nav-1.cases.ts`, `tests/isolation/surfaces.ts` | as HYG-NAV-2 Done (2026-11-23, 4930ab7d; CI 45143447680). |

### Auth hygiene (owner-authorised 2026-11-23; T-122 D1 = (a), `M9-OWNER-DECISIONS-20261123.md` addendum)

| ID | Risk | Scope and Allowed Paths | Done when |
|---|---|---|---|
| HYG-026 | R3 | PR-3 (IAM-1): the shared TOTP step-up producer that clinical signing and T-122 consume (r7 after R3 reviews r1-r6). The auth factory (`src/auth/server.ts`) issues an opaque `StepUp` from `stepUp(headers, code)` (a current 6-digit TOTP for the exact signed-in, enrolled, unlocked clinic session through the plugin's verify-totp path: challenge cookie stripped, the plugin's answer must name the original session, the HYG-007 counted attempt, and a final gate in one short transaction that locks the exact session row FOR UPDATE alone, then reads session and factor in a new statement and judges them and the TOTP window (0 <= age <= 10 min) at a time sampled after both; the window is checked again before publishing; only then TOTP provenance is recorded; the TOTP time is taken before any gate wait) or `freshStepUp(headers, maxAgeMs?)` (that session's last gated step-up, for its current authenticator, within `STEP_UP_MAX_AGE_MS` = 10 minutes as `vendor_guard`; a persisted `second_factor_at` beyond +1 minute is refused; every session decision reads the session and factor after the role lookup and samples its time after that read); never on the vendor surface. `signRecord` / `signLetter` / `signPrescription` take the proof alone and call `verifyStepUp(db, proof)`: a module-private registry (no exported minter) binds it to the auth session the transaction is bound to (an opaque binding minted only by the factory's `checkSession` and registered privately; `requestContext` puts it into the `TenantContext`; `withTenantContext` keeps it in its AsyncLocalStorage, never a GUC; a session UUID or hand-built object binds nothing), first the tenant `staff_access` advisory lock held to the end of the caller's transaction (the lock every signer and `staff_session_revoke` take; no holder touches auth rows), then a still-live session with the same authenticator, the account `app.staff_id` acts for and no PR-91 revocation, and the deadline last. Tests use `tests/support/step-up.ts` (accepted only under NODE_ENV `test`). Provenance is per process (`// lazy:`; a column needs a migration). No replay protection within the TOTP acceptance period is claimed. SET-35 (clinical PIN default) is unchanged and out of scope. No migration, no UI. Allowed: `src/auth/**`, `src/db/rls/context.ts` (optional opaque `session` binding in the context and its store), `src/modules/org/context/store.ts` (binding line), `src/modules/clinical/records/records.ts`, `src/modules/documents/documents.ts`, `src/modules/pharmacy/pharmacy.ts`, `src/modules/pharmacy/checks.ts` (client constants split), `src/app/(app)/apotek/forms.tsx` (its import line), `tests/auth/**`, `tests/support/step-up.ts`, the test files that built a `StepUp` literal (29 under `tests/`, `docs/evidence/m2/m2-flow.test.ts`, `docs/evidence/m3/m3-flow.test.ts`), `TASKS.md` (this registration) | `pnpm typecheck`; focused eslint on the changed files; `vitest run tests/auth` (incl. `tests/auth/step-up.test.ts`: issuance, binding to the bound session (B refuses A's unchanged proof; a hand-built context with A's UUID cannot bind), account, expiry (incl. after the reads), revocation, concurrent revocation / lock / factor change, idle / expiry crossed during the role lookup, a gate waiting on a held row lock past idle / expiry, a lock / sign-out / end / factor change committed during the role lookup, a membership-only PR-91 revocation during the lookup and one waiting on the caller's lock, a factor change while the gate is blocked, a gate wait beyond the proof window, a backwards clock at issuance, sign-out / idle cutoff while the verifier waits on the tenant lock, challenge fallback, gated-only provenance, backup-code provenance, factor disabled elsewhere, idle / locked / future stamps, forging, source guard); signing suites (`tests/clinical/records.test.ts`, `tests/documents`, `tests/pharmacy`); full `pnpm test` under `heavy-run --lock clinic-dashboard-env`; a mutation per rule; independent R3 review Done (2026-11-24, 60cb3ca4; CI 45314572999; tests/auth/step-up.test.ts). |

HYG-024 (vendor console readers) is not a hygiene task: it needs a new migration, so it folds into T-129, and its residency `inconclusive` part into T-120 (owner decision 2026-11-23).

### Milestone M0

#### T-001: Repository bootstrap: Next.js App Router, TypeScript strict, pnpm, Docker Compose PostgreSQL 16, CI skeleton, `pnpm docs:check`
- **Primary requirement:** PR-1
- **Risk Level:** R2
- **Allowed Paths:** `package.json`, `pnpm-lock.yaml`, `next.config.ts`, `tsconfig.json`, `compose.yaml`, `Dockerfile`, `.github/workflows/ci.yml`, `scripts/check-traceability.py`, `docs/spec/**`, `DECISIONS.md`, `README.md`, `AGENTS.md`, `STATUS.md`
- **Protected Paths:** None
- **Depends On:** None
- **Visual Contract:** Not applicable
- **Done when:** `pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint && pnpm build && pnpm docs:check` all exit 0 in CI and locally; versions pinned per `15` §2 are recorded in DECISIONS.md; the promotion check confirms every `15` §3 repository document exists and is non-empty
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-002: Database core: Drizzle setup, migration runner, `tenants`, `tenants_registry`, `branches` with composite keys `(tenant_id,id)`
- **Primary requirement:** PR-1
- **Risk Level:** R3
- **Allowed Paths:** `src/db/**`, `drizzle/**`, `drizzle.config.ts`, `tests/db/**`, `src/db/schema/index.ts`, `package.json`, `pnpm-lock.yaml`, `src/modules/org/schema.ts`, `src/modules/vendor/schema.ts`
- **Protected Paths:** `drizzle/**`
- **Depends On:** T-001
- **Visual Contract:** Not applicable
- **Done when:** Fresh database migrates with `pnpm db:migrate`; a migration test asserts `UNIQUE(tenant_id,id)` on every tenant table and `ON DELETE RESTRICT` on business FKs (05 §3.1); `pnpm db:migrate` script and Drizzle dependencies added by this task
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-003: RLS harness: non-owner app role without BYPASSRLS, per-transaction tenant context (TEN-2), scope map table and TEN-3/TEN-19 test
- **Primary requirement:** PR-1
- **Risk Level:** R4
- **Allowed Paths:** `src/db/rls/**`, `src/db/scope-map.ts`, `tests/rls/**`, `drizzle/**`, `src/db/schema/index.ts`, `package.json`, `pnpm-lock.yaml`, `vitest.config.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-002
- **Visual Contract:** Not applicable
- **Done when:** `pnpm test:rls` passes: startup refuses a BYPASSRLS role; a table missing from `scope_map` or classified twice fails the test; cross-tenant read of a fixture row returns not-found (full scenario PR-1 with patients and audit in the patient-registration task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-004: Isolation CI gates: cross-tenant negative test generator per route/job/export, tenant-literal lint rule, build digest record (DEL-2)
- **Primary requirement:** PR-1
- **Risk Level:** R3
- **Allowed Paths:** `tests/isolation/**`, `eslint.config.mjs`, `.github/workflows/ci.yml`, `scripts/record-digest.mjs`, `package.json`, `pnpm-lock.yaml`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-003
- **Visual Contract:** Not applicable
- **Done when:** `pnpm test:isolation` fails when a route has no negative test (demonstrated with a deliberately untested fixture route, then removed); lint fails on a hard-coded tenant slug in `src/`
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-005: Platform basics: pgBackRest backups, key custody (envelope keys for NIK, tokens and PINs), app/booking/vendor host resolver (ARCH-3)
- **Primary requirement:** PR-1
- **Risk Level:** R4
- **Allowed Paths:** `ops/pgbackrest/**`, `compose.yaml`, `src/lib/keys/**`, `src/lib/hosts.ts`, `tests/platform/**`, `src/proxy.ts`, `tests/platform/hosts.spec.ts`
- **Protected Paths:** `src/lib/keys/**`
- **Depends On:** T-003
- **Visual Contract:** Not applicable
- **Done when:** A seeded database restores to a scratch instance with matching row counts; envelope encryption round-trip and key-rotation tests pass; the host resolver is wired into `src/proxy.ts` (Next.js 16 proxy convention) and HTTP negatives prove `/saya` and `/persetujuan` are refused on the booking and vendor hosts, public routes are refused on the app host, and vendor routes are refused on every non-vendor host
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-006: Staff authentication: Better Auth email+password, TOTP for roles in IAM-1, throttling, front-desk idle lock 120 s
- **Primary requirement:** PR-3
- **Risk Level:** R4
- **Allowed Paths:** `src/auth/**`, `src/app/(auth)/**`, `tests/auth/**`, `drizzle/**`, `src/db/schema/index.ts`
- **Protected Paths:** `src/auth/**`
- **Depends On:** T-003
- **Visual Contract:** Visual contract per `docs/spec/10` and `DESIGN.md` (sign-in, TOTP, idle-lock screens); tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-3 second factor passes; tests prove TOTP required for owner/Admin Pusat/manager/doctor/finance/facility head/records officer/auditor/central CS, lockout after 5 failures/15 min (RATE-2), FO idle lock at 120 s
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-007: Identity chain: accounts → memberships → staff (1:1), staff_roles, staff_branches with composite FKs, acting role and branch scope per IAM-9 (DATA-55)
- **Primary requirement:** PR-3
- **Risk Level:** R4
- **Allowed Paths:** `src/modules/org/**`, `drizzle/**`, `tests/org/**`, `src/db/schema/index.ts`, `src/modules/org/schema.ts`
- **Protected Paths:** `drizzle/**`
- **Depends On:** T-006
- **Visual Contract:** Not applicable
- **Done when:** Migration and tests prove `staff.membership_id NOT NULL UNIQUE`, staff cannot be assigned another tenant's branch, Level 2 roles see future branches (wildcard), acting role recorded on actions
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-008: Audit attribution and log: `audit_events` with DATA-60 fields set server-side, hash chain per tenant, daily write-once copy, Log Audit read API
- **Primary requirement:** PR-51
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/audit/**`, `drizzle/**`, `tests/audit/**`, `src/app/(app)/audit/**`, `tests/ui/audit.spec.ts`, `src/db/schema/index.ts`, `src/modules/audit/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-007
- **Visual Contract:** Visual contract per `docs/spec/17` UX-31; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-51 passes; a test tampering with an audit row breaks the chain check; audit rows carry account, membership, staff, acting role, tenant, branch, vendor session; no clinical values stored
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-009: Idempotency records with request fingerprint and replay contract (DATA-45) as a shared command wrapper
- **Primary requirement:** PR-1
- **Risk Level:** R3
- **Allowed Paths:** `src/lib/command.ts`, `src/modules/idempotency/**`, `drizzle/**`, `tests/idempotency/**`, `src/db/schema/index.ts`, `src/modules/idempotency/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-008
- **Visual Contract:** Not applicable
- **Done when:** Tests: same key + same body returns stored result; same key + different body → ERR rejected (TD-51); concurrent duplicates execute once
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-010: Domain events outbox, worker claim with SKIP LOCKED and per-row tenant binding, consumer receipts (DATA-59, TEN-5)
- **Primary requirement:** PR-1
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/events/**`, `src/workers/outbox.ts`, `drizzle/**`, `tests/events/**`, `src/db/schema/index.ts`, `src/modules/events/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-009
- **Visual Contract:** Not applicable
- **Done when:** Tests: event written in the same transaction as its fact (rollback leaves none); two workers never process one event; a consumer applies an event once (`event_receipts`)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-011: Approvals engine: requester ≠ approver, owner self-write-off whitelist, approval types registry
- **Primary requirement:** PR-37
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/approvals/**`, `drizzle/**`, `tests/approvals/**`, `src/db/schema/index.ts`, `src/modules/approvals/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-010
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-37 passes; requester approving own request is refused with TD-51 code; owner write-off without reason refused
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-012: Design tokens and base components from DESIGN.md (shadcn restyled, Drawer sheets), state copy patterns
- **Primary requirement:** PR-86
- **Risk Level:** R1
- **Allowed Paths:** `src/styles/**`, `src/components/ui/**`, `tests/ui/tokens.spec.ts`, `package.json`, `pnpm-lock.yaml`, `playwright.config.ts`, `components.json`
- **Protected Paths:** None
- **Depends On:** T-001
- **Visual Contract:** Visual contract per `docs/spec/10` and `DESIGN.md`; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Contrast test over all token pairs passes (UI-1); accent validation rejects a failing hex (UI-2); browser snapshot of the component gallery at 390/820/1180/1440
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-013: App shell: role-filtered sidebar and phone tab bar with Menu (search, pinned, recent), global search slot, quick actions, notifications, command palette
- **Primary requirement:** PR-86
- **Risk Level:** R2
- **Allowed Paths:** `src/components/shell/**`, `src/app/(app)/layout.tsx`, `tests/ui/shell.spec.ts`
- **Protected Paths:** None
- **Depends On:** T-012, T-007
- **Visual Contract:** Visual contract per `docs/spec/19` §1 NAV-1–NAV-8; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-86 passes for pharmacist and owner; `pnpm test:ui` checks 390/820/1180/1440 and 200% text
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-014: VisitTrack component, list/detail page templates (NAV-4, NAV-5), report table→card pattern
- **Primary requirement:** PR-86
- **Risk Level:** R1
- **Allowed Paths:** `src/components/visit-track/**`, `src/components/templates/**`, `tests/ui/templates.spec.ts`
- **Protected Paths:** None
- **Depends On:** T-013
- **Visual Contract:** Visual contract per `docs/spec/10` Component Contract; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Browser check of templates with loading, empty, filtered-empty, error, blocked states; VisitTrack renders all 10 segments with word labels
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-015: Persetujuan inbox API and screen (UX-26) with type filter and detail
- **Primary requirement:** PR-44
- **Risk Level:** R2
- **Allowed Paths:** `src/app/(app)/persetujuan/**`, `src/modules/approvals/inbox.ts`, `tests/approvals/inbox.test.ts`
- **Protected Paths:** None
- **Depends On:** T-011, T-013
- **Visual Contract:** Visual contract per `docs/spec/17` UX-26 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-44 passes with a fixture approval type (the stock-adjustment type attaches in the items task); browser check of UX-26 at 390/820/1180/1440 with empty, list and blocked (own request) states
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-016: In-app notifications with acknowledgement (generic engine; alert types added by later tasks)
- **Primary requirement:** PR-54
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/notifications/**`, `drizzle/**`, `tests/notifications/**`, `src/db/schema/index.ts`, `src/modules/notifications/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-010
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-54 passes with a test alert type; acknowledgement records who and when
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-017: Settings registry SET-1–SET-49: typed values, bounds, scope, versions, drafts and approvals, Kembalikan ke default, snapshot helper
- **Primary requirement:** PR-38
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/settings/**`, `drizzle/**`, `tests/settings/**`, `src/app/(app)/pengaturan/**`, `tests/ui/pengaturan.spec.ts`, `src/db/schema/index.ts`, `src/modules/settings/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-011
- **Visual Contract:** Visual contract per `docs/spec/19` §2.17 and §5; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenarios PR-38 (out of bounds, restore default) pass; every SET row in `19` §5 exists with its default, bound and changer; fixed rules are absent from the registry; browser check of the Pengaturan editor including Kembalikan ke default; SET-44 accepts month_end or day(1..28), defaults to month_end and never changes the monthly cadence
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-018: Vendor profile with placeholder marking and residency fields (DATA-47)
- **Primary requirement:** PR-55
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/vendor/profile/**`, `drizzle/**`, `tests/vendor/profile.test.ts`, `src/db/schema/index.ts`, `src/modules/vendor/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-008
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-55 passes; placeholder values render marked and block production go-live
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-019: Compliance register: evidence items, file versions with checksum, approvals bound to file/config version, feature-gate evaluator (DATA-71)
- **Primary requirement:** PR-97
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/compliance/**`, `drizzle/**`, `tests/compliance/**`, `src/app/(app)/kepatuhan/**`, `src/app/vendor/kepatuhan/**`, `tests/ui/kepatuhan.spec.ts`, `src/db/schema/index.ts`, `src/modules/compliance/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-018, T-011
- **Visual Contract:** Visual contract per `docs/spec/17` UX-58; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenarios PR-97 pass with a test gate; a new evidence file version reopens the gate; expiry closes it; vendor-level items invisible to tenants except status view
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-020: Vendor staff and roles with TOTP, IP allowlist, maker-checker for fee change, suspension, exit, waiver, clinical grant
- **Primary requirement:** PR-57
- **Risk Level:** R4
- **Allowed Paths:** `src/modules/vendor/staff/**`, `drizzle/**`, `tests/vendor/staff.test.ts`, `src/db/schema/index.ts`, `src/modules/vendor/schema.ts`
- **Protected Paths:** `src/modules/vendor/**`
- **Depends On:** T-006, T-011
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-57 passes; dual vendor/clinic identity refused without both approvals
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-021: Vendor console on its own hostname with separate __Host- cookies, strict CSP, no clinic session accepted (SEC-21)
- **Primary requirement:** PR-57
- **Risk Level:** R3
- **Allowed Paths:** `src/app/vendor/**`, `src/proxy.ts`, `tests/vendor/host.test.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-020
- **Visual Contract:** Visual contract per `docs/spec/17` UX-40–UX-49 shell (desktop-first); tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Tests: clinic session cookie rejected on vendor host and vice versa; CSP header present; tenant strings escaped in vendor tables
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-022: Tenant lifecycle states and suspension effects (TEN-12)
- **Primary requirement:** PR-56
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/vendor/lifecycle/**`, `drizzle/**`, `tests/vendor/lifecycle.test.ts`, `src/db/schema/index.ts`, `src/modules/vendor/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-020
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-56 manual suspension keeps records passes; suspended tenants keep care-message eligibility (the aftercare half of PR-56 completes in the aftercare task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-023: Tenant provisioning: create brand + PT + first branch from vendor console; processor agreement gate before onboarding
- **Primary requirement:** PR-1
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/vendor/tenants/**`, `src/app/vendor/tenant/**`, `tests/vendor/tenants.test.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-022, T-019
- **Visual Contract:** Visual contract per `docs/spec/17` UX-40; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Creating a tenant writes registry, tenant and branch rows; moving to onboarding is refused while the processor-agreement evidence is not approved
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-024: Onboarding grant: configuration-only scope, draft invitations (withdrawn by DEC-246: only the clinic invites staff), owner-confirmed, never Level 2 roles, imports owner-started (TEN-13)
- **Primary requirement:** PR-58
- **Risk Level:** R4
- **Allowed Paths:** `src/modules/vendor/onboarding/**`, `drizzle/**`, `tests/vendor/onboarding.test.ts`, `src/db/schema/index.ts`, `src/modules/vendor/schema.ts`
- **Protected Paths:** `src/modules/vendor/**`
- **Depends On:** T-023
- **Visual Contract:** Not applicable
- **Done when:** Scenarios PR-58 pass (no clinical read; self-invite as Owner refused); grant expires at go-live or day 30
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-025: Support sessions: scope by object kind, TTL ≤ 2 h, operator RLS predicates (TEN-14, TEN-17)
- **Primary requirement:** PR-53
- **Risk Level:** R4
- **Allowed Paths:** `src/modules/vendor/support/**`, `src/db/rls/operator.sql`, `drizzle/**`, `tests/vendor/support.test.ts`, `src/db/schema/index.ts`, `src/modules/vendor/schema.ts`
- **Protected Paths:** `src/db/rls/**`
- **Depends On:** T-024, T-003
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-53 passes; RLS tests for in-scope, out-of-scope and expired sessions pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-026: Support-session scope approval and read audit: owner approval for clinical/specific personal data, every read listed (TEN-14)
- **Primary requirement:** PR-60
- **Risk Level:** R4
- **Allowed Paths:** `src/modules/vendor/support/scope.ts`, `tests/vendor/support-scope.test.ts`
- **Protected Paths:** `src/modules/vendor/**`
- **Depends On:** T-025
- **Visual Contract:** Not applicable
- **Done when:** Scenarios PR-60 (owner sees access, clinical scope without approval, expired grant) pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-027: Onboarding checklist per tenant/branch and go-live confirmation
- **Primary requirement:** PR-59
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/vendor/checklist/**`, `src/app/vendor/onboarding/**`, `tests/vendor/checklist.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/vendor/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-025
- **Visual Contract:** Visual contract per `docs/spec/17` UX-41 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-59 passes: go-live refused naming a blocking item, refused with fewer than two vendor staff, and refused while the clinical go-live evidence (Q-07 authority matrix, PR-97) is unapproved; go-live date recorded for server-fee billing
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-028: Owner view Saya › Akses Vendor (UX-48): grants, sessions, reads, infrastructure access, dual identities; end session; approve clinical scope
- **Primary requirement:** PR-60
- **Risk Level:** R3
- **Allowed Paths:** `src/app/(app)/saya/akses-vendor/**`, `tests/ui/akses-vendor.spec.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-025, T-013, T-026
- **Visual Contract:** Visual contract per `docs/spec/17` UX-48 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Browser check: owner sees a seeded session with reads and can end it; approval request appears for a clinical-scope session
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-029: Admin Pusat, Marketing, Purchasing, Internal auditor roles with role-aware RLS readers (TEN-18) and owner-only guard
- **Primary requirement:** PR-63
- **Risk Level:** R4
- **Allowed Paths:** `src/modules/org/roles/**`, `src/db/rls/readers.sql`, `tests/rls/readers.test.ts`
- **Protected Paths:** `src/db/rls/**`
- **Depends On:** T-007, T-003
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-63 Admin Pusat cannot grant Owner passes; projection test per role × table generated from the 07 matrix passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-030: Ganti Cabang / Ganti Klinik / Ganti Peran with active context under the title
- **Primary requirement:** PR-84
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/org/context/**`, `src/app/(app)/saya/**`, `tests/org/context.test.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-029, T-013
- **Visual Contract:** Visual contract per `docs/spec/17` 17 Navigation and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Context switching records the active branch, brand and acting role on actions (full PR-84 with Antrean in the walk-in task; PR-3 acting role with signing in the signing task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-031: Staf & Undangan UX-3: staff, invitations and credential-status segments; Pengguna & Akses permission matrix, membership sessions, duties and change log
- **Primary requirement:** PR-91
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/org/access/**`, `src/app/(app)/pengguna-akses/**`, `tests/org/access.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/org/schema.ts`, `src/app/(app)/staf/**`, `src/modules/org/staff/**`, `tests/ui/staf.spec.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-030, T-007
- **Visual Contract:** Visual contract per `docs/spec/17` UX-3 and `docs/spec/19` Staf & Undangan (all segments); tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-91 passes; revoking ends only that membership's sessions; an already open session loses access within 60 s; browser checks of staff list/detail, invite creation/acceptance and credential-status segment using fixtures (credential verification actions completed in the credentials task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-032: M0 exit review: run all M0 scenarios, RLS, isolation and auth suites; independent R4 review recorded
- **Primary requirement:** PR-1
- **Risk Level:** R4
- **Allowed Paths:** `docs/evidence/m0/**`, `STATUS.md`, `.delivery/**`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-004, T-031, T-027, T-028, T-017, T-015, T-016, T-014, T-021, T-026, T-005
- **Visual Contract:** Not applicable
- **Done when:** `pnpm test:rls && pnpm test:isolation && pnpm test -- m0` pass in CI; independent reviewer PASS recorded in `.delivery/`
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

### Milestone M1

#### T-033: Catalog versions with clinical-review publishing gate
- **Primary requirement:** PR-41
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/catalog/**`, `drizzle/**`, `tests/catalog/**`, `src/app/(app)/katalog/**`, `src/db/schema/index.ts`, `src/modules/catalog/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-032
- **Visual Contract:** Visual contract per `docs/spec/17` UX-25; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-41 passes; catalog versions are immutable once referenced (CLIN-011 old receipts and entitlements complete in the packages task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-034: Master Layanan: durations, resources, staff eligibility, BHP recipe, consent and aftercare links, online-bookable (DATA-62) + UX-25 screen
- **Primary requirement:** PR-88
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/catalog/service/**`, `src/app/(app)/layanan/**`, `drizzle/**`, `tests/catalog/service.test.ts`, `src/db/schema/index.ts`, `src/modules/catalog/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-033, T-014
- **Visual Contract:** Visual contract per `docs/spec/17` UX-25 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Master Layanan saved and versioned with resources and staff eligibility (scenario PR-88 slot effect in the booking task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-035: Branch price overrides (owner only), effective-dated
- **Primary requirement:** PR-42
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/catalog/prices/**`, `drizzle/**`, `tests/catalog/prices.test.ts`, `src/app/(app)/katalog/harga-cabang/**`, `src/db/schema/index.ts`, `src/modules/catalog/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-033
- **Visual Contract:** Visual contract per `docs/spec/17` UX-25 branch price tab; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Branch price override stored owner-only and effective-dated; Admin Pusat cannot override (invoice half of scenario PR-42 in the cashier task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-036: Branch master UX-2: hours, closures, rooms, devices, services, WhatsApp, map, publish window, licence fields (SET-46)
- **Primary requirement:** PR-2
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/org/branches/**`, `src/app/(app)/pengaturan/cabang/**`, `tests/org/branches.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/org/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-032, T-014
- **Visual Contract:** Visual contract per `docs/spec/17` UX-2 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Branch master saved and audited; browser check UX-2 (slot half of PR-2 in the booking task, public listing half in the public-site task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-037: Patient registration with identity types, guardian, duplicate decision, encrypted NIK + blind index (UX-4)
- **Primary requirement:** PR-5
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/patients/**`, `src/app/(app)/pasien/baru/**`, `drizzle/**`, `tests/patients/**`, `src/db/schema/index.ts`, `src/modules/patients/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-032, T-014
- **Visual Contract:** Visual contract per `docs/spec/17` UX-4 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-5 passes; NIK never stored in clear; one phone for two patients does not expose either; scenario PR-1 tenant isolation passes in full (patients of two tenants, audit event recorded)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-038: Consent ledger with immutable consent-text versions and withdrawal
- **Primary requirement:** PR-4
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/patients/consents/**`, `drizzle/**`, `tests/patients/consents.test.ts`, `src/db/schema/index.ts`, `src/modules/patients/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-037
- **Visual Contract:** Not applicable
- **Done when:** Consent-ledger half of scenario PR-4 passes (withdrawal recorded, text versions immutable); the full scenario completes in the outbound task
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-039: Privacy workspace: consent texts, consent ledger view, processors, breach register with 72 h deadline and notices (UX-30 ▸ Privasi)
- **Primary requirement:** PR-92
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/privacy/**`, `src/app/(app)/privasi/**`, `drizzle/**`, `tests/privacy/**`, `src/db/schema/index.ts`, `src/modules/privacy/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-038
- **Visual Contract:** Visual contract per `docs/spec/17` UX-30 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-92 passes; breach state transitions audited
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-040: Patient profile 360° with role projections and patient copy (UX-29)
- **Primary requirement:** PR-49
- **Risk Level:** R3
- **Allowed Paths:** `src/app/(app)/pasien/[id]/**`, `src/modules/patients/profile.ts`, `tests/patients/profile.test.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-038
- **Visual Contract:** Visual contract per `docs/spec/17` UX-29 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Role projections of scenario PR-49 pass (cashier sees no clinical tabs; projection test per role); the record-copy half passes in the signing task
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-041: Patient list UX-4 (filters and saved segments) and global patient search under RLS: masked phone, rate limit, no query logging, abuse alert
- **Primary requirement:** PR-76
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/patients/search/**`, `tests/patients/search.test.ts`, `src/app/(app)/pasien/page.tsx`, `src/app/(app)/pasien/_components/**`, `tests/ui/pasien-list.spec.ts`, `src/modules/patients/schema.ts`, `drizzle/**`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-040
- **Visual Contract:** Visual contract per `docs/spec/17` UX-4 and `docs/spec/19` §2 Daftar Pasien; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-76 passes; query string absent from logs; rate limit enforced; browser check of Daftar Pasien filters and persisted saved segments; cross-tenant negatives on list and saved segments
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-042: Duplicate patient merge (records officer), audited and reversible
- **Primary requirement:** PR-85
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/patients/merge/**`, `tests/patients/merge.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/patients/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-040
- **Visual Contract:** Not applicable
- **Done when:** Merge then unmerge restores both patients with all linked rows; audit shows actor and reason
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-043: Staff schedules (shifts, leave) per branch (UX-33)
- **Primary requirement:** PR-48
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/scheduling/rosters/**`, `src/app/(app)/jadwal-staf/**`, `tests/scheduling/rosters.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/scheduling/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-036
- **Visual Contract:** Visual contract per `docs/spec/17` UX-33 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Roster shifts and leave persist per branch; module-level availability excludes a doctor on leave (full scenario PR-48 roster in the booking task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-044: Booking engine: valid slots from service master, resources reserved together, channel and source, slot hold
- **Primary requirement:** PR-6
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/scheduling/booking/**`, `drizzle/**`, `tests/scheduling/booking.test.ts`, `src/db/schema/index.ts`, `src/modules/scheduling/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-034, T-043
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-6 passes; overlapping reservations refused by exclusion constraint; scenario PR-88 (no device → no slot) passes; bookings store the catalog version used; slot half of scenario PR-2 (branch hours and closures limit slots) passes; full scenario PR-48 roster passes: requesting a slot for a doctor on leave yields no slot
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-045: Jadwal UX-5: calendar views, appointment states, Ubah Jadwal, Batalkan, Tandai Tidak Datang (DP effects in M4)
- **Primary requirement:** PR-83
- **Risk Level:** R2
- **Allowed Paths:** `src/app/(app)/jadwal/**`, `src/modules/scheduling/appointments/**`, `tests/scheduling/appointments.test.ts`
- **Protected Paths:** None
- **Depends On:** T-044
- **Visual Contract:** Visual contract per `docs/spec/17` UX-5 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Appointment states and actions of scenario PR-83 no-show without DP pass (state no-show, no money moves); the CS follow-up half passes in the follow-ups task; browser check UX-5 phone agenda and desktop week
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-046: Lateness release setting (SET-15)
- **Primary requirement:** PR-8
- **Risk Level:** R1
- **Allowed Paths:** `src/modules/scheduling/lateness.ts`, `tests/scheduling/lateness.test.ts`
- **Protected Paths:** None
- **Depends On:** T-045
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-8 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-047: Check-in, visit with independent states, Hari Ini board with VisitTrack and Belum dibayar section (UX-6)
- **Primary requirement:** PR-7
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/visits/**`, `src/app/(app)/hari-ini/**`, `drizzle/**`, `tests/visits/**`, `src/db/schema/index.ts`, `src/modules/visits/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-045, T-040
- **Visual Contract:** Visual contract per `docs/spec/17` UX-6 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Board and close blocker of scenario PR-7 pass for an unpaid bill; the unpaid-addition half passes in the additions task
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-048: Walk-in registration and daily queue numbers; paired TV display without names
- **Primary requirement:** PR-71
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/visits/queue/**`, `src/app/(app)/antrean/**`, `tests/visits/queue.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/visits/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-047
- **Visual Contract:** Visual contract per `docs/spec/17` UX-6 ▸ Antrean and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-71 passes; TV payload contains no patient name; Scenario PR-84 branch switch passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-049: M1 exit: book → check-in → board on a real database; all M1 scenarios
- **Primary requirement:** PR-7
- **Risk Level:** R2
- **Allowed Paths:** `docs/evidence/m1/**`, `STATUS.md`
- **Protected Paths:** None
- **Depends On:** T-048, T-046, T-042, T-041, T-039, T-035
- **Visual Contract:** Not applicable
- **Done when:** `pnpm test -- m1` and `pnpm test:ui -- m1` pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

### Milestone M2

#### T-050: Credential model (STR lifetime, SIP per branch) and expiry alerts 60/30/7
- **Primary requirement:** PR-73
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/org/licences/**` (DEC-062), `tests/org/credentials.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/app/(app)/staf/**`, `tests/ui/staf-kredensial.spec.ts`, `src/modules/org/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-049
- **Visual Contract:** Visual contract per `docs/spec/17` UX-3 credential verification segment; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-73 passes; no alert for lifetime STR; browser check of STR/SIP credential verification in Staf & Undangan; expired/invalid credentials remain blocked
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-051: BC Pendampingan flow (UX-7): intake, photos, Observasi Kulit, Kirim ke Dokter; no scores
- **Primary requirement:** PR-9
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/clinical/intake/**`, `src/app/(app)/pendampingan/**`, `drizzle/**`, `tests/clinical/intake.test.ts`, `src/db/schema/index.ts`, `src/modules/clinical/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-049
- **Visual Contract:** Visual contract per `docs/spec/17` UX-7 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-9 and CLIN-001–003 pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-052: Lembar Pemeriksaan (UX-8): verify intake, SOAP templates, face map with dose per point, staged plan, BC/FO projection
- **Primary requirement:** PR-10
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/clinical/exam/**`, `src/app/(app)/pemeriksaan/**`, `drizzle/**`, `tests/clinical/exam.test.ts`, `src/db/schema/index.ts`, `src/modules/clinical/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-051
- **Visual Contract:** Visual contract per `docs/spec/17` UX-8 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-10 and CLIN-004, CLIN-012 pass; BC projection shows items and prices only
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-053: Signing, immutability, 2×24 h correction, late corrections via approval, patient copy, retention
- **Primary requirement:** PR-13
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/clinical/records/**`, `drizzle/**`, `tests/clinical/records.test.ts`, `src/db/schema/index.ts`, `src/modules/clinical/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-052
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-13 and CLIN-014, CLIN-023 pass; patient record copy of scenario PR-49 passes; scenario PR-3 acting role for multi-role staff passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-054: Procedure consent (UX-39) and start gates: credentials, competence, contraindication, consent matches items and doses
- **Primary requirement:** PR-11
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/clinical/consent/**`, `src/app/(app)/persetujuan-tindakan/**`, `tests/clinical/consent.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/clinical/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-053, T-050
- **Visual Contract:** Visual contract per `docs/spec/17` UX-39 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-11 and CLIN-005, CLIN-022 pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-055: Private clinical media with short-lived tokens; photo compare
- **Primary requirement:** PR-32
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/clinical/media/**`, `tests/clinical/media.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/clinical/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-052
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-32 and CLIN-015, CLIN-021, CLIN-026 pass; tokens expire ≤ 10 min
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-056: Permintaan Klinis (UX-27): additions, plan changes, substitutions decided by clinician
- **Primary requirement:** PR-45
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/clinical/requests/**`, `src/app/(app)/permintaan/**`, `tests/clinical/requests.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/clinical/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-054
- **Visual Contract:** Visual contract per `docs/spec/17` UX-27 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-45 passes (payment effects integrate in M4)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-057: Keluhan Klinis and Layanan tasks from visit notes and staff flags, SET-31 targets (UX-28)
- **Primary requirement:** PR-43
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/clinical/complaints/**`, `src/app/(app)/keluhan/**`, `tests/clinical/complaints.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/clinical/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-053
- **Visual Contract:** Visual contract per `docs/spec/17` UX-28 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-43 visit-note flag and CLIN-016 pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-058: Document templates (UX-54) and signed medical letters
- **Primary requirement:** PR-74
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/documents/**`, `src/app/(app)/templat/**`, `tests/documents/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/documents/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-053
- **Visual Contract:** Visual contract per `docs/spec/17` UX-54 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-74 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-059: M2 exit: clinical scenarios and CLIN set
- **Primary requirement:** PR-13
- **Risk Level:** R3
- **Allowed Paths:** `docs/evidence/m2/**`, `STATUS.md`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-056, T-057, T-058, T-050, T-055
- **Visual Contract:** Not applicable
- **Done when:** `pnpm test -- m2` passes including CLIN-001–005, 012, 014–016, 021–023, 026; independent R3 review recorded
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

### Milestone M3

#### T-060: Items, batches, opened vials, FEFO, min/target, counts (UX-11)
- **Primary requirement:** PR-17
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/inventory/**`, `src/app/(app)/stok/**`, `drizzle/**`, `tests/inventory/items.test.ts`, `src/db/schema/index.ts`, `src/modules/inventory/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-059
- **Visual Contract:** Visual contract per `docs/spec/17` UX-11 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Items, batches and FEFO of scenario PR-17 and CLIN-019 pass; stock-adjustment approval type attaches to the inbox (PR-44); the transfer half passes in the depots task
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-061: Depots, batch holdings, atomic linked transfers (DATA-63)
- **Primary requirement:** PR-89
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/inventory/depots/**`, `drizzle/**`, `tests/inventory/depots.test.ts`, `src/db/schema/index.ts`, `src/modules/inventory/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-060
- **Visual Contract:** Not applicable
- **Done when:** Scenarios PR-89 (transfer, concurrent transfers) pass; transfer half of scenario PR-17 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-062: Material lifecycle request → issue → consume/return/waste; no double deduction
- **Primary requirement:** PR-16
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/inventory/materials/**`, `tests/inventory/materials.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/inventory/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-061
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-16 and CLIN-008 pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-063: Moving average cost per item per branch
- **Primary requirement:** PR-46
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/inventory/costing/**`, `tests/inventory/costing.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/inventory/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-062
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-46 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-064: Ruang Tindakan checklist, staged timer, four outcomes, session effects contract (UX-9)
- **Primary requirement:** PR-14
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/treatment/**`, `src/app/(app)/ruang/**`, `drizzle/**`, `tests/treatment/**`, `src/db/schema/index.ts`, `src/modules/treatment/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-062
- **Visual Contract:** Visual contract per `docs/spec/17` UX-9 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Four outcomes of scenario PR-14 pass; session effects pass in the packages task and the commission effect in the commission task
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-065: Siapkan & Serahkan: prep list, seven checks, quarantine/recall blocks, labels (UX-10)
- **Primary requirement:** PR-18
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/pharmacy/**`, `src/app/(app)/apotek/**`, `tests/pharmacy/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/pharmacy/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-064
- **Visual Contract:** Visual contract per `docs/spec/17` UX-10 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-18 and CLIN-017, CLIN-018, CLIN-024, CLIN-025 pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-066: Suppliers and supplier returns
- **Primary requirement:** PR-75
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/purchasing/suppliers/**`, `tests/purchasing/returns.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/purchasing/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-063
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-75 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-067: Purchase orders, goods receipts (GRNI), supplier invoices, payments, allocations, credit applications (UX-52)
- **Primary requirement:** PR-90
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/purchasing/**`, `src/app/(app)/pembelian/**`, `drizzle/**`, `tests/purchasing/payables.test.ts`, `src/db/schema/index.ts`, `src/modules/purchasing/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-066
- **Visual Contract:** Visual contract per `docs/spec/17` UX-52 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenarios PR-90 (payable, no double allocation) pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-068: Logbooks (sterilization, calibration, B3 waste) and patient-safety incident register
- **Primary requirement:** PR-82
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/safety/**`, `src/app/(app)/logbook/**`, `tests/safety/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/safety/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-064
- **Visual Contract:** Visual contract per `docs/spec/17` UX-9 ▸ Logbook, UX-28 ▸ Insiden and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-82 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-069: M3 exit: stock fixtures reconcile, no double deduction, depots never negative
- **Primary requirement:** PR-16
- **Risk Level:** R3
- **Allowed Paths:** `docs/evidence/m3/**`, `STATUS.md`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-065, T-067, T-068
- **Visual Contract:** Not applicable
- **Done when:** `pnpm test -- m3` passes; independent R3 review recorded
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

### Milestone M4

#### T-070: Money fixture document: expected ledger lines, VAT and commission for PLAN §3 scenarios 1–20 (document task, before M4 code)
- **Primary requirement:** PR-19
- **Risk Level:** R2
- **Allowed Paths:** `docs/spec/fixtures/money-scenarios.md`
- **Protected Paths:** None
- **Depends On:** T-069
- **Visual Contract:** Not applicable
- **Done when:** Fixture document exists with a table per scenario; finance owner sign-off recorded; accountant review requested in the compliance register
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-071: Invoice and tax foundation: frozen price, tax category snapshot, PKP gate via compliance register, PKP turnover monitor
- **Primary requirement:** PR-24
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/cashier/invoice/**`, `src/modules/tax/**`, `drizzle/**`, `tests/tax/**`, `src/db/schema/index.ts`, `src/modules/cashier/schema.ts`, `src/modules/tax/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-070, T-019
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-24 passes; VAT switch refused without approved tax-advice evidence (PR-97); tax-policy unit checks for the PKP boundary and VAT tax point pass (full money scenarios 16, 19 in the packages task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-072: Kasir (UX-12): invoices, split tender, proportional allocation, receipts, counter sale, void via approval
- **Primary requirement:** PR-19
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/cashier/**`, `src/app/(app)/kasir/**`, `tests/cashier/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/cashier/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-071
- **Visual Contract:** Visual contract per `docs/spec/17` UX-12 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-19 and money scenario 1 pass; scenario PR-42 branch price on an invoice passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-073: Payment port and mock adapter (UX-56) with contract suite; mock hidden in production
- **Primary requirement:** PR-68
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/payments/**`, `src/app/(app)/simulasi/**`, `tests/payments/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/payments/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-072
- **Visual Contract:** Visual contract per `docs/spec/17` UX-56; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-68 and money scenario 18 pass; TD-43 contract suite passes against the mock (scenario 20 is verified in the ledger task with a synthetic settlement)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-074: Additional treatment payment flow, release before payment, receivable fallback, close guard
- **Primary requirement:** PR-15
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/cashier/additions/**`, `tests/cashier/additions.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/cashier/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-072, T-056
- **Visual Contract:** Not applicable
- **Done when:** Scenarios PR-15 alerts and PR-15 cannot close unpaid, CLIN-020, CLIN-025 and the domain part of money scenario 3 pass; PR-7 unpaid-addition blocker passes (receivable conversion in refunds; full PR-15 receivable after the WhatsApp-bill fallback in outbound)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-075: Patient balance ledger (never expires)
- **Primary requirement:** PR-21
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/balance/**`, `tests/balance/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/balance/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-072
- **Visual Contract:** Not applicable
- **Done when:** Balance ledger tests pass: scenario PR-21 balance never expires; entries never negative (product refund parts of money scenario 15 in the refunds task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-076: Packages: unlock by paid value, reserve/redeem, expiry and cancellation to balance
- **Primary requirement:** PR-20
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/packages/**`, `drizzle/**`, `tests/packages/**`, `src/db/schema/index.ts`, `src/app/(app)/kasir/paket-saldo/**`, `tests/ui/paket-saldo.spec.ts`, `src/modules/packages/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-072, T-075, T-074
- **Visual Contract:** Visual contract per `docs/spec/17` UX-13; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-20, PR-14 session effects, CLIN-006, 007, 009, 010, 011, 028 and the domain parts of money scenarios 2, 5, 7, 8, 11, 12 (substitution), 13, 16, 19 pass (commission parts in the commission task)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-077: Booking DP lifecycle incl. no-show and reschedule effects (PR-83 integration)
- **Primary requirement:** PR-22
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/cashier/deposits/**`, `tests/cashier/deposits.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/cashier/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-075, T-045
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-22 and the money part of PR-83 no-show with DP (DP forfeited) pass; money scenarios 6, 17 pass with gross-DP fixtures: DP moved to balance (VAT reversed, balance gross), spent later, and clinic-caused cash refund, all balanced with no duplicate VAT
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-078: Refunds (balance default, cash exception), receivables and write-offs (UX-14)
- **Primary requirement:** PR-21
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/cashier/receivables/**`, `src/app/(app)/piutang/**`, `tests/cashier/receivables.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/cashier/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-077
- **Visual Contract:** Visual contract per `docs/spec/17` UX-14 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** PR-21 refund goes to balance by default and PR-63 Admin Pusat boundary pass; PR-37 owner write-off passes at module level (owner self-approval, mandatory reason, audit; commission exclusion completed in commission); PR-15 receivable conversion passes at module level (full WhatsApp-bill fallback in outbound); money scenarios 9 and 15 and the receivable half of 3 pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-079: Consultation fee and free controls
- **Primary requirement:** PR-12
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/cashier/consultation/**`, `tests/cashier/consultation.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/cashier/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-072, T-078
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-12 and money scenario 4 pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-080: Manual discount limits per role and approval
- **Primary requirement:** PR-72
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/cashier/discounts/**`, `tests/cashier/discounts.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/cashier/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-072
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-72 passes; approver capped by own limit
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-081: Promo codes with atomic quota (BILL-36)
- **Primary requirement:** PR-77
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/promo/**`, `drizzle/**`, `tests/promo/**`, `src/db/schema/index.ts`, `src/modules/promo/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-080
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-77 passes; two concurrent cashiers cannot exceed quota
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-082: Family package sharing switch, beneficiaries, locked reservations
- **Primary requirement:** PR-93
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/packages/sharing/**`, `tests/packages/sharing.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/packages/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-076
- **Visual Contract:** Not applicable
- **Done when:** Scenarios PR-93 (disabled by default, concurrent beneficiaries) pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-083: Reminder-only instalment schedules for packages and receivables
- **Primary requirement:** PR-96
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/packages/schedules/**`, `tests/packages/schedules.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/packages/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-078, T-076
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-96 passes; schedule never unlocks or creates debt
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-084: Expenses and petty cash (posting integrates in M8)
- **Primary requirement:** PR-79
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/expenses/**`, `src/app/(app)/keuangan/biaya/**`, `tests/expenses/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/expenses/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-072, T-067
- **Visual Contract:** Visual contract per `docs/spec/17` UX-22 ▸ Biaya; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-79 passes; unpaid expense creates one payable document
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-085: Tutup Kasir (UX-15): any variance → manager approval, above SET-13 → owner
- **Primary requirement:** PR-19
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/cashier/shifts/**`, `src/app/(app)/kasir/tutup/**`, `tests/cashier/shifts.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/cashier/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-072
- **Visual Contract:** Visual contract per `docs/spec/17` UX-15 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Shift close tests: non-zero variance always waits for approval; above threshold escalates
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-086: M4 exit: domain money scenarios 1–9, 11–13, 15–19 (commission M5; journals and scenario 20 M8)
- **Primary requirement:** PR-19
- **Risk Level:** R3
- **Allowed Paths:** `docs/evidence/m4/**`, `STATUS.md`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-073, T-079, T-074, T-078, T-081, T-082, T-083, T-084, T-085
- **Visual Contract:** Not applicable
- **Done when:** `pnpm test -- money` passes for the domain behaviour of money scenarios 1–9, 11–13, 15–19 (commission parts and scenario 14 in M5, journal lines and scenario 20 in M8); independent R3 review recorded
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

### Milestone M5

#### T-087: Commission engine: rules, snapshots, contributions, adjustments, carry-forward, batches, per-recipient export (UX-16)
- **Primary requirement:** PR-23
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/commission/**`, `src/app/(app)/komisi/**`, `drizzle/**`, `tests/commission/**`, `src/db/schema/index.ts`, `src/modules/commission/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-086
- **Visual Contract:** Visual contract per `docs/spec/17` UX-16 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-23, PR-14 commission effect and money scenarios 10 and 14 pass; commission parts of money scenarios 11 and 12 pass; full scenario PR-37 owner write-off passes, including exclusion from commission payment
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-088: BC targets and staff scorecard
- **Primary requirement:** PR-47
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/commission/targets/**`, `tests/commission/targets.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/commission/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-087
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-47 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

### Milestone M6

#### T-089: WABA onboarding state machine (Embedded Signup, BSP fallback), numbers, encrypted PIN, token vault
- **Primary requirement:** PR-27
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/messaging/waba/**`, `drizzle/**`, `tests/messaging/waba.test.ts`, `src/db/schema/index.ts`, `src/modules/messaging/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-032
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-27 passes with recorded fixtures; no live Meta call in tests
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-090: Pesan inbox (UX-17): routing, assignment, 24 h window, templates, raw webhook receipts
- **Primary requirement:** PR-28
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/messaging/inbox/**`, `src/app/(app)/pesan/**`, `tests/messaging/inbox.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/messaging/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-089
- **Visual Contract:** Visual contract per `docs/spec/17` UX-17 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-28 passes; webhook replay fixtures (duplicate, late, out of order, bad signature) pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-091: Complaint flag from inbox messages into Keluhan
- **Primary requirement:** PR-43
- **Risk Level:** R2
- **Allowed Paths:** `src/modules/messaging/inbox/flag.ts`, `tests/messaging/flag.test.ts`
- **Protected Paths:** None
- **Depends On:** T-090, T-057
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-43 inbox flag passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-092: Leads pipeline and source (UX-18)
- **Primary requirement:** PR-29
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/crm/leads/**`, `src/app/(app)/lead/**`, `tests/crm/leads.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/crm/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-090, T-072
- **Visual Contract:** Visual contract per `docs/spec/17` UX-18 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-29 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-093: Follow-up tasks from rules
- **Primary requirement:** PR-30
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/crm/followups/**`, `tests/crm/followups.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/crm/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-092, T-076, T-077
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-30 passes; follow-up tasks for no-shows (PR-83 without and with DP) are created for CS
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-094: Outbound consent, daily budget, no health content in templates
- **Primary requirement:** PR-31
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/messaging/outbound/**`, `tests/messaging/outbound.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `tests/messaging/receivable-fallback.test.ts`, `src/modules/messaging/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-090, T-038, T-078
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-31 passes; scenario PR-4 consent withdrawal passes in full (queued promo not sent, care reminders continue); full scenario PR-15 receivable passes: send the WhatsApp bill through the mock adapter, keep an unpaid visit blocked, then convert to receivable so the bill is settled and the visit can close; the receivable appears at the next visit
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-095: Neutral appointment reminders with Konfirmasi/Ubah Jadwal replies
- **Primary requirement:** PR-69
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/crm/reminders/**`, `tests/crm/reminders.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/crm/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-094, T-045
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-69 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-096: Aftercare via neutral notice and OTP-protected link
- **Primary requirement:** PR-70
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/crm/aftercare/**`, `src/app/(public)/aftercare/**`, `tests/crm/aftercare.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/crm/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-094, T-047, T-053
- **Visual Contract:** Visual contract per `docs/spec/17` UX-51 patient pages (aftercare link); tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-70 passes; WhatsApp text contains no treatment name; scenario PR-56 suspended tenant keeps care messages passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-097: Automation scenarios with occurrences per offset and per-patient cap (UX-55)
- **Primary requirement:** PR-94
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/crm/automation/**`, `src/app/(app)/otomasi/**`, `drizzle/**`, `tests/crm/automation.test.ts`, `src/db/schema/index.ts`, `src/modules/crm/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-095, T-096
- **Visual Contract:** Visual contract per `docs/spec/17` UX-55 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-94 passes; concurrent workers respect the cap
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-098: Satisfaction surveys and review-request rule
- **Primary requirement:** PR-78
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/crm/surveys/**`, `tests/crm/surveys.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/crm/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-097
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-78 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-099: Waitlist and offer on cancellation
- **Primary requirement:** PR-81
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/scheduling/waitlist/**`, `tests/scheduling/waitlist.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/scheduling/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-045
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-81 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-100: Campaigns and segments with sending switched off until Q-15 evidence (UX-19)
- **Primary requirement:** PR-94
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/crm/campaigns/**`, `src/app/(app)/kampanye/**`, `tests/crm/campaigns.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/crm/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-097, T-019
- **Visual Contract:** Visual contract per `docs/spec/17` UX-19 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-94 campaign sending gated passes; segments respect marketing consent
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-101: M6 exit: messaging end to end with recorded fixtures
- **Primary requirement:** PR-28
- **Risk Level:** R2
- **Allowed Paths:** `docs/evidence/m6/**`, `STATUS.md`
- **Protected Paths:** None
- **Depends On:** T-091, T-093, T-098, T-099, T-100, T-088
- **Visual Contract:** Not applicable
- **Done when:** `pnpm test -- m6` passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

### Milestone M7

#### T-102: SATUSEHAT: per-branch credentials, facility-context invariant, identity states, sync ledger, outcome_unknown reconciliation, amendments (UX-23)
- **Primary requirement:** PR-35
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/integrations/satusehat/**`, `src/app/(app)/satusehat/**`, `drizzle/**`, `tests/integrations/satusehat/**`, `src/db/schema/index.ts`, `src/modules/integrations/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-059, T-065
- **Visual Contract:** Visual contract per `docs/spec/17` UX-23 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-35 passes with recorded sandbox fixtures; lost-response and amendment-during-send tests pass; Q-19 official-guide references recorded in the task evidence
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-103: Server-fee billing: fee versions, invoices, proration, AutoLaris attempts and Advice (mock HTTP), waivers, reminders (UX-43, UX-49)
- **Primary requirement:** PR-61
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/vendor/billing/**`, `src/app/vendor/tagihan/**`, `src/app/(app)/saya/tagihan-server/**`, `tests/vendor/billing/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/vendor/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-027
- **Visual Contract:** Visual contract per `docs/spec/17` UX-43, UX-49; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenarios PR-61 (prorata, expired attempt, rc≠00, waiver) pass; no live AutoLaris call in tests; the Advice→paid mapping is a fixture flagged pending Q-13
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

### Milestone M8

#### T-104: Sub-ledgers and roll-forwards (step 1), exports
- **Primary requirement:** PR-25
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/accounting/subledgers/**`, `tests/accounting/subledgers.test.ts`, `src/app/(app)/keuangan/kewajiban/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/accounting/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-086, T-087
- **Visual Contract:** Visual contract per `docs/spec/17` UX-22 ▸ Kewajiban; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-25 passes; roll-forwards reconcile on money fixtures
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-105: Chart of accounts, posting engine from events, periods, statements; journal export gated by posting-map evidence
- **Primary requirement:** PR-26
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/accounting/ledger/**`, `drizzle/**`, `tests/accounting/ledger.test.ts`, `src/app/(app)/keuangan/buku-besar/**`, `src/db/schema/index.ts`, `src/modules/accounting/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-104, T-084, T-067
- **Visual Contract:** Visual contract per `docs/spec/17` UX-22 ▸ Buku Besar; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-26 passes; every fixture posting matches the money fixture document; export refused without evidence; every money scenario 1–20 posts the journal lines of the fixture document; scenario 20 runs with a synthetic gateway settlement posted directly (clearing ends at zero, fee is expense); posting triggers post each economic fact once
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-106: Coretax XML export for PKP tenants, gated
- **Primary requirement:** PR-98
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/accounting/coretax/**`, `tests/accounting/coretax.test.ts`, `src/app/(app)/keuangan/pajak/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/accounting/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-105
- **Visual Contract:** Visual contract per `docs/spec/17` UX-22 ▸ Pajak; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-98 passes; XML validates against the published schema fixture
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-107: Dashboard read models, drill-down and per-role homes (UX-60: Klinis, Marketing, Apotek, Pembelian, Audit, Ruang Saya), K1–K19 computed from fixtures
- **Primary requirement:** PR-33
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/reporting/dashboards/**`, `tests/reporting/dashboards.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/app/(app)/ringkasan/peran/**`, `tests/ui/ringkasan-peran.spec.ts`, `src/modules/reporting/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-104, T-101
- **Visual Contract:** Visual contract per `docs/spec/17` UX-60 and `docs/spec/19` §2.1; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-33 passes; K1–K19 equal fixture expectations; no clinical content in any dashboard payload; browser check of each UX-60 home
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-108: Reconciliation report KPI vs ledger
- **Primary requirement:** PR-34
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/accounting/recon/**`, `tests/accounting/recon.test.ts`, `src/app/(app)/keuangan/rekon/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/accounting/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-105, T-107
- **Visual Contract:** Visual contract per `docs/spec/17` UX-22 ▸ Rekon; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-34 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-109: Ringkasan Owner and Cabang league (PR-33a)
- **Primary requirement:** PR-33
- **Risk Level:** R2
- **Allowed Paths:** `src/app/(app)/ringkasan/owner/**`, `tests/reporting/pr-33a.test.ts`
- **Protected Paths:** None
- **Depends On:** T-107
- **Visual Contract:** Visual contract per `docs/spec/17` UX-20, UX-37 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-33a passes; browser check UX-20, UX-37
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-110: Ringkasan Cabang (manager) (PR-33b)
- **Primary requirement:** PR-33
- **Risk Level:** R2
- **Allowed Paths:** `src/app/(app)/ringkasan/cabang/**`, `tests/reporting/pr-33b.test.ts`
- **Protected Paths:** None
- **Depends On:** T-107
- **Visual Contract:** Visual contract per `docs/spec/17` UX-21 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-33b passes; browser check UX-21
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-111: FO shift summary on Hari Ini (PR-33c)
- **Primary requirement:** PR-33
- **Risk Level:** R2
- **Allowed Paths:** `src/app/(app)/hari-ini/ringkasan/**`, `tests/reporting/pr-33c.test.ts`
- **Protected Paths:** None
- **Depends On:** T-107
- **Visual Contract:** Visual contract per `docs/spec/17` UX-6 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-33c passes; browser check UX-6
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-112: Pasienku (BC home) (PR-33d)
- **Primary requirement:** PR-33
- **Risk Level:** R2
- **Allowed Paths:** `src/app/(app)/pasienku/**`, `tests/reporting/pr-33d.test.ts`
- **Protected Paths:** None
- **Depends On:** T-107
- **Visual Contract:** Visual contract per `docs/spec/17` UX-35 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-33d passes; browser check UX-35
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-113: Ringkasan CS (PR-33e)
- **Primary requirement:** PR-33
- **Risk Level:** R2
- **Allowed Paths:** `src/app/(app)/ringkasan/cs/**`, `tests/reporting/pr-33e.test.ts`
- **Protected Paths:** None
- **Depends On:** T-107
- **Visual Contract:** Visual contract per `docs/spec/17` UX-36 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-33e passes; browser check UX-36
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-114: Ringkasan Keuangan (PR-33f)
- **Primary requirement:** PR-33
- **Risk Level:** R2
- **Allowed Paths:** `src/app/(app)/keuangan/ringkasan/**`, `tests/reporting/pr-33f.test.ts`
- **Protected Paths:** None
- **Depends On:** T-107
- **Visual Contract:** Visual contract per `docs/spec/17` UX-22 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-33f passes; browser check UX-22
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-115: Admin Pusat home (UX-57, PR-33g)
- **Primary requirement:** PR-33
- **Risk Level:** R1
- **Allowed Paths:** `src/app/(app)/ringkasan/admin-pusat/**`, `tests/reporting/admin-pusat.test.ts`
- **Protected Paths:** None
- **Depends On:** T-109
- **Visual Contract:** Visual contract per `docs/spec/17` UX-57 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-33g passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-116: Reports and KPI dictionary K1–K27 (UX-38, UX-59)
- **Primary requirement:** PR-95
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/reporting/reports/**`, `src/app/(app)/laporan/**`, `tests/reporting/reports.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/reporting/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-107
- **Visual Contract:** Visual contract per `docs/spec/17` UX-38, UX-59 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-95 passes; each K20–K27 value equals its fixture
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-117: Owner daily digest
- **Primary requirement:** PR-80
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/reporting/digest/**`, `tests/reporting/digest.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/reporting/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-116
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-80 passes; digest contains no patient names
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-118: Vendor platform health (UX-45)
- **Primary requirement:** PR-62
- **Risk Level:** R3
- **Allowed Paths:** `src/app/vendor/kesehatan/**`, `tests/vendor/health.test.ts`, `drizzle/**`, `src/db/schema/index.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-103
- **Visual Contract:** Visual contract per `docs/spec/17` UX-45; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-62 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-119: M8 exit: ledger reconciles to sub-ledgers on fixtures; Phase 1 demo walkthrough J1–J8, J10
- **Primary requirement:** PR-26
- **Risk Level:** R3
- **Allowed Paths:** `docs/evidence/m8/**`, `STATUS.md`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-106, T-108, T-115, T-117, T-118, T-102, T-109, T-110, T-111, T-112, T-113, T-114
- **Visual Contract:** Not applicable
- **Done when:** `pnpm test -- m8` passes and `check-scenarios.py --final` exits 0 with 0 deferrals and only owner-amended exceptions; manual owner walkthrough J1–J8, J10 deferred to mandatory synthetic staging acceptance after M9 under DEC-034 (owner amendment 2026-11-24 16:55 WIB `M8-AMEND-4-WALKTHROUGH-STAGING`, recorded in `t119/final/OWNER-AMENDMENT-M8-EXIT-20261124.md`, not signed off and not an M8 exit prerequisite); T-102 TD-31/TD-34 external SATUSEHAT sandbox acceptance remains OPEN/HELD (owner amendment 2026-11-24 16:36 WIB `M8-AMEND-3-TD31-SATUSEHAT`); draft KPIs K4/K12/K14/K15/K17 and G-Q4 U1–U4 remain tracked exceptions (owner amendment 2026-11-23 `M8-AMEND-1`/`M8-AMEND-2`)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

### Milestone M9

#### T-120: Residency configuration and real-patient gate (ARCH-10) bound to compliance evidence
- **Primary requirement:** PR-36
- **Risk Level:** R4
- **Allowed Paths:** `src/modules/platform/residency/**`, `tests/platform/residency.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/platform/schema.ts`
- **Protected Paths:** `src/modules/platform/**`
- **Depends On:** T-119
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-36 passes; patient creation and imports refused while evidence is missing
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-121: Data-subject requests (UX-30) linked to the privacy workspace
- **Primary requirement:** PR-50
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/privacy/requests/**`, `tests/privacy/requests.test.ts`, `src/app/(app)/privasi/permintaan/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/privacy/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-119
- **Visual Contract:** Visual contract per `docs/spec/17` UX-30; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-50 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-122: Tenant export job with manifest and 24 h expiry (UX-32)
- **Primary requirement:** PR-52
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/export/**`, `tests/export/**`, `src/app/(app)/ekspor/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/export/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-119
- **Visual Contract:** Visual contract per `docs/spec/17` UX-32; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-52 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-123: Public site generator and Situs Klinik admin (UX-50, UX-51)
- **Primary requirement:** PR-64
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/public-site/**`, `src/app/(public)/[slug]/**`, `src/app/(app)/situs/**`, `tests/public/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/public-site/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-119
- **Visual Contract:** Visual contract per `docs/spec/17` UX-50, UX-51 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-64 passes; listing half of scenario PR-2 passes; publish refused while the Q-15 counsel evidence (PR-97) is unapproved
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-124: Treatment page rules (Permenkes 1787/2010): no discount, no superlatives, reviewed text, price only when published
- **Primary requirement:** PR-65
- **Risk Level:** R2
- **Allowed Paths:** `src/modules/public-site/rules/**`, `tests/public/rules.test.ts`
- **Protected Paths:** None
- **Depends On:** T-123
- **Visual Contract:** Not applicable
- **Done when:** Scenarios PR-65 pass
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-125: Doctor listing with consent and immediate purge on withdrawal
- **Primary requirement:** PR-66
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/public-site/doctors/**`, `tests/public/doctors.test.ts`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/public-site/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-123
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-66 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-126: Booking with context from public pages, WhatsApp source tag, closed tenants reveal nothing (UX-24)
- **Primary requirement:** PR-67
- **Risk Level:** R3
- **Allowed Paths:** `src/app/(public)/[slug]/booking/**`, `tests/public/booking.spec.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-123, T-044
- **Visual Contract:** Visual contract per `docs/spec/17` UX-24 and `19` row; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (10 State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-67 passes
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-127: Public pixel policy: none on health-intent routes; consented pixels on home and branch only
- **Primary requirement:** PR-39
- **Risk Level:** R2
- **Allowed Paths:** `src/app/(public)/**`, `tests/public/pixels.spec.ts`
- **Protected Paths:** None
- **Depends On:** T-123
- **Visual Contract:** Visual contract per `docs/spec/17` UX-51 (consent banner only); tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenarios PR-39 pass with a network capture
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-128: Opening-data import: batches, dry-run, source-ID map, opening sub-ledgers, owner approval (DATA-58)
- **Primary requirement:** PR-85
- **Risk Level:** R3
- **Allowed Paths:** `src/modules/import/**`, `tests/import/**`, `drizzle/**`, `src/db/schema/index.ts`, `src/modules/import/schema.ts`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-120
- **Visual Contract:** Not applicable
- **Done when:** Scenario PR-85 import dry-run passes; synthetic Numa-shaped file reconciles; re-import creates no duplicates; each imported opening liability and receivable reconciles to its balanced OpeningImportApplied journal in `11`, with no new revenue, VAT or commission
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-129: Vendor console complete tree and public site page set (19 §3–§4)
- **Primary requirement:** PR-87
- **Risk Level:** R1
- **Allowed Paths:** `src/app/vendor/**`, `tests/vendor/tree.spec.ts`, `tests/public/tree.spec.ts`
- **Protected Paths:** None
- **Depends On:** T-118, T-123
- **Visual Contract:** Visual contract per `docs/spec/19` §3–§4; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** Scenario PR-87 passes; the public page set of `19` §4 is checked read-only by `tests/public/tree.spec.ts` (public pages are built in the public-site tasks)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-130: Navigation sweep: every `19` §2 page renders for its allowed roles and is absent for the others
- **Primary requirement:** PR-86
- **Risk Level:** R2
- **Allowed Paths:** `tests/ui/nav-sweep.spec.ts`
- **Protected Paths:** None
- **Depends On:** T-129, T-126, T-122, T-121
- **Visual Contract:** Visual contract per `docs/spec/19` §2; tokens from `DESIGN.md`; states loading/empty/filtered-empty/error/success/blocked (`docs/spec/10` State Copy Patterns); compact 390 and regular 820/1180/1440 layouts per NAV-7.
- **Done when:** `pnpm test:ui -- nav-sweep` passes for every role in the `07` matrix at 390 and 1440 (verification only: a missing page is a defect in its builder task, not built here)
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`

#### T-131: M9 exit checklist: restore drill, residency gate, browser sweep, security review, J9 and J11 walkthroughs
- **Primary requirement:** PR-59
- **Risk Level:** R4
- **Allowed Paths:** `docs/evidence/m9/**`, `STATUS.md`, `RELEASE.md`
- **Protected Paths:** `drizzle/**`, `src/db/rls/**`
- **Depends On:** T-127, T-121, T-122, T-124, T-125, T-126, T-128, T-129, T-130
- **Visual Contract:** Not applicable
- **Done when:** Every item of the PLAN M9 checklist has evidence; NFR-1–NFR-8 probes recorded; independent R4 review recorded
- **Non-Scope:** anything outside Allowed Paths; live provider calls; production data
- **Escalation Conditions:** verification fails after one repair attempt, or the task needs a contract change in `docs/spec/`
