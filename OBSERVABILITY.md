# Observability Contract — clinic-dashboard

Updated: 2026-12-05
Status: REQUIRED

Probe format:

```text
Probe: <name>|<url>|<expected-status>|<contains-or-TBD>|<max-latency-ms>
```

The expected status may be an exact code (`200`) or an inclusive range
(`200-299`). Every configured probe is mandatory. Use stable, non-secret public
endpoints only; private-network probes require an explicit local-test override.

Probe: app|TBD|200-399|TBD|2000
Probe: health|TBD|200-299|TBD|1000
Probe: worker|TBD|200-299|TBD|1500
Probe: backup|TBD|200-299|TBD|1500

Production probes stay TBD until a production host exists (`RELEASE.md`). Implemented endpoints (`docs/spec/16`, `OBS-3`):
- `GET /api/health` (`APP_HOST` only): HTTP 200 `{ "status": "ok" }` liveness probe (`no-store`, zero DB/tenant access).
- `GET /api/health/db` (`APP_HOST` only): HTTP 200 `{ "status": "ok", "check": "db" }` / 503 readiness probe via one bounded query on `clinic_app` (`TEN-2`); 503 too while the server is in recovery (a restore paused at its target is read-only).
- Worker container heartbeat (`DEL-4`, `src/workers/runner.ts`): atomic JSON liveness heartbeat at `WORKER_HEARTBEAT_FILE` (`/tmp/clinic-worker-heartbeat.json`) verified by Docker healthcheck (live positive PID, `ok === true`, publication age < 180 s). This verifies process liveness only and does **not** replace outbox age monitoring.
- `GET /api/health/worker` (`APP_HOST` only; GAP-04, `src/lib/observability/probe.ts`): worker heartbeat (the worker also beats into `ops_worker_heartbeats` each cycle via `ops_worker_beat`, `drizzle/0180_ops_probes.sql`) and domain-event outbox backlog, platform-wide. HTTP 200 `{ "status": "ok", "check": "worker" }` / 503 `degraded`. Degraded when: no beat ever, beat older than `OPS_WORKER_STALE_SECONDS` (300), cycles failing for longer than `OPS_WORKER_FAILING_SECONDS` (300; one transient job error does not degrade, but one clinic's failed maintenance or daily job counts until that phase runs again, up to an hour for the daily jobs), oldest retryable receipt older than `OPS_OUTBOX_BACKLOG_SECONDS` (900), or any dead-letter receipt.
- `GET /api/health/backup` (`APP_HOST` only): age of the last backup recorded in `ops_backup_runs` plus the WAL archiver's failure state. 200 `off` while `OPS_BACKUP_MAX_AGE_HOURS` is unset; production sets `26` (OBS-4). Degraded: no backup record, record older than the limit, `pg_stat_archiver.last_failed_time` newer than `last_archived_time` (`wal_archive_failing`; RPO, DR-1), or no recorded backup finished later than that failure (`wal_gap_possible`: a recovered archiver may have dropped WAL under `archive-push-queue-max`). An unclean database restart empties `pg_stat_archiver` and moves its `stats_reset`; a reset later than the last recorded backup is `wal_gap_possible` too, so run `backup.sh diff` after one (runbook db-down). WAL dropped by a write burst larger than `archive-push-queue-max` while the bucket is healthy is `wal_gap_possible` too: the archive command (`ops/pgbackrest/pgbackrest-archive-push.sh`) fails once for each file pgBackRest logs as `dropped WAL file` (`deploy/object-storage.md`).
- The snapshot is read at most once per 10 s per app process (single-flight, bounded connect); unauthenticated callers get the cached result. Details (reason codes, counts, ages, instants; never tenant ids, names or content) only with `Authorization: Bearer $HEALTH_PROBE_TOKEN` (>= 32 characters, compared in constant time; unset = no details for anyone). Konsol Vendor › Kesehatan Sistem shows the same worker and backup figures inside its guarded reader (`vendor_console_health` key `ops`). `ops_worker_heartbeats` is an operational table: rows silent for 7 days are pruned by `ops_worker_beat`; at most 50 fresh worker ids.
- Audit log (SEC-5, `src/workers/audit.ts`, `drizzle/0459_audit_daily_check.sql`): the worker's daily job `audit.check` recomputes each clinic's hash chain once a day (Jakarta) and compares it with the copies. The result is in the token details of `/api/health/worker` (`audit`), on the card Log audit in Kesehatan and at the clinic (`audit_broken`). A poll of `/api/health/worker` also sends the alert `health/audit`: `audit_chain_broken`, or `audit_check_stale` / `audit_copy_stale` after two days. It never turns the worker's own status. No executor login = no check, and the page says nothing about it. The copy needs `AUDIT_COPY_BUCKET` (`deploy/object-storage.md`).
- One log line per failure (`logFailure`, `src/lib/log.ts`): what failed, the error's name, the database's code, the digest, the clinic's id and the ids the caller gives; never a message or a value. A page, route or action that fails logs `request failed` with the route's pattern; its `digest` is the "Kode" the error page shows, so search the log for the code staff read out. A failed export logs `export: build failed` with the export, the clinic and the code.
- The database container writes `log_error_verbosity=terse`: a refused row stays out of PostgreSQL's own log (`DETAIL` would hold it whole).
- Provider backlogs (SATUSEHAT, WhatsApp, webhooks) stay per tenant in Konsol Vendor › Kesehatan Sistem (`UX-45`, `vendor_console_health`).

Configuration (all optional; set in Coolify, never in the repository):

| Variable | Default | Effect |
|---|---|---|
| `HEALTH_PROBE_TOKEN` | unset | Bearer token that unlocks probe details |
| `OPS_WORKER_STALE_SECONDS` | 300 | heartbeat age that degrades `/api/health/worker` |
| `OPS_WORKER_FAILING_SECONDS` | 300 | how long consecutive failed worker cycles may last before it degrades |
| `OPS_OUTBOX_BACKLOG_SECONDS` | 900 | oldest retryable outbox receipt age that degrades it |
| `OPS_BACKUP_MAX_AGE_HOURS` | unset (off) | backup age that degrades `/api/health/backup`; production `26` |
| `ALERT_WEBHOOK_URL` | unset (alerts off) | https endpoint receiving `POST {text, probe, status, reasons, at}` (redirects refused); a Telegram `https://api.telegram.org/bot<token>/sendMessage` URL works. **Secret** when it embeds a bot token: store it as a Coolify secret (locally via `secrets-env`), never in plain config or the repository |
| `ALERT_WEBHOOK_CHAT_ID` | unset | added as `chat_id` (Telegram) |
| `ALERT_SOURCE` | `klinikmu` | prefix in the alert text, e.g. `staging` |
| `ALERT_DEDUPE_SECONDS` | 1800 | the same probe + status + reasons is sent once per window; a recovery is sent once |
| `ALERT_MAX_PER_HOUR` | 10 | sends per app process per hour |

Alerts fire from the app when a probe request evaluates degraded, so an external uptime monitor must poll `/api/health/worker` and `/api/health/backup` (every 1–5 min) for alerts to exist; app-down and DB-down are caught by that monitor itself, not by the app. There is no e-mail alert channel (no mail transport in the codebase). Error tracking (OBS-6): logs only by default; a self-hosted tracker (e.g. GlitchTip or self-hosted Sentry on the same Biznet Gio project) is a deploy choice that needs an owner decision; no SaaS SDK is added.

Request logs and one-time links (HYG-AUDIT-69): the repository configures no request or proxy access log (`deploy/staging/` sets no Traefik `accesslog`; the Coolify-managed proxy config is not in the repo, so whether it logs paths is unverified, and staging traffic also passes the Cloudflare proxy); invitation and recovery links therefore carry their token in the URL fragment (`/undangan#…`, `/vendor/undangan#…`, `/masuk/pulihkan#…`), which no server receives, and old path-form links are moved to the fragment in the browser (only their first request still carried the token in its path).

Cleared daily (`rows.clearing`, `src/workers/clearing.ts`, 0460): counts of patient searches after 30 days; sessions, verifications, failed sign-ins and rate-limit rows a day after they ended.

## Recommended production probes

Add probes for database connectivity, background jobs, queue/worker health, or a
critical-error sentinel when the application exposes stable HTTP endpoints for
them. Keep vendor-specific credentials and query tokens out of this file.

Examples:

```text
Probe: database|https://example.com/health/db|200-299|ok|750
Probe: background-jobs|https://example.com/health/workers|200-299|ok|1000
Probe: critical-errors|https://example.com/health/errors|200-299|critical_errors=0|1000
```

## Runbook

Template for new entries:

```text
### <probe-name>
- Symptom and impact:
- Check: <command or URL>
- Mitigation:
- Rollback: RELEASE.md Rollback-Command; migration phase (expand/migrate/contract) and whether it reverses
- Escalation: <owner or provider status page>
```

After user-visible downtime, data loss, or a manual rollback, add a short
blameless note to `BUILD-LOG.md`: impact, cause, fix, and the check that now catches it.

### app-down
- Signal: uptime monitor reports `GET https://$APP_HOST/api/health` non-2xx or timeout; Coolify shows the `app` container unhealthy or restarting. Staff cannot sign in or work.
- First checks: Coolify → app → Logs (last deploy, `instrumentation` startup errors); **500 on every request, every host and the health check included, while the log still says Ready**: a startup check failed (the log also says "Failed to prepare server"; Next keeps the process up): a partial `OBJECT_STORE_*`, an object store without `KEK_FILE`, or `SITE_HOST` with a loopback-IP `HOSTNAME` (`src/instrumentation.ts`); the worker exits 1 on its own configuration errors instead; `docker ps` on the host (restart count); `curl -sS -H "Host: $APP_HOST" http://127.0.0.1:3000/api/health` from the host; `df -h` (see disk-full).
- Fix: a startup configuration error → correct the variable in Coolify and redeploy; a bad release → `RELEASE.md` Rollback-Command (`scripts/release-rollback.mjs`: `plan`, then `rollback --to <Rollback-Ref> --execute`, or `stop --execute` for Release 1; expand-only migrations stay; the previous image runs on them); host resource exhaustion → restart the container after freeing the resource.
- Escalation: engineering owner; Biznet Gio status/support for host or network faults.

### db-down
- Signal: `GET /api/health/db` 503 (also the `app` container healthcheck); `/api/health/worker` degraded with `snapshot_unreadable`; worker logs `ECONNREFUSED` / `57P01`.
- First checks: Coolify → postgres container state and logs (`FATAL`, `PANIC`, `could not write`); `pg_isready` from the host; connection count `select count(*) from pg_stat_activity`; `df -h` on the data volume; replication (when a standby exists): `select client_addr, state, replay_lag from pg_stat_replication` on the primary, `select pg_last_wal_replay_lsn(), now() - pg_last_xact_replay_timestamp()` on the standby.
- Fix: container stopped → start it; the log says `database system was not properly shut down` → once it is up, `docker exec <database container> backup.sh diff` (crash recovery empties `pg_stat_archiver`, so an off-server WAL gap from an earlier bucket outage can no longer be told apart; the backup probe shows `wal_gap_possible` until a backup finishes; backup-stale); connection exhaustion → find the holder in `pg_stat_activity` and lower the pool `max`, restart the app; data-volume full → disk-full; corruption or lost volume → restore from pgBackRest (`pgbackrest --stanza=<stanza> restore`, DR-1 drill steps); check `select pg_is_in_recovery()` is `f` (a restore to a target follows RELEASE.md, last resort), then run migrations up to the release head. Never point the app at a different database by hand.
- Escalation: engineering owner; the restore needs the owner's go-ahead (RTO 2 h, DR-1).

### worker-stalled
- Signal: `GET /api/health/worker` 503; details reasons `worker_never_seen` / `worker_stale` / `worker_job_errors` (cycles failing > `OPS_WORKER_FAILING_SECONDS`) / `outbox_backlog` / `outbox_dead_letter`; Kesehatan Sistem "Proses latar belakang" Lewat batas; the `worker` container unhealthy (file heartbeat).
- First checks: Coolify → worker → Logs: `worker: job failed {phase, job, code}` lines name the failing job (code `tenant_failed`: `worker: scan failed for one clinic {job, tenant, code}` just before it names the clinic; the container itself stays healthy); `docker inspect --format '{{.State.Health.Status}}'` on the worker; for `outbox_dead_letter`, the tenant and consumer are in Kesehatan Sistem › Antrean event (dead letters per clinic).
- Fix: process dead or wedged → restart the worker container (jobs are idempotent and leased; a restart is safe); a job failing on one code → fix forward and redeploy; a dead-letter receipt → fix the consumer and release it, then in the server terminal as the owner role `src/db/receipt-retry.ts <consumer>` lists the stuck receipts and `src/db/receipt-retry.ts <consumer> <receipt id>... --operator "<name>" --reason "<why>"` puts the named ones back in the queue (`pnpm events:retry` in a checkout; container command in `deploy/production/README.md`, "Commands on the server (owner role)"; every receipt is recorded in `ops_receipt_retries`; never delete the receipt or the event); a worker started without `APP_DATABASE_URL`/`KEK_FILE` → correct the configuration.
- Escalation: engineering owner; a ledger-posting (`ledger.posting`) dead letter blocks accounting and is R3 — owner review before replay.

### backup-stale
- Signal: `GET /api/health/backup` 503 with `backup_missing`, `backup_stale` (older than `OPS_BACKUP_MAX_AGE_HOURS`), `wal_archive_failing` or `wal_gap_possible` (archiving works again, a write burst made pgBackRest drop WAL, or the statistics were reset by an unclean restart, and no off-server backup has finished since); Kesehatan Sistem "Umur backup" / "Arsip database terakhir".
- Backup record: `ops/pgbackrest/backup.sh <full|diff|incr>` (the backup job, Coolify scheduled tasks on the production database resource, `deploy/production/README.md`) runs pgBackRest on repo2 and then, as the database owner over the local socket, `ops_record_backup(<type and stop time of the newest backup from pgbackrest info --output=json>)`. No record is written on failure, and repo1 (local) backups are never recorded; the probe sees the gap. A diff or incr is not recorded while the newest full on repo2 is older than 8 days (`backup.sh` exits 1 with `older than 8 days`): `backup_stale` while diffs still run means the weekly full is failing; run `backup.sh full`. A missed run by hand: `docker exec <database container> backup.sh full`.
- First checks: `pgbackrest --stanza=<stanza> info` (last backup, status); `pgbackrest --stanza=<stanza> check` (archive push works); `select * from pg_stat_archiver` (`failed_count`, `last_failed_wal`); the scheduled task's output in Coolify (database resource › Scheduled Tasks); object-storage credentials and bucket reachability (`deploy/object-storage.md`); `df -h` for the spool.
- Fix: archive failing → fix repository credentials/network, then `pgbackrest check`, then **always a new off-server backup**, `docker exec <database container> backup.sh diff` (or `full`): with `archive-push-queue-max` pgBackRest drops queued WAL during an outage and reports success, and until a backup finishes after it the off-server copy cannot be restored past the gap (the log says `dropped WAL file`); `wal_gap_possible` → the same backup now; a missed schedule → run `pgbackrest --stanza=<stanza> --type=full backup` now and record it; a repository full → expire per retention (`pgbackrest expire`), never delete WAL by hand.
- Escalation: engineering owner; RPO 15 min (DR-1) is breached while WAL archiving fails — tell the owner if it lasts > 15 min.

### disk-full
- Signal: database or app errors `53100` / `could not extend file` / `ENOSPC`; Coolify host disk warning; often appears as db-down or backup-stale first.
- First checks: `df -h` and `df -i` on the host; `du -xh --max-depth=1 /var/lib/docker | sort -h`; `docker system df`; PostgreSQL `pg_wal` size (WAL piles up when archiving fails — see backup-stale); container log sizes.
- Fix: archiving stuck → fix it so PostgreSQL recycles WAL (never delete `pg_wal` files); old images and build cache → `docker image prune` / `docker builder prune` (approved on the host only); oversize logs → check every container's log limit with the `docker inspect` check in `deploy/production/README.md` ("One-time host preparation"); otherwise resize the volume in Biznet Gio and grow the filesystem.
- Escalation: engineering owner; resize needs the owner's approval (cost).

### audit-chain-broken
- Symptom and impact: the card Log audit says "rusak"; one clinic's audit log has a record that was changed, removed or written outside `audit_append`. The clinic keeps working.
- Check: the worker's log line `audit: chain broken` names the clinic and the first record (`seq`). Compare that record with the copy in `AUDIT_COPY_BUCKET` and with a restored backup.
- Mitigation: change nothing in `audit_events`; find who had owner access to the database at that time. The alert stays, because the log stays broken.
- Rollback: none; the check only reads.
- Escalation: the platform owner.

### registration-refused
- Signal: all clinics at once cannot register a patient, change a patient's data, take or confirm an online booking or run an import, and patients cannot send from their own page, usually right after a release or a change of Lokasi Data (`real_patient_gate:residency:unattested`). Visits, cashier and stock keep working.
- First checks: run `storage:confirm` (`deploy/production/README.md`, "After every release: confirm the storage location"); it prints what is missing or differs without changing the current confirmation. If only one clinic is refused, check that clinic's papers in Kepatuhan instead (not this).
- Fix: align Lokasi Data in Konsol Pengelola › Profil Perusahaan or fix `APP_RELEASE_DIGEST` / `RESIDENCY_*` in Coolify and redeploy, then run `storage:confirm` until it exits 0.
- Escalation: engineering owner / platform owner.
