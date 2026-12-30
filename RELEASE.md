# Release Manifest — clinic-dashboard

Release-ID: UNSET
Base: fa33bb38c34a1e80d0f7da93533c54ccefdf2c3d
Environment: production
Declared-Risk: R4
Rollback-Ref: fa33bb38c34a1e80d0f7da93533c54ccefdf2c3d
Rollback-Command: UNSET
Backup-Proof: UNSET
Status: DRAFT

Candidate: **Release 1 pilot** (first production release). This is a DRAFT candidate, not an approved release. Nothing is
deployed. `Release-ID` stays `UNSET` and `Status` stays `DRAFT` on purpose: `production-gate` must keep blocking until every
owner gate below is closed and the owner explicitly approves the deployment. Real patient data additionally needs the ARCH-10
residency gate (owner gate 8).

## Contract

This file defines the current release boundary. It is repository truth for release-specific metadata and MUST describe only the release currently being prepared.

- `Base` is the last deployed/accepted commit and must be an ancestor of `HEAD`.
- `Declared-Risk` is the human/agent-declared release risk (`R0`–`R4`).
- `Rollback-Ref` is the commit to restore if deployment fails; normally it equals `Base`.
- `Rollback-Command` is an explicit supported repository/runbook command, not an assertion such as `true`; runbook entries live in `OBSERVABILITY.md`. Do not put secrets here.
- `Backup-Proof` is `NOT_REQUIRED` unless migration risk requires a structured `backup://`, `snapshot://`, or artifact reference.
- Set `Status: READY` only after the release scope is frozen for production gating.

## Release 1 pilot — field rationale

- **Base** — no production release exists, so there is no "last deployed commit". The release-tooling docs do not define a
  first-release base; this draft uses the repository root commit `fa33bb38` (2026-11-02, spec pack promotion, no application code),
  so the release delta is the whole product. Staging deploys (the last one recorded in `STATUS.md` is `c73fef1e`, PR 48) are not production bases.
- **Declared-Risk R4** — tenant isolation, money, clinical records, auth/vendor access and 667 migrations (expected value noted
  since the first draft).
- **Rollback-Ref** equals `Base`: for a first release, "roll back" means returning production to *no running application*;
  there is no previous production image to redeploy (see the application-only rollback below).
- **Rollback-Command `UNSET`** — the script exists (`scripts/release-rollback.mjs`, `HYG-AUDIT-75`) and was drilled on staging,
  and the server and its Coolify exist and carry staging, while the two production resources do not exist yet and nothing of
  production has run (TSK-083). It is set when the script is run against the
  production application resource (owner gate 9): `node scripts/release-rollback.mjs stop --execute` for Release 1, `rollback --to <Rollback-Ref>
  --execute` from Release 2. No assertion (`true`) or drill script is put here as a stand-in.
- **Backup-Proof `UNSET`** — `migration-risk` classifies `Base..HEAD` as **M4**. The M4 match comes from the `BEFORE TRUNCATE`
  guard triggers that *forbid* truncation of history tables (for example `0011_audit_chain.sql`), not from a data-loss statement,
  and production starts empty; the tool still requires a structured `backup://`/`snapshot://` reference, which only exists after
  the production pgBackRest stanza takes its first full backup (owner gate 2).

## Rollback procedure (to be scripted before `Status: READY`)

A database restore to a point before the release **discards every patient, clinical and financial record written after the release**
(AGENTS.md: never delete clinical, financial or commission history; Permenkes 24/2022 retention). The default rollback is therefore
**application-only**; a database restore is a last resort that needs an explicit owner decision.

Default — application-only (every release), scripted in `scripts/release-rollback.mjs` (Coolify API over https; `COOLIFY_URL`,
`COOLIFY_APP_UUID`, `COOLIFY_TOKEN`, and `HEALTH_URL` for a rollback; `plan` first; nothing changes without `--execute`):

1. Release 1 (no previous image): `node scripts/release-rollback.mjs stop --execute` stops the production application and keeps the
   database as it is. Release 2 onwards: `node scripts/release-rollback.mjs rollback --to <Rollback-Ref> --execute` redeploys the
   previous release's image through Coolify's rollback (`app`, `worker` and `migrate` share one image, `deploy/staging/README.md`; the
   commit must be one of Coolify's rollback images; the script then requires that image to be Coolify's current one, the application
   `running:healthy` without a break for 180 s (Coolify's status lags a deployment by about a minute) and `/api/health` +
   `/api/health/db` 200). Migrations stay expand-only/forward-compatible so the previous image runs on the current
   schema. The redeploy runs the previous image's `migrate` first: it finds applied migrations newer than its own files, logs
   `rollback: the database is N migration(s) ahead of this image`, applies and reverts nothing, and `roles.sh` re-sets the login
   roles' passwords; an edited migration, or one missing below that image's newest file, still stops it (`src/db/migrate.ts`,
   `HYG-AUDIT-113`; drilled with `tests/db/rollback-drill.sh`). An image built before that change stops there instead (`applied
   migration … has no file in drizzle/`), and `app` and `worker` do not start: never roll back to one across a migration (staging
   only: no such image has reached production). `tests/db/expand-only.test.ts` (in `pnpm test`) enforces it
   for every migration after its `ROLLBACK_BASE_MIGRATION`, with deliberate exceptions in `tests/db/expand-only.allow.json`;
   at each production release set that constant to the last migration the release ships and delete the allow-list entries
   the test then reports as stale (before Release 1 it pins `0143`).
   Object store (operator note): an image from before `0168_object_store` reads photo and export bytes from the database
   row only, so once `OBJECT_STORE_*` is configured, media and exports written to the bucket come back empty to such an
   image. Never roll back past `0168` after the release that turns the object store on (every production image already
   contains `0168`; this bites staging rollbacks to older images).
   Production layout requirement (staging drill, 2026-12-06): Coolify's stop acts on the whole application, and on staging PostgreSQL
   is a service of the same compose application, so `stop` stopped the database too (data kept in its volume). Production runs
   PostgreSQL (with pgBackRest in its image) as a separate Coolify resource, so `stop` leaves the database running for step 2
   (defined in `deploy/production/`, `HYG-AUDIT-76`: database and application resources; drilled locally 2026-12-07, the stopped
   application left the database healthy). The stop
   passes `docker_cleanup=false`, so a disk-threshold cleanup cannot prune the images a later rollback needs.
   When the application is healthy after a rollback, run `storage:confirm` (`deploy/production/README.md`, "After every release: confirm
   the storage location").
2. Take a fresh pgBackRest backup of the current state before any further action: Coolify › database resource › Scheduled Tasks ›
   `backup-full` › Execute Now, or `docker exec <database container> backup.sh full` (repo2, the production stanza, recorded for
   `/api/health/backup`; `deploy/production/README.md`).
3. Record the incident in `BUILD-LOG.md` per `OBSERVABILITY.md`.

Last resort — database point-in-time restore (owner decision required, in writing, naming the records that will be lost):

- Restore into a stopped instance to the pre-release point, never to the end of the WAL archive (which would replay every post-release
  write and migration): `pgbackrest --stanza=$PGBACKREST_STANZA --repo=2 --set=<pre-release backup label> --type=immediate --target-action=promote restore`, or
  `pgbackrest --stanza=$PGBACKREST_STANZA --repo=2 --type=time --target="YYYY-MM-DD HH:MM:SS+07" --target-action=promote restore`. The pre-release backup
  label is `Backup-Proof`; `--repo=2` is the off-server copy.
- The UTC offset in `--target` is mandatory (`+07` for a WIB time): the container runs in UTC, so a time without it lands 7 hours late
  and would replay post-release writes, or PostgreSQL refuses to start because the WAL ends first.
- `--target-action=promote` is mandatory too: without it PostgreSQL pauses at the target, answers reads and refuses every write. Start
  the database alone, wait until `select pg_is_in_recovery()` answers `f`, check the data, and only then start the application.
  An instance already paused is released with `select pg_wal_replay_resume()`. `/api/health/db` answers 503 while in recovery. Then take
  a fresh `backup.sh full`.
- Release 1: restore to the empty pre-release state only if no real records exist; otherwise keep the database (step 1–2 above).
- Object store on (`OBJECT_STORE_*` set): a restored database has no row for objects uploaded after the restore point, so the
  worker's orphan GC (`src/workers/object-gc.ts`) would delete them 24 h later, and they are the only copy of the discarded
  records. Before the worker starts on a restored database, take `DeleteObject` away from its bucket key (the GC stops on the
  first 403 and backs off) and keep it so until the owner decides about those objects. A restore drill pointed at a real bucket
  uses a key without `DeleteObject`. A GC delete is recoverable only where provider versioning is confirmed (owner gate 2).
- After a logical restore (`pg_restore`, `psql < dump`) or a large first import, run `ANALYZE;` on the database before the application starts: such a
  database has no planner statistics yet, and money commands that hold the clinic lock can then run for minutes (0546, 0561). A physical restore
  (pgBackRest) keeps the statistics; `ANALYZE;` does no harm there.
- Exercised only by `ops/pgbackrest/restore-drill.sh` on throwaway containers; it must never point at a real repository.

## Steps of every release

1. Release outside opening hours.
2. Take a fresh backup (Coolify › database resource › Scheduled Tasks › `backup-full` › Execute Now).
3. Check that `APP_RELEASE_DIGEST` names this commit (40 lower-case hex characters; `deploy/production/README.md`, "Variables").
4. Deploy the application resource and wait until healthy.
5. Run `storage:confirm` (`deploy/production/README.md`, "After every release: confirm the storage location"); exit code 0 is release evidence.
   Another exit code is not a reason to roll back: it says what to correct; correct it and run it again before the clinics open.
6. Run the external checks (`deploy/production/README.md`, "Edge" step 6).
7. If the deployment does not become healthy or an external check fails: follow the Rollback procedure above.

## Migrations in this release

All of `drizzle/` from `0000_uuid_v7.sql` (675 files, `0000`–`0676`, some numbers unused, on 2026-12-30; `0662` to `0668` belong together), applied in order by `src/db/migrate.ts`
from `drizzle/meta/_journal.json`. At freeze, record the exact list with `ls drizzle/*.sql` and the journal's last entry here (`0676_doctor_in_the_room.sql` is
the last today).

`0662` to `0668` were tried on 2026-12-30 on a filled local database (199,232 visits, synthetic data) with the previous application working beside them. No clinic row changed. Three conditions, all about `0667`, which locks `visits` completely:

- Deploy at a quiet hour, with no long report, export or `pg_dump` running. While the migration waits for `visits` (up to 5 s a try), everything that touches `visits` waits too.
- When `migrate` stops on `0667` with a lock timeout, run it again. `0662` to `0666` stay, `0667` was undone whole, and the previous application works at `0666`.
- Expect a pause of about one second for somebody who checks a patient in at that moment.

Not tried: the previous application on rows written by the new one (a rollback after use). `0672` builds 22 indexes; on the same data they took 0.13 s together, and writes to those tables wait that long.

How they are applied, and what was measured on 2026-12-27 (local throwaway databases, synthetic data, nothing deployed):

- Each file is committed on its own; a file that meets the running application in a deadlock (`40P01`) or waits past the 5 s lock timeout (`55P03`) is
  undone whole and tried again, up to 10 times. Any other error stops the release: the files before it stay applied, `app` and `worker` do not start, and
  the next `migrate` goes on at that file. One transaction for all files, as before, needed 13,058 lock entries on an empty database. A PostgreSQL server
  with default settings holds about 12,800 (measured with advisory locks): one run alone just passed, two at once failed with `53200 out of shared memory`.
- From `main` (`57205b92`, 187 files, its own demo seed) to `0643`: 455 files in 5.7 to 9.5 s, no table rewritten. Slowest on the enlarged copy (420,000 audit rows, 24,000
  notifications; visits, payments and journal lines could not be enlarged): `0578_notices_that_end` 1.1 s and `0288_notification_settled` 0.4 s, both an
  update of old notifications that also keeps that table locked; every other file under 0.25 s.
- Never roll back to an image of `main` at `57205b92` or older: its `migrate` step stops on the newer database (it has no `HYG-AUDIT-113`), so `app` and
  `worker` do not start. While that build still serves during the release, its pages open, but commands under a newer rule are refused, for example handing over
  a medicine without instructions for use, or a stock count difference without a reason on its line.

Wave 19 migrations and the application-only rollback (no new owner gate):

- `0174_gateway_settlement` (DEC-169, DEC-170) adds the insert-only `gateway_settlements` table and its definer, and re-creates
  `ledger_post_event` and `subledger_movements` with the settlement terms. A previous image never calls the definer and runs
  unchanged. Settlements already recorded stay posted; a wrong one is corrected by a manual journal, never by deleting the row.
- `0175_special_items` (DEC-171, DEC-172) replaces the unique constraint `pharmacy_special_items_item_key` with the partial unique
  index `pharmacy_special_items_live_key` and adds the material-line trigger. It is forward-only: once an item has been retired and
  marked again, the old constraint cannot be restored. A previous image still runs on it; its Ruang and Siapkan Bahan actions have no copy for the
  new `special_item` refusal. On a database that already holds special marks (staging, not Release 1), an open
  material request for a marked item can only be cancelled after `0175`, not issued.
- `0176_vendor_password_audit` (DEC-175) adds one definer granted to `clinic_vendor` and changes no table.

Wave 20 (audit-w20) migrations and the application-only rollback (no new owner gate):

- `0177_catalog_stock_import` (DEC-176–DEC-179) adds the `stock_opening_import` and `stock_opening_open` definers and two internal
  helpers, and re-creates `stock_receive_costed` so a manual Stok awal takes the same per-branch opening lock. It changes no table.
- `0178_recall_after_days` (DEC-180–DEC-183) changes tables: it adds the nullable `catalog_versions.recall_after_days` (1–730), widens
  `followups_check` to the `recall` rule, adds the `treatment_executions_30_recall` trigger, and re-creates `catalog_publish`,
  `followup_list` and `pharmacy_recall_trace`. No value is seeded, so no recall fires until a service has one. A previous image omits the
  field, which `catalog_publish` carries forward; recall follow-ups already created stay (correct by dismissing, never by deleting).
- `0179_vendor_allow_address` (DEC-184) adds the append-only platform table `vendor_action_notes` and the owner-only
  `vendor_allow_address` function (no grant). A previous image never calls it.
- `0180_ops_probes` (DEC-187–DEC-191) adds the platform tables `ops_worker_heartbeats` and `ops_backup_runs`, the `ops_worker_beat`,
  `ops_record_backup` and `ops_health_snapshot` functions, and re-creates `vendor_console_health` with one added `ops` key. A previous
  image never calls the new functions.

Wave 21 (audit-w21) migration and the application-only rollback (no new owner gate):

- `0181_account_recovery` (DEC-197–DEC-200) adds the append-only tenant table `account_recovery_grants` (owner-only RLS read, no
  DELETE/TRUNCATE), the `account_recovery_issue` / `_cancel` / `_lookup` / `_use` definers and their helpers, and two notification types.
  A previous image never calls them; grants already written stay as history (an open one simply expires).

Migrations of the December 2026 rebuild (`0187` to `0646`, PR 45; expand-only by `tests/db/expand-only.test.ts` with its listed exceptions). What an operator has to know:

- **Statistics first.** After a logical restore or a large import, and before `0622` runs on a database that already holds bills, run `ANALYZE;`. Without statistics the money
  functions and the reconciliation can take minutes instead of seconds.
- **`0625_appointment_ahead`**: patients who once came by appointment were passed over by the win-back rule. The first night after it can create many follow-up tasks and planned messages
  at once. Tell the clinic before, and look at Tindak Lanjut the next morning.
- **`0639_k2_as_the_books`**: older settlements of hand-overs are posted again when it runs on a database with real books. Compare Rekonsiliasi of the open month before and after.
- **SATUSEHAT**: the KFA code of a medicine has to come from its product before anything is sent. Do not switch the sender on before the clinic's products carry it.
- **Report files**: columns of the report CSV changed. Whoever reads them by position must look again (`tests/contracts/19-navigation-catalogue.md` has the present page names, for example Keuangan instead of Finance).
- `src/db/migrate.ts` commits each file by itself: a run that stops leaves the files before it applied, and the next run goes on there.
- Release 1 starts on an empty database, so the first three points matter for staging, for restores and for every later release.

## Owner gates (OPEN — the release stays DRAFT until each is closed with evidence)

1. **TSK-083 server hardening** of the production host, including the Cloudflare-IP origin lock (`STATUS.md`). Engineering side of
   the edge done (`HYG-AUDIT-79`): per-host Traefik routers as labels plus `deploy/production/traefik/klinikmu-edge.yaml`
   (Cloudflare ranges and per-hostname Authenticated Origin Pulls on `klinikmu.id`, rate limits, vendor allowlist from a host-only
   file, no answer for unknown hosts or the bare IP), drilled against Traefik v3.8.0 and the production proxy's v3.7.20 (`edge-drill.sh`, HYG-AUDIT-81; host step 1 done 2026-12-07 except the provider firewall (owner), networks created, `BUILD-LOG.md`); order: the staging Origin CA certificate (covers `*.klinikmu.com`) leaves the host before `app.` / `vendor.` get DNS, and the step-6 issuer check (Let's Encrypt on `app.` / `vendor.`) passes; open until the host steps in
   `deploy/production/README.md` "Edge" run and the external checks there pass against the production host. Clinics' subdomains need step 8 there
   (wildcard DNS record, zone-level origin-pull certificate, Turnstile name) before the first deployment that carries migration `0425`; own domains stay off.
2. **Object storage and backups**: Biznet Gio production bucket, second-region copy and a restore drill against it (DEC-153,
   DEC-158, `deploy/object-storage.md`); the first production pgBackRest full backup supplies `Backup-Proof`. Engineering side done
   (`HYG-AUDIT-76`): the database resource, the repo2 conf.d file and the scheduled `backup.sh` job, drilled locally against an
   S3-compatible TLS endpoint (backup, `check`, restore from repo2); open until the bucket exists and the drill runs against it.
3. **WhatsApp Cloud API account** (Meta business verification, number, templates) for the live adapter.
4. **Processor agreement** with the clinic tenants, covering the sub-processors (hosting, object storage, messaging).
5. **Acceptance of the process-only ledger FAILs** of waves 14 and 15 (`BUILD-LOG.md`; checks and review passed, the ledger
   recorded a process FAIL).
6. **DEC-159 / HYG-AUDIT-55 (Pasal 30 RME addendum)**: the change (migration `0169`) is merged (wave 16); the clinical lead or compliance
   advisor confirms the addendum form (Permenkes 24/2022 Pasal 30).
7. **Pilot pharmacist SOP confirmation** for leftover opened vials (DEC-157, CD-21; HYG-AUDIT-52 follow-up).
8. **ARCH-10 real-patient-data residency gate** passed before any real patient data enters production.
9. **Production rollback script** written, tested on the production host and named in `Rollback-Command` (application-only
   default as above). Written and drilled on staging (`HYG-AUDIT-75`, `BUILD-LOG.md` 2026-12-06): open until it runs against the
   production host with PostgreSQL outside the application (that layout is `deploy/production/`, `HYG-AUDIT-76`).
10. **Independent review of the frozen release head**: `STATUS.md` `Independent-Review-Head` set to the reviewed commit, with
   only `STATUS.md` / `.delivery/reviews/` changing after it.
11. **Paper downtime SOP (DR-3, `HYG-AUDIT-38`)**: the clinical lead and the responsible pharmacist sign
    `clinic-dashboard-docs/ops/DR-3-downtime-sop.md` (every *(usulan)* value fixed, the pharmacist's paper Rx / dispensing forms added,
    the printed allergy list decided) and run one witnessed drill.
12. **Release-ID and `Status: READY`** set only after every other gate closes and the owner approves the deployment.
13. **Company profile and team**: the nine fields of Profil Perusahaan are real, not placeholders — legal name, NIB, PSE number,
    NPWP, Meta Business ID, website, privacy address, support e-mail, and support phone (`VENDOR_PROFILE_FIELDS`,
    `src/modules/vendor/schema.ts`; until they and the five storage locations are set, commands that call
    `assertProductionGoLive` are refused, including cashier, stock, booking, photos, and WhatsApp); at least two people with
    authenticators in Konsol Pengelola › Tim as in `deploy/production/README.md` ("First KlinikMu account (once)", and three
    Pemilik Platform for team recovery, `DEC-233`). PSE and Meta depend on outside parties, so start early. Per clinic, its
    public site stays closed until it opens `public_site_counsel` ("Isi dan teks situs klinik", `public_site_publish`) and its
    campaigns stay closed until it opens `campaign_rules` ("Isi dan aturan pesan kampanye", `campaign_sending`) — each by signing
    the app's researched proposal or uploading a legal opinion valid 12 months (`drizzle/0030_compliance_rules.sql`,
    `drizzle/0326_clinic_proposals.sql`, `drizzle/0333_site_campaign_proposals.sql`, `DEC-236` (5)).

Operator configuration and steps added in wave 20:

- Set on the app (Coolify; the staging compose passes them through, unset = off): `HEALTH_PROBE_TOKEN` (≥ 32 characters; unset = no
  probe details), `ALERT_WEBHOOK_URL` (a Coolify secret when it embeds a bot token; unset = alerts off), optional
  `ALERT_WEBHOOK_CHAT_ID`, `ALERT_SOURCE`, `ALERT_DEDUPE_SECONDS`, `ALERT_MAX_PER_HOUR`, the `OPS_*` thresholds, and
  `OPS_BACKUP_MAX_AGE_HOURS` (production 26, OBS-4; `/api/health/backup` stays `off` until it is set and a backup job calls
  `ops_record_backup`). An external uptime monitor must poll `/api/health/worker` and `/api/health/backup`, because alerts fire only on
  probe evaluations (`OBSERVABILITY.md` runbook).
- Emergency vendor console address while IP enforcement is on: `vendor:allow-address` from the server terminal as the owner role
  (`deploy/production/README.md`, "Commands on the server (owner role)"; rules and the Traefik ≥ v3.1.3 / no
  `forwardedHeaders.insecure` / `trustedIPs` production-gate check in `deploy/staging/README.md`, "Emergency: add a console address").

Operator notes added in wave 21:

- Clinic staff account recovery (IAM-15): the Owner issues a one-time link on Staf ▸ Data Staf ▸ the staff member ▸ Pemulihan Akses
  (TOTP step-up, in-person identity check and note). The link lasts 30 minutes, works once and is shown once; it is handed over in
  person. There is no email transport, so nothing is sent by mail. An Owner, an account used in several clinics and a member of
  the KlinikMu team are recovered in Konsol Pengelola › Pemulihan Akses (`/vendor/pemulihan`): one person checks the identity and
  asks, and another Pemilik Platform approves (recovering a Pemilik Platform needs three Pemilik Platform with authenticators,
  `DEC-233`). The second approver for clinical signers (DEC-201) is an open owner decision.
- Nightly browser CI (`ui-nightly.yml`) and Dependabot (`dependabot.yml`) start on push; neither needs a secret. Making `ci` / `verify`
  a required check on `main` is an owner setting.

Runbook at release (`HYG-AUDIT-14`): every tenant republishes its public site once (Situs ▸ Terbitkan, with its own clinic email)
so the legal pages stop carrying the placeholder contact; verify with a fetch of the privacy page.
