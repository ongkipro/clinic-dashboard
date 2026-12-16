# Code Map — KlinikMu (clinic-dashboard)

The table of contents of this repository's code: where each feature, route,
data model, and job lives, and the rule that holds there. Contracts (`PRD.md`,
`TASKS.md`, `STATUS.md`, ...) are indexed by `AGENTS.md`, not here.

- **Find before scanning:** `codemap --find <terms>` (from anywhere in the repository) ranks the
  entries below; open the named path instead of searching the tree.
- **Keep it current:** after a task, `codemap --changed <base>`
  lists the entries whose paths changed (re-read their notes) and the changed
  paths no entry covers (add one). `codemap --check` fails on an
  unlinked member, a broken link, or an entry without a note.
- **Entry shape:** a list item whose link text and target are the path, then
  a colon and what it is for and the rule that holds there. Link a directory
  when its files share one purpose; link a file when it is an entry point or
  owns a rule. Describe only what the code does today.
- **Both languages:** routes have Indonesian names, so a note gives the menu label and the English
  word. Link text drops the brackets of a dynamic segment; the target keeps them.

<!-- codemap:coverage
# This block and the profile directive start at column zero; an indented
# copy of either is an example. Never copy the inventory markers below. Every path a pattern selects must be linked below.
# `*` is one segment, `**`
# any depth, `!pattern` excludes a path and everything under it. A new module,
# route group, script or test area needs an entry; a new file inside one does not.
*
src/*
src/app/*
src/app/(app)/*
src/app/vendor/*
src/app/api/v1/*
src/modules/*
src/lib/*
src/db/*
src/auth/*
src/workers/*
src/components/*
tests/*
scripts/*
deploy/*
ops/*
!.*
!*.md
!pnpm-lock.yaml
-->

<!-- codemap:inventory:start (rendered by codemap; do not edit) -->

| Coverage pattern | Members |
|---|---|
| `*` | 19 |
| `src/*` | 10 |
| `src/app/*` | 13 |
| `src/app/(app)/*` | 44 |
| `src/app/vendor/*` | 25 |
| `src/app/api/v1/*` | 3 |
| `src/modules/*` | 38 |
| `src/lib/*` | 7 |
| `src/db/*` | 6 |
| `src/auth/*` | 10 |
| `src/workers/*` | 5 |
| `src/components/*` | 5 |
| `tests/*` | 54 |
| `scripts/*` | 12 |
| `deploy/*` | 4 |
| `ops/*` | 1 |

<!-- codemap:inventory:end -->

## Quick find

One line per question an engineer or agent asks most, pointing at its owner.

- [How a write command works (Server Action, tenant context, idempotency key)](src/lib/command.ts): `runCommand` claims the form's key inside the caller's `withTenantContext`; a repeat gets the stored result, the same key with another body is refused. Typical caller: [src/app/(app)/kasir/actions.ts](src/app/(app)/kasir/actions.ts).
- [Which clinic, role and branch a request acts as](src/modules/org/context/store.ts): `requestContext()` runs the session gates, then re-validates the context cookie; `staleContext` in [src/modules/org/context/context.ts](src/modules/org/context/context.ts) refuses a form rendered under another context.
- [Tenant isolation and row-level security (RLS)](src/db/rls/context.ts): `withTenantContext` binds tenant, staff, role and branches to one transaction, and the clinic policies read those values; the vendor operator's read policies also need its support session bound to this backend (`operator_row_read`, [src/db/rls/operator.sql](src/db/rls/operator.sql)).
- [Cross-tenant negative tests](tests/isolation): the gate fails when a page, route, Server Action module, worker job or `*.export.ts` has neither a case in `cases/*.cases.ts` nor an exemption with a reason in `surfaces.ts` (`EXEMPT`), or has both.
- [Roles and the menu each role sees (peran, menu)](src/components/shell/nav.ts): one tree gives the sidebar, phone tabs and landing page per role; a page the role cannot use is absent, not disabled.
- [Hosts, path allow-lists and CSP](src/proxy.ts): the booking, vendor and site hosts serve listed paths only and the app host refuses theirs; a refusal is a bare 404. The lists are in [src/lib/hosts.ts](src/lib/hosts.ts).
- [Issue an invoice and take a payment (tagihan, terima pembayaran)](src/modules/cashier/kasir/kasir.ts): issuing freezes price, tax and VAT on the lines; `receivePayment` splits whole rupiah over them, mirrored by [src/modules/cashier/allocation.ts](src/modules/cashier/allocation.ts).
- [Refund, receivables and write-off (pengembalian dana, piutang)](src/modules/cashier/receivables/receivables.ts): an invoice refund goes to the patient balance unless an approved exception (Persetujuan) pays it out in cash or by transfer; a booking deposit (DP) refunded for a clinic-caused reason is paid back by the owner or a branch manager without an approval (`deposit_refund_clinic`); a delivered unpaid remainder becomes a receivable. Void: `requestVoid` in `kasir.ts`.
- [Contract liability, revenue on performance, ledger posting and gateway settlement](src/modules/accounting/ledger/posting.ts): a payment posts to a liability; revenue posts when a treatment, session, product or consultation is delivered. Payouts: `recordGatewaySettlement` in [src/modules/accounting/subledgers](src/modules/accounting/subledgers).
- [Where commission (komisi) is calculated](drizzle/0102_commission.sql): only in the database: by triggers on settlement facts such as payments, counted treatments and redeemed sessions, and, when a sale's BC attribution is set or corrected after money settled, by `commission_attribution_reconcile` over that invoice's lines; [src/modules/commission](src/modules/commission) handles rules, batches and targets.
- [Stock issue, return and batch recall (stok keluar, kembali, penarikan)](src/modules/inventory/materials/materials.ts): request, issue to the room, then consume or return; hold or recall a batch in [src/modules/inventory/stock.ts](src/modules/inventory/stock.ts), and who received it with `recallTrace` in [src/modules/pharmacy](src/modules/pharmacy).
- [Sign an examination, correct it, add an addendum (tanda tangan rekam medis, RME)](src/modules/clinical/records/records.ts): signing needs a fresh TOTP step-up; within 48 hours the author writes a new version, later only a signed addendum.
- [Consent before a treatment starts (persetujuan tindakan)](src/modules/clinical/consent/consent.ts): `assertCanStart` needs a signed examination, an eligible performer with a valid licence, no unresolved contraindication and an active consent for the items.
- [Find a patient (cari pasien)](src/modules/patients/search/search.ts): by name, exact record number (MRN) or at least 6 phone digits; the query travels in the POST body, never in a URL or log, and is rate-limited (Kasir › Paket & Saldo still reads its search from `?cari=` until `HYG-AUDIT-106`).
- [Import patients, catalog or stock from a spreadsheet (impor)](src/modules/import): a dry run lists the errors per row, then one keyed apply writes every row or none.
- [Export all clinic data (ekspor data klinik)](src/modules/export/tenant.export.ts): Owner only, with a TOTP step-up; the worker builds the file and it expires after 24 hours. Report CSV: [src/app/(app)/laporan/unduh](src/app/(app)/laporan/unduh).
- [Raise or acknowledge a notification (notifikasi)](src/modules/notifications/notifications.ts): addressed to a role at a branch or to one person; the first acknowledgement closes it for everyone; it holds a type code and a reference only.
- [Approval requests and decisions (persetujuan)](src/modules/approvals/approvals.ts): the requester cannot approve, except listed Owner self-actions with a reason; a new type also joins `APPROVAL_TYPES` in [src/modules/approvals/inbox.ts](src/modules/approvals/inbox.ts).
- [WhatsApp inbox, sends and the outbound queue (pesan WA)](src/modules/messaging): queue rows hold ids only and the text is built at send time; no process schedules `runOutboundDispatch`, so queued messages wait.
- [SATUSEHAT reporting](src/modules/integrations/satusehat/satusehat.ts): signing a record only queues an item; `runSatusehatSync` sends through a port whose only adapter is a mock, and no process schedules it.
- [Vendor console writes (konsol vendor)](src/app/vendor/api/console/[action]/route.ts): one JSON route for the console's writes; after the vendor session check, the database checks role, address and TOTP age and logs the outcome. The two team-invitation actions need only the link's token, and ending one of the account's other sessions goes through Better Auth.
- [Support sessions (sesi dukungan vendor, Sesi Dukungan)](src/modules/vendor/support): a session names one clinic and a table scope; each operator read policy admits a row only through `operator_row_read`, which also records it. No page reads clinic rows through a session yet (`withSupportSession` is called by tests only). Screen: [src/app/vendor/sesi](src/app/vendor/sesi).
- [Sign-in, 2FA (TOTP) and account recovery (masuk, pulihkan akses)](src/auth/server.ts): `createAuth` owns lockout, surfaces and step-up; the Owner issues a one-time 30-minute recovery link through [src/auth/recovery.ts](src/auth/recovery.ts).
- [Audit log (log audit)](src/modules/audit/audit.ts): `record` appends to the tenant's hash chain inside the caller's transaction; entries are append-only and `verifyChain` checks them.
- [Settings registry (pengaturan, SET-*)](src/modules/settings/registry.ts): the single list of settings with scope, bounds, default and who may change or only propose; read the value in force with `settingValue`.
- [Add a database migration (migrasi)](src/db/migrate.ts): add the next numbered file in [drizzle](drizzle) and its `meta/_journal.json` entry; a new table also inserts its `scope_map` row; an applied file is never edited.
- [Reset and seed the demo clinics (data demo)](scripts/demo): `pnpm demo:reset` and `pnpm demo:seed` refuse to run unless the environment and the database are both marked staging.
- [Run one browser spec, or the nightly sweep](docs/ui-runs.md): `pnpm ui:run tests/ui/<x>.spec.ts` seeds a throwaway database, serves the build and judges the run; `pnpm ui:nightly` runs every spec with a `// Seed:` header.
- [What CI runs](.github/workflows/ci.yml): types, lint, migrations, tests on PostgreSQL, build, dependency audit, docs checks, then the image build and migration from that image. Browser specs run in [.github/workflows/ui-nightly.yml](.github/workflows/ui-nightly.yml).
- [Deploy files for staging](deploy/staging), [and production](deploy/production): one image for `migrate`, `app` and `worker`, with Coolify auto-deploy off; production keeps PostgreSQL in its own compose file.
- [Design tokens, form controls, and empty, loading and error states](src/components/ui): `states.tsx`, `form-*.tsx`, `status-badge.tsx`; colours and sizes come from [src/styles/tokens.css](src/styles/tokens.css).
- [Background jobs, their schedule, and the event outbox](src/workers/runner.ts): fast, maintenance and daily loops; a job that `runWorkerCycle` does not call never runs. Events are written by `emit` in [src/modules/events](src/modules/events).
- [Health checks and alerts](src/lib/observability): thresholds, the shared probe handler and the webhook notifier behind the routes in [src/app/api/health](src/app/api/health); details need the probe token.
- [Object storage for files, and encryption keys](src/lib/object-store), [src/lib/keys](src/lib/keys): every `OBJECT_STORE_*` variable is set or none (then bytes stay in PostgreSQL); objects are encrypted before upload with a fresh data key per object, wrapped by the current key of the KEK ring and bound to the object key, which names the tenant.
- [KlinikMu's own site (SITE_HOST)](src/app/klinikmu): reached only through the proxy's rewrite; its one write is the demo application form (Ajukan Demo); indexable only when `DEPLOY_ENV` is production.
- [Public booking (booking online)](src/modules/public-site/booking/db.ts): the server resolves the clinic from the slug, no staff session; a WhatsApp one-time code (OTP) is checked before the booking is made.

## Entry points
- [src](src), [src/app](src/app): the application. Next.js routes live in `src/app`, domain commands and readers in [src/modules](src/modules), shared code in [src/lib](src/lib).
- [src/proxy.ts](src/proxy.ts), [src/lib/hosts.ts](src/lib/hosts.ts): every request passes here first: host check, CSP with a nonce, HSTS on the app, vendor and site hosts (none from here on the booking host), sandboxed downloads. A new clinic route folder joins `RESERVED_SEGMENTS`, so no clinic slug can equal it.
- [src/instrumentation.ts](src/instrumentation.ts): startup check of the object store, the encryption key and `SITE_HOST`.
- [src/app/page.tsx](src/app/page.tsx), [src/app/layout.tsx](src/app/layout.tsx), [src/app/error.tsx](src/app/error.tsx), [src/app/not-found.tsx](src/app/not-found.tsx): `/` sends a signed-in member to the role's landing page; Indonesian, light only; an error screen never shows the error itself.
- [src/app/(app)](src/app/(app)), [src/app/(app)/layout.tsx](src/app/(app)/layout.tsx), [src/app/(app)/error.tsx](src/app/(app)/error.tsx): staff pages of the clinic app; the layout runs the session gates and renders the shell on each request.
- [src/app/(auth)](src/app/(auth)): sign-in pages before the clinic app: Masuk, TOTP, idle lock (Terkunci), staff invitation (Undangan) and recovery (Pulihkan Akses). A link's token comes in the URL fragment; the page removes it from the address bar, keeps it in the tab's sessionStorage for a short time, never renders it, and posts it in the body.
- [src/app/(dev)](src/app/(dev)): component and template galleries under `/dev`; the app host refuses them in production.

## Features and modules

### Front office, scheduling and patients (resepsionis, jadwal, pasien)
- [src/app/(app)/hari-ini](src/app/(app)/hari-ini), [src/modules/visits](src/modules/visits), [tests/visits](tests/visits): Hari Ini, the branch's day board with check-in (Pasien Datang) and check-out (Tutup Kunjungan); a visit cannot close with an unbilled addition, an unpaid bill (moving a delivered unpaid remainder to Piutang lifts that block), or pending dispensing or treatment.
- [src/app/(app)/antrean](src/app/(app)/antrean), [src/app/layar-antrean](src/app/layar-antrean), [src/modules/visits/queue](src/modules/visits/queue): queue numbers (Antrean), walk-in visits and paired TV displays; the TV page shows numbers and room names, never a patient name.
- [src/app/(app)/jadwal](src/app/(app)/jadwal), [src/modules/scheduling](src/modules/scheduling), [tests/scheduling](tests/scheduling): calendar, reservations (Daftar Reservasi), online bookings and waitlist (Daftar Tunggu); performer, room and device are reserved together, and an exclusion constraint blocks double booking.
- [src/app/(app)/jadwal-staf](src/app/(app)/jadwal-staf), [src/modules/scheduling/rosters](src/modules/scheduling/rosters): staff roster and leave (Jadwal Praktik, Cuti & Izin); booking reads staff availability from here.
- [src/app/(app)/pasien](src/app/(app)/pasien), [src/modules/patients](src/modules/patients), [tests/patients](tests/patients): patient registration, profile, family (Keluarga / Wali), consents and merge of duplicates (Gabung Data Ganda); the identity number (NIK) is stored sealed and never sent back to a page in plain: pages show it masked, and the new-patient form carries only its sealed value and blind index between steps.
- [src/app/(app)/pasienku](src/app/(app)/pasienku): Pasienku, the home page of the beauty consultant (BC); other roles are refused before the tenant transaction.

### Clinical and treatment room (klinis, ruang tindakan)
- [src/app/(app)/pendampingan](src/app/(app)/pendampingan), [src/modules/clinical/intake](src/modules/clinical/intake): the BC's intake (Pendampingan) before the doctor, and the confirmation that sends the visit to the cashier.
- [src/app/(app)/pemeriksaan](src/app/(app)/pemeriksaan), [src/modules/clinical](src/modules/clinical), [tests/clinical](tests/clinical): doctor queue (Antrean Dokter) and examination sheet (Lembar Pemeriksaan): SOAP, ICD-10, face map, treatment plan, prescription (Resep) and signing.
- [src/modules/clinical/media](src/modules/clinical/media): private patient photos (Foto & Bandingkan); a view token lasts at most 10 minutes, and each load is authorised and audited again.
- [src/app/(app)/persetujuan-tindakan](src/app/(app)/persetujuan-tindakan): the consent screen: a doctor or nurse captures the patient's signature; withdrawal is recorded, never erased.
- [src/app/(app)/permintaan](src/app/(app)/permintaan), [src/modules/clinical/requests](src/modules/clinical/requests): clinical requests (Permintaan Klinis); a doctor or the facility head decides, never the requester.
- [src/app/(app)/keluhan](src/app/(app)/keluhan), [src/modules/clinical/complaints](src/modules/clinical/complaints): patient complaints (Keluhan) in a clinical and a service queue; `/keluhan/insiden` is the patient-safety incident register.
- [src/app/(app)/ruang](src/app/(app)/ruang), [src/modules/treatment](src/modules/treatment), [tests/treatment](tests/treatment): Ruang Tindakan, start, pause and finish a treatment; the start needs the consent gate and the payment rule, per item.
- [src/app/(app)/logbook](src/app/(app)/logbook), [src/modules/safety](src/modules/safety), [tests/safety](tests/safety): device, sterilisation and waste logbooks (Logbook Alat, Sterilisasi & Limbah) and incidents (Insiden Keselamatan Pasien), which the facility head handles.
- [src/app/(app)/templat](src/app/(app)/templat), [src/modules/documents](src/modules/documents), [tests/documents](tests/documents): document templates (Templat Dokumen) and medical letters (Surat), which the doctor signs with a TOTP step-up.

### Cashier, packages and catalog (kasir, paket, promo, layanan)
- [src/app/(app)/kasir](src/app/(app)/kasir), [src/app/(app)/piutang](src/app/(app)/piutang), [src/modules/cashier](src/modules/cashier), [tests/cashier](tests/cashier): cashier screens (Siap Ditagih, Jual Cepat, Tagihan Terbuka, Struk) and Piutang & Refund. A form keeps its key after an unknown outcome and rotates it after a known refusal (`retry.ts`).
- [src/app/(app)/kasir/tutup](src/app/(app)/kasir/tutup), [src/modules/cashier/shifts](src/modules/cashier/shifts): Shift Kasir and Tutup Kasir, the cash count that closes a cashier's shift; a cash variance waits for approval before the shift closes.
- [src/modules/cashier/deposits](src/modules/cashier/deposits), [src/modules/cashier/discounts](src/modules/cashier/discounts), [src/modules/cashier/additions](src/modules/cashier/additions), [src/modules/cashier/consultation](src/modules/cashier/consultation): booking deposit (DP), manual discount (Diskon) limits per role, added treatments (Tindakan Tambahan) and the consultation fee; a discount over the limit waits for approval.
- [src/modules/packages](src/modules/packages), [src/modules/balance](src/modules/balance), [src/app/(app)/kasir/paket-saldo](src/app/(app)/kasir/paket-saldo), [tests/packages](tests/packages), [tests/balance](tests/balance): treatment packages and patient balance (Paket & Saldo), instalment reminders, family sharing; a session can be reserved only up to the value paid, and a database check keeps the balance at 0 or above.
- [src/modules/payments](src/modules/payments), [src/app/(app)/simulasi](src/app/(app)/simulasi), [tests/payments](tests/payments): payment port for QRIS, VA and payment link; the only adapter is the simulated one, refused in production. A repeated webhook is recorded as a duplicate, not applied twice.
- [src/app/(app)/katalog](src/app/(app)/katalog), [src/app/(app)/layanan](src/app/(app)/layanan), [src/modules/catalog](src/modules/catalog), [tests/catalog](tests/catalog): price list (Katalog & Harga), service master (Master Layanan) and package templates; a clinical or recipe change waits for review, and only the Owner sets a branch price.
- [src/modules/promo](src/modules/promo), [src/app/(app)/situs/promo](src/app/(app)/situs/promo), [tests/promo](tests/promo): promo codes (Kode Promo & Voucher), applied when the cashier issues the invoice; a use is taken atomically, never above the quota.

### Pharmacy, stock and purchasing (apotek, stok, pembelian)
- [src/app/(app)/apotek](src/app/(app)/apotek), [src/modules/pharmacy](src/modules/pharmacy), [tests/pharmacy](tests/pharmacy): prepare (Siapkan) and hand over (Serahkan) medicine; stock leaves at hand-over, after seven checks, and a failed check needs an exception note.
- [src/app/(app)/stok](src/app/(app)/stok), [src/modules/inventory](src/modules/inventory), [tests/inventory](tests/inventory), [tests/stock](tests/stock): items, stock card (Kartu Stok), batches and expiry, stock count (Hitung Stok, opname) and disposal (Pemusnahan); a blind count hides the system quantity until it is submitted.
- [src/modules/inventory/depots](src/modules/inventory/depots), [src/modules/inventory/costing](src/modules/inventory/costing): warehouses and rooms (Gudang & Depot), branch transfers (Transfer Antar Cabang) and moving average cost, which a database trigger writes on each movement.
- [src/app/(app)/pembelian](src/app/(app)/pembelian), [src/modules/purchasing](src/modules/purchasing), [tests/purchasing](tests/purchasing): suppliers (Pemasok), purchase orders, goods receipt (Terima Barang), goods returned to a supplier (Retur ke Pemasok, retur barang) and payables (Utang Pemasok); a payment is reversed, never deleted.

### Finance, tax and commission (keuangan, pajak, komisi)
- [src/app/(app)/keuangan](src/app/(app)/keuangan), [src/modules/accounting](src/modules/accounting), [tests/accounting](tests/accounting): finance screens: summary (Ringkasan Keuangan), payment list (Mutasi Pembayaran), liabilities (Piutang & Kewajiban Layanan), reconciliation, ledger and exports.
- [src/modules/accounting/ledger](src/modules/accounting/ledger): journal and general ledger (Jurnal & Buku Besar), manual journals and period lock (Kunci Periode); the posting map is a draft, so the books are a preview until they are activated.
- [src/modules/accounting/subledgers](src/modules/accounting/subledgers), [src/app/(app)/keuangan/kewajiban](src/app/(app)/keuangan/kewajiban): sub-ledgers computed from money facts on each read, and the QRIS or EDC payout form (Catat Setoran) that moves money from gateway clearing to the bank.
- [src/modules/accounting/recon](src/modules/accounting/recon), [src/app/(app)/keuangan/rekon](src/app/(app)/keuangan/rekon): reconciliation (Rekonsiliasi): a pure engine lists missing, queued, orphan and mismatched postings; it changes nothing.
- [src/app/(app)/keuangan/pajak](src/app/(app)/keuangan/pajak), [src/modules/tax](src/modules/tax), [src/modules/accounting/coretax](src/modules/accounting/coretax), [tests/tax](tests/tax): tax profile (PKP), VAT split and the Coretax XML export (faktur pajak, retur); the export stays refused until the tax advice evidence is approved.
- [src/app/(app)/keuangan/biaya](src/app/(app)/keuangan/biaya), [src/modules/expenses](src/modules/expenses), [tests/expenses](tests/expenses): operating expenses and petty cash (Biaya Operasional & Kas Kecil); an expense keeps its content and is reversed once; an unpaid one creates one supplier invoice.
- [src/app/(app)/komisi](src/app/(app)/komisi), [src/modules/commission](src/modules/commission), [tests/commission](tests/commission): commission rules (Aturan Komisi), monthly batches (Rekap Komisi & Batch) and BC targets; finance prepares a rule and the Owner activates it.

### People, roles and sign-in (staf, pengguna & akses, saya)
- [src/app/(app)/staf](src/app/(app)/staf), [src/modules/org](src/modules/org), [src/modules/org/staff](src/modules/org/staff), [src/modules/org/licences](src/modules/org/licences), [tests/org](tests/org): staff (Data Staf), invitations (Undangan) and licences (Kredensial: STR, SIP); the holder, the recorder and the inviter cannot verify a licence.
- [src/app/(app)/pengguna-akses](src/app/(app)/pengguna-akses), [src/modules/org/access](src/modules/org/access), [src/modules/org/roles](src/modules/org/roles): Pengguna & Akses, grant or end a role and end sessions; the role matrix is generated data that tests compare with `tests/contracts`.
- [src/app/(app)/saya](src/app/(app)/saya): Saya, a member's own pages: switch role, branch or clinic, profile and security, own commission, targets and schedule, notifications, and the Owner's approval of vendor access (Akses Vendor).
- [src/auth](src/auth), [tests/auth](tests/auth): Better Auth for two surfaces, the clinic app and the vendor console; a session of one never works on the other.
- [src/auth/server.ts](src/auth/server.ts), [src/auth/instance.ts](src/auth/instance.ts), [src/auth/schema.ts](src/auth/schema.ts): `createAuth` (password, TOTP, lockout, step-up of at most 10 minutes), the process-wide instance built from the environment, and the `auth_*` tables.
- [src/auth/policy.ts](src/auth/policy.ts), [src/auth/idle.ts](src/auth/idle.ts), [src/auth/password-audit.ts](src/auth/password-audit.ts): password rules, roles that need TOTP, session gates and idle lock (120 seconds for the front office); a password change is written to the audit log.
- [src/auth/recovery.ts](src/auth/recovery.ts), [src/auth/link-token.ts](src/auth/link-token.ts), [src/auth/link-token-client.tsx](src/auth/link-token-client.tsx), [src/auth/legacy-link.ts](src/auth/legacy-link.ts): recovery and invitation links: one-time tokens in the URL fragment, only the SHA-256 is stored; an old path link gets a token-free page.

### CRM and WhatsApp (lead, otomasi, kampanye, pesan)
- [src/app/(app)/lead](src/app/(app)/lead), [src/modules/crm](src/modules/crm), [tests/crm](tests/crm): leads (Lead & Pipeline), follow-ups (Tindak Lanjut) and satisfaction surveys (Survei Kepuasan); staff can move a lead to converted (`lead_stage_set`) only once an issued invoice of the patient has money paid on a line (a part payment counts) or its visit has a collected receivable.
- [src/app/(app)/otomasi](src/app/(app)/otomasi), [src/modules/crm/automation](src/modules/crm/automation), [src/modules/crm/reminders](src/modules/crm/reminders): appointment reminders and aftercare scenarios (Otomasi Pengingat & Aftercare); the automation scan puts each scenario's message (H-k reminder, aftercare, satisfaction, plan, not yet booked, product refill, birthday) on today or the first of the next 7 days with room under the daily cap per patient (SET-19), before the appointment for a reminder, or skips it; the H-1 and same-day appointment reminders are not capped, and dispatch checks the cap again for marketing messages only.
- [src/app/(app)/kampanye](src/app/(app)/kampanye), [src/modules/crm/campaigns](src/modules/crm/campaigns): segments and campaigns (Kampanye & Segmen); sending is refused until the `campaign_sending` gate opens (its evidence: `public_site_counsel` approved), and members need an active marketing consent.
- [src/app/(app)/pesan](src/app/(app)/pesan), [src/modules/messaging/inbox](src/modules/messaging/inbox), [tests/messaging](tests/messaging): WhatsApp inbox (Pesan), numbers and templates; outside the 24-hour window only an approved template can be sent, and message bodies are stored sealed.
- [src/modules/messaging/cloud](src/modules/messaging/cloud): the WhatsApp Cloud API adapter, active only when every `WHATSAPP_*` variable is set; it serves the booking code and the webhook check, while clinic sends stay on the mock.

### Approvals, compliance and records (persetujuan, audit, privasi, kepatuhan)
- [src/app/(app)/persetujuan](src/app/(app)/persetujuan), [src/modules/approvals](src/modules/approvals), [tests/approvals](tests/approvals): the approval inbox and matrix (Matriks Persetujuan); a request is decided only on its own page, where the approver sees what changes.
- [src/app/(app)/audit](src/app/(app)/audit), [src/modules/audit](src/modules/audit), [tests/audit](tests/audit): Log Audit and Audit Internal; readers are the Owner, facility head, records officer and auditor.
- [src/app/(app)/privasi](src/app/(app)/privasi), [src/modules/privacy](src/modules/privacy), [tests/privacy](tests/privacy): processors, breaches (Kebocoran) and patient data requests (Permintaan Data Pasien) with a 72-hour deadline; privacy officers only, and erasure never deletes clinical history.
- [src/app/(app)/kepatuhan](src/app/(app)/kepatuhan), [src/modules/compliance](src/modules/compliance), [tests/compliance](tests/compliance): obligations and evidence files (Kepatuhan & Pendapat Ahli); the uploader cannot approve the file, and SQL feature gates read the approved evidence.
- [src/app/(app)/ekspor](src/app/(app)/ekspor), [src/modules/export](src/modules/export), [tests/export](tests/export): Ekspor Data Klinik and Status Backup; request and download each need a step-up, and the manifest lists a SHA-256 per file.
- [src/app/(app)/_impor](src/app/(app)/_impor), [src/modules/import](src/modules/import), [tests/import](tests/import): the shared import screen and the parsers behind `/pasien/impor`, `/katalog/impor` and `/stok/impor`; opening data needs the separate executor login.
- [src/modules/notifications](src/modules/notifications), [src/app/(app)/saya/notifikasi](src/app/(app)/saya/notifikasi), [tests/notifications](tests/notifications): the in-app notification list; the page builds each link from the type code and the subject.

### Dashboards and reports (ringkasan, laporan)
- [src/app/(app)/ringkasan](src/app/(app)/ringkasan), [src/modules/reporting/dashboards](src/modules/reporting/dashboards): dashboard per role (Owner, Admin Pusat, Cabang, CS, others); `dashboard_kpi` decides which KPI a role may read.
- [src/app/(app)/laporan](src/app/(app)/laporan), [src/modules/reporting](src/modules/reporting), [tests/reporting](tests/reporting): reports, KPI dictionary (Kamus KPI) and CSV download for Owner and finance; a KPI the system cannot give shows as unavailable with a reason, not 0 (the breakdown tables under a KPI show 0 for a missing value). The Owner's daily `digest` has a mock delivery port and no schedule.

### Settings and organisation (pengaturan, cabang)
- [src/app/(app)/pengaturan](src/app/(app)/pengaturan), [src/modules/settings](src/modules/settings), [tests/settings](tests/settings): settings pages built from the registry; the database checks the changer and the bounds again, and each change is a new version.
- [src/app/(app)/pengaturan/cabang](src/app/(app)/pengaturan/cabang), [src/modules/org/branches](src/modules/org/branches): branch profile, opening hours and closures (Jam Operasional & Libur), rooms, beds and devices; a room or device is deactivated, never deleted.
- [src/modules/platform](src/modules/platform): the real-patient gate: in production, patient registration, booking and opening import are refused until the storage locations and legal evidence are approved.

### Vendor console (konsol vendor)
- [src/app/vendor](src/app/vendor), [src/modules/vendor](src/modules/vendor), [tests/vendor](tests/vendor): the platform operator's console on `VENDOR_HOST`; it reads clinic data only through `vendor_console_*` functions or an active support session.
- [src/app/vendor/_lib](src/app/vendor/_lib), [src/app/vendor/layout.tsx](src/app/vendor/layout.tsx), [src/app/vendor/page.tsx](src/app/vendor/page.tsx), [src/app/vendor/error.tsx](src/app/vendor/error.tsx), [src/app/vendor/loading.tsx](src/app/vendor/loading.tsx), [src/app/vendor/not-found.tsx](src/app/vendor/not-found.tsx), [src/app/vendor/rest](src/app/vendor/[...rest]), [src/app/vendor/api](src/app/vendor/api): console shell, menu, `consoleGate` and the JSON write API; pages render per request so each script carries the CSP nonce.

- [src/app/vendor/masuk](src/app/vendor/masuk), [src/app/vendor/verifikasi](src/app/vendor/verifikasi), [src/app/vendor/aktifkan-2fa](src/app/vendor/aktifkan-2fa), [src/app/vendor/undangan](src/app/vendor/undangan), [src/app/vendor/keamanan](src/app/vendor/keamanan): operator sign-in, TOTP check and enrolment, team invitation and own security page; TOTP is mandatory for each operator.
- [src/app/vendor/tenant](src/app/vendor/tenant), [src/app/vendor/onboarding](src/app/vendor/onboarding), [src/modules/vendor/tenants](src/modules/vendor/tenants), [src/modules/vendor/lifecycle](src/modules/vendor/lifecycle), [src/modules/vendor/checklist](src/modules/vendor/checklist): clinics, onboarding checklist and lifecycle; go-live is refused while a checklist blocker is open, and suspension, reactivation or exit needs a second person.
- [src/app/vendor/sesi](src/app/vendor/sesi): support sessions (Sesi Dukungan): 5 to 120 minutes with one extension; a scope with personal or clinical tables waits for the clinic Owner.
- [src/app/vendor/tagihan](src/app/vendor/tagihan), [src/modules/vendor/billing](src/modules/vendor/billing): the server fee invoiced to clinics (Tagihan Server); the AutoLaris port has a mock only, used when `DEPLOY_ENV` is local.
- [src/app/vendor/pengajuan-demo](src/app/vendor/pengajuan-demo), [src/modules/vendor/demo](src/modules/vendor/demo): demo applications sent from KlinikMu's site; the platform owner and onboarding staff work the queue.
- [src/app/vendor/kesehatan](src/app/vendor/kesehatan), [src/app/vendor/integrasi](src/app/vendor/integrasi), [src/app/vendor/audit](src/app/vendor/audit), [src/app/vendor/profil](src/app/vendor/profil), [src/app/vendor/templat](src/app/vendor/templat), [src/app/vendor/flag](src/app/vendor/flag), [src/app/vendor/tim](src/app/vendor/tim): platform health (aggregates only), integration status, vendor action log, vendor profile and address allowlist, legal text templates, feature flags (read-only) and the vendor team.

### Public site, booking and KlinikMu's site (situs klinik)
- [src/app/(app)/situs](src/app/(app)/situs), [src/modules/public-site](src/modules/public-site), [tests/public](tests/public): the clinic site editor (Situs Klinik) and publishing (Terbitkan); treatment copy passes the advertising rules in `rules/rules.ts` and the legal evidence gate first.
- [src/app/(public)](src/app/(public)): clinic pages under `/{slug}`, booking, the aftercare link and public media; a marketing pixel loads only on the home and branch pages, after consent.
- [src/app/klinikmu](src/app/klinikmu): KlinikMu's own pages: Beranda, Keamanan, Kebijakan Privasi, Ajukan Demo, robots and sitemap.

## Data
- [drizzle](drizzle), [drizzle.config.ts](drizzle.config.ts): numbered SQL migrations: tables, RLS policies, triggers and the SECURITY DEFINER functions with the money and authority rules. The live body of a function is in the last file that re-creates it.
- [src/db](src/db), [src/db/schema](src/db/schema): database access; `schema/index.ts` only re-exports each module's own `schema.ts`.
- [src/db/migrate.ts](src/db/migrate.ts): `pnpm db:migrate` (`pnpm db:migrate:local` for the Compose database); takes an advisory lock and stops when an applied file changed or an older one was never applied.
- [src/db/rls](src/db/rls): `withTenantContext`, the pools with a check of the database role, and the policy files for role-aware reads (`readers.sql`) and support sessions (`operator.sql`).
- [src/db/scope-map.ts](src/db/scope-map.ts): the `scope_map` table gives each relation one policy kind (tenant-shared, clinical, branch-scoped, tenant-ledger, platform); the migration that creates a table inserts its row, and `tests/rls` fails without it.
- [src/db/vendor-bootstrap.ts](src/db/vendor-bootstrap.ts), [src/db/vendor-allow-address.ts](src/db/vendor-allow-address.ts): operator commands: the first platform owner, once per server, and an emergency console address, with the owner database role only.
- [src/modules/events](src/modules/events), [tests/events](tests/events): domain events: `emit` writes inside the fact's transaction and each consumer applies an event once; a payload holds ids and codes only.
- [src/modules/idempotency](src/modules/idempotency), [src/lib/command.ts](src/lib/command.ts), [tests/idempotency](tests/idempotency): the table and the `runCommand` helper behind each keyed command; a retryable error leaves no record.

## API and routes
- [src/app/api](src/app/api): route handlers outside the pages. `auth` is the clinic's Better Auth API; `health` holds liveness, database, worker and backup probes, all on the app host.
- [src/app/api/v1/public](src/app/api/v1/public): booking host only: booking code and confirmation, aftercare code, doctor photo and pixel consent.
- [src/app/api/v1/site](src/app/api/v1/site): site host only: `POST ajukan-demo` stores one demo application.
- [src/app/api/v1/webhooks](src/app/api/v1/webhooks): `meta` (WhatsApp, app host) checks the signature and never logs the body; `payment/mock` (booking host) is the simulated gateway.
- [src/app/(app)/kasir/struk](src/app/(app)/kasir/struk), [src/app/(app)/templat/surat](src/app/(app)/templat/surat), [src/app/(app)/pasien/id/salinan](src/app/(app)/pasien/[id]/salinan), [src/app/(app)/pasien/foto](src/app/(app)/pasien/foto): downloads: receipt PDF, signed letter PDF, record copy PDF (Salinan Rekam Medis, POST only) and one patient photo.

## Jobs and integrations
- [src/workers](src/workers), [src/workers/runner.ts](src/workers/runner.ts), [tests/workers](tests/workers): the background worker and its schedule: ledger posting and exports each tick; purges, reminder scans and the lifecycle executor every few minutes; licence, logbook, package and follow-up scans daily. Outside the database it calls only the object store (export files and the orphan-object cleanup), and only when `OBJECT_STORE_*` is set.
- [src/workers/outbox.ts](src/workers/outbox.ts), [src/workers/export.ts](src/workers/export.ts), [src/workers/object-gc.ts](src/workers/object-gc.ts), [src/workers/public-booking-purge.ts](src/workers/public-booking-purge.ts): applies each event in its own tenant-bound transaction, builds and expires exports, deletes stored objects no row names, and purges personal data of abandoned bookings.
- [src/app/(app)/satusehat](src/app/(app)/satusehat), [src/modules/integrations](src/modules/integrations), [tests/integrations](tests/integrations): SATUSEHAT queue, patient identity match and credentials per branch; FHIR resources are built from the signed record version.
- [src/lib/object-store](src/lib/object-store), [src/lib/keys](src/lib/keys), [tests/object-store](tests/object-store): S3-compatible store over `fetch`, and envelope encryption (AES-256-GCM) under the KEK ring read from `KEK_FILE`: a data key per tenant for encrypted fields, a fresh data key per object for stored files. Suites against a real server run only with `RUN_S3=1`.
- [src/lib/observability](src/lib/observability), [tests/observability](tests/observability): probe thresholds and the alert webhook; alerts stay off without `ALERT_WEBHOOK_URL`.
- [src/lib/turnstile.ts](src/lib/turnstile.ts), [src/lib/public-origin.ts](src/lib/public-origin.ts): server-side Turnstile check, client address and quota key, and the same-origin check for public writes.

## Configuration and build
- [package.json](package.json), [pnpm-workspace.yaml](pnpm-workspace.yaml): scripts and pinned versions; `test:<area>` runs one test area.
- [next.config.ts](next.config.ts), [tsconfig.json](tsconfig.json), [tsconfig.worker.json](tsconfig.worker.json), [components.json](components.json): standalone Next.js build, TypeScript, the separate worker build and the shadcn/ui setup.
- [eslint.config.mjs](eslint.config.mjs): lint rules; in `src` it also refuses UUID literals, tenant names, branching on a tenant's identity and an inline `"use server"`.
- [Dockerfile](Dockerfile), [compose.yaml](compose.yaml): the one image for app, worker and migrate; Compose is the local PostgreSQL only, tuned for disposable data.
- [.github/workflows/ci.yml](.github/workflows/ci.yml), [.github/workflows/ui-nightly.yml](.github/workflows/ui-nightly.yml), [.github/dependabot.yml](.github/dependabot.yml): CI on each change, nightly browser specs at 02:00 WIB (or on request with chosen specs), and weekly dependency updates.
- [deploy](deploy), [deploy/staging](deploy/staging), [deploy/production](deploy/production), [deploy/object-storage.md](deploy/object-storage.md), [deploy/whatsapp.md](deploy/whatsapp.md): Coolify compose files and owner checklists; `staging/roles.sh` creates the login roles and the environment marker for both, and refuses a database marked for another environment.
- [ops](ops), [ops/pgbackrest](ops/pgbackrest): PostgreSQL image with pgBackRest, the scheduled backup job and the restore drill; an off-server backup is recorded for the backup probe.
- [scripts](scripts), [scripts/demo](scripts/demo), [scripts/ui-run.sh](scripts/ui-run.sh), [scripts/ui-nightly.sh](scripts/ui-nightly.sh), [scripts/ui-judge.mjs](scripts/ui-judge.mjs): the demo seed, which writes only through the application's own writers, and the browser runner: one spec, all seeded specs, and the single verdict of a run.
- [scripts/check-docs.mjs](scripts/check-docs.mjs), [scripts/check-traceability.py](scripts/check-traceability.py), [scripts/sync-contracts.mjs](scripts/sync-contracts.mjs), [scripts/gen-tasks.py](scripts/gen-tasks.py), [scripts/gen-tasks-prrows.json](scripts/gen-tasks-prrows.json): the docs gate (`pnpm docs:check`), the contract tables copied from the companion docs repository, and the `TASKS.md` generator.
- [scripts/release-rollback.mjs](scripts/release-rollback.mjs), [scripts/record-digest.mjs](scripts/record-digest.mjs), [scripts/load-probe.mjs](scripts/load-probe.mjs): application-only rollback (prints its plan unless `--execute`; it reverts no migration, and the previous image's `migrate` step runs again on redeploy), the image digest record and a GET-only load probe.
- [docs](docs), [design](design): `docs/ui-runs.md` is the browser run guide; `design/admin-contract.json` holds the measurable UI checks.
- [src/styles](src/styles), [src/app/globals.css](src/app/globals.css): design tokens; `tokens.ts` mirrors `tokens.css` and a test keeps them equal.
- [src/components](src/components), [src/components/ui](src/components/ui), [src/components/templates](src/components/templates), [src/components/shell](src/components/shell), [src/components/visit-track](src/components/visit-track), [src/components/context-fields.tsx](src/components/context-fields.tsx): shared controls, page templates (`ListPage`, `DetailPage`, `KpiRow`), app shell, visit progress (Jalur Kunjungan) and the hidden fields that name the context a form was rendered in.

## Tests
- [tests](tests), [vitest.config.mts](vitest.config.mts): integration tests on a real PostgreSQL, one throwaway database per file; hooks may take 5 minutes, a test body 30 seconds.
- [tests/rls](tests/rls): `harness.ts` creates the throwaway database and login roles that other suites reuse; also policy kind, role-aware reader and authority tests.
- [tests/isolation](tests/isolation): each case runs once as the owning tenant and once as another tenant, which must see nothing; `surfaces.ts` discovers what needs a case.
- [tests/context](tests/context): proves that clinic write actions refuse a form rendered under another clinic, role or branch.
- [tests/db](tests/db): migration contract, drift checks on re-created SQL functions, and the rule that a migration may not break the previous image (`expand-only.test.ts`).
- [Browser specs (tests/ui)](tests/ui): the browser specs (`*.spec.ts`, driven by playwright-core) with their seeds in `seeds/`, the menu, action and accessibility sweeps, and unit tests of UI helpers.
- [tests/platform](tests/platform): hosts and CSP, keys, health, residency, production compose and edge files, rollback, worker runner and the browser run scripts.
- [tests/contracts](tests/contracts): requirement, role matrix and menu tables generated from the companion docs repository; tests compare the code with them.
- [tests/milestones](tests/milestones), [tests/dec117](tests/dec117), [tests/klinis](tests/klinis), [tests/demo](tests/demo), [tests/support](tests/support): end-to-end flows per milestone, regressions of one hardening review, intake form checks, the demo seed test, and shared helpers (dates, photo consent, step-up).
