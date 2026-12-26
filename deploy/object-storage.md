# Object storage (S3-compatible) and the off-server backup repository

HYG-AUDIT-53 (owner 2026-12-04: prepare S3 now), DEC-153, ARCH-9, H-07. Configuration template only: no bucket, key or endpoint
exists yet, and nothing here is a secret. Until all six variables are set, clinical media and tenant exports stay in PostgreSQL
exactly as before.

## Application variables

Set all six or none, as **runtime** variables in Coolify (never build arguments), on `app` and `worker` alike. A partial set stops
the process (the app in `src/instrumentation.ts`, the worker in `runner.ts` `assertWorkerStartup`) with the names
of the missing variables (never their values). A configured store also needs `KEK_FILE`: every object is encrypted before upload.

| Variable | Example (not real) | Notes |
|---|---|---|
| `OBJECT_STORE_ENDPOINT` | `https://<provider S3 endpoint>` | `https://host[:port]`, no path, no credentials; `http://` only for a loopback test server |
| `OBJECT_STORE_REGION` | `id-jkt-1` / `auto` | the region string the provider signs with (R2: `auto`) |
| `OBJECT_STORE_BUCKET` | `klinikmu-prod-clinical` | private bucket, 3–63 lower-case letters, digits, `.`, `-` |
| `OBJECT_STORE_ACCESS_KEY_ID` | — | a key scoped to this one bucket: `GetObject`, `PutObject`, `DeleteObject` and `ListBucket` (without `ListBucket` S3-style providers answer 403 instead of 404 for a missing key, and the photo route then answers 500 instead of 404) |
| `OBJECT_STORE_SECRET_ACCESS_KEY` | — | Coolify secret; never in the repository, a log or a ticket |
| `OBJECT_STORE_PATH_STYLE` | `true` / `false` | `true`: `https://endpoint/bucket/key` (Biznet Gio, MinIO); `false`: `https://bucket.endpoint/key` (R2, AWS) |

Optional, `worker` only: `AUDIT_COPY_BUCKET`, a second private bucket at the same provider for the daily write-once copies of the audit log
(SEC-5, `src/workers/audit.ts`). The key above then also needs `PutObject` and `ListBucket` there, never `DeleteObject`. Switch Object Lock on for this
bucket (retention as long as the audit log is kept); the bucket of media and exports cannot have it, because expired exports are deleted. A copy is written
with `If-None-Match: *`; confirm with the provider that it answers 412 for an existing key. Unset = the chain is checked every day and nothing is copied. The
name of `OBJECT_STORE_BUCKET`, or a name without the six variables, stops the worker.

Code: `src/lib/object-store/` (SigV4 over `fetch`, no SDK), adapters in `src/modules/clinical/media/store.ts` and
`src/modules/export/store.ts`, migration `0168_object_store.sql`.

## Bucket layout (TEN-4: the tenant is in every key)

```
tenants/<tenant-uuid>/clinical-media/<sha256>                         photos, thumbnails, documents (content-addressed)
tenants/<tenant-uuid>/public-media/<sha256>                          public site hero photo and logo (HYG-AUDIT-10, 0173; no patient data)
exports/tenants/<tenant-uuid>/<export-uuid>/g<generation>/<path>      tenant export files (PR-52, 24 h TTL)
audit/<tenant-uuid>/<run>-<from>-<to>-<hash>.ndjson                   audit log copies, only in AUDIT_COPY_BUCKET
```

- Every object is encrypted in the app before upload (AES-256-GCM, a fresh data key per object wrapped by the KEK ring from
  `KEK_FILE`, both bound to the object key). The provider never sees plaintext or a key; an object copied under another tenant's
  key does not decrypt. Losing the KEK loses the objects: the KEK backup (ARCH-7) covers them too.
- The database authorises every read (media token redeem, export release) and names the key; the app then fetches, decrypts and
  checks the sha256 the database recorded.
- Media rows stored in PostgreSQL before the switch keep being served from PostgreSQL; there is no bulk copy job yet.
- Bucket settings: private (no public access, no website hosting, no public `r2.dev` URL), versioning on where the provider has
  it, no CORS (the browser never talks to the bucket).
- Expired exports: the worker's export-expiry job (every maintenance tick) deletes the objects of purged exports (expired, failed
  past 24 h; every generation) under the export's own tenant prefix, idempotently, and logs counts only. A delete that fails is
  recorded and retried on a later run, behind the rows that never failed; it never fails the maintenance job. With bucket
  versioning on, a DELETE only adds a delete marker: add a lifecycle rule that expires noncurrent versions after 1 day **scoped to
  the `exports/` prefix only** (export objects live under `exports/tenants/<tenant>/…`). Never apply it bucket-wide: clinical media
  under `tenants/<tenant>/clinical-media/` must stay recoverable from versions (RME kept ≥ 25 years, Permenkes 24/2022 Pasal 39).
- Orphaned media objects (HYG-AUDIT-78, migration 0183): an object uploaded by a media upload whose transaction then rolled back
  has no row. The worker's orphan GC (`src/workers/object-gc.ts`, every maintenance tick) lists `tenants/` (ListObjectsV2, at most
  5 pages of 1000 keys and 500 deletes per run, 20 s budget) and deletes a `tenants/<tenant>/clinical-media/` or
  `.../public-media/` object only when it is older than 24 h by `LastModified`, its tenant exists in this database, and no
  row of that tenant names its sha256 (checked while the worker holds the object's upload lock, so an upload in flight is never
  collected). It never touches `exports/`. Any failure (listing, the reference check, a delete) ends the run, deletes nothing more,
  logs counts and one code, and backs off 30 minutes; it never fails the maintenance job. It uses the `ListBucket` permission
  the key already needs (table above). One bucket per
  environment stays mandatory: the GC keeps objects of tenants it does not know, but a shared bucket is still a misconfiguration.
  With versioning on, a GC delete leaves a noncurrent version (no lifecycle rule outside `exports/`), so a wrong delete is
  recoverable; without confirmed versioning it is not. After a database restore (or in a restore drill against a real bucket) the
  objects uploaded after the restore point have no row and would be collected: the worker's key must lose `DeleteObject` first
  (RELEASE.md, last-resort restore).

## Which provider holds what

| Data | Provider | Why |
|---|---|---|
| Clinical media, tenant exports, signed PDFs (patient data) | Biznet Gio object storage, Jakarta | residency (DEC-134, ARCH-10); one bucket per environment |
| Public site media, synthetic staging | Cloudflare R2 allowed | no patient data; R2 region is not Indonesia, so never patient data |
| PostgreSQL backups (pgBackRest repo2) | Biznet Gio object storage, Jakarta, a **separate** bucket and key | backups encrypted by pgBackRest; separate key so an app key cannot read or delete backups |

Biznet Gio: confirm with the provider the S3 endpoint host, the region string it expects in SigV4, and that path-style addressing
is supported before setting the variables (the code supports both styles). R2: endpoint
`https://<account-id>.r2.cloudflarestorage.com`, region `auto`, either style; R2 has no object versioning.

## pgBackRest off-server repository (H-07) — template

`repo1` stays the local repository on the database host; `repo2` is the off-server copy in the backup bucket. Values in `<...>`
come from the owner. The file below is `/data/klinikmu/production/pgbackrest/repo2.conf` on the production host (owner uid 999, the
image's postgres, mode 0400), mounted into the database container's `/etc/pgbackrest/conf.d` (`deploy/production/README.md`): the cipher pass and the
S3 key never enter Coolify or the repository.

```ini
[global]
repo2-type=s3
repo2-s3-endpoint=<biznet object storage endpoint host, no scheme>
repo2-s3-bucket=<klinikmu-prod-pgbackrest>
repo2-s3-region=<region string>
repo2-s3-uri-style=path
repo2-path=/klinikmu/prod
repo2-s3-key=<backup bucket access key id>
repo2-s3-key-secret=<backup bucket secret>
repo2-cipher-type=aes-256-cbc
repo2-cipher-pass=<openssl rand -base64 48, kept with the KEK escrow>
repo2-retention-full-type=count
repo2-retention-full=4
repo2-retention-diff=14
repo2-bundle=y
repo2-block=y
archive-push-queue-max=<owner decision, recommended about a quarter of the database disk's free space, e.g. 8GiB>
process-max=2
compress-type=zst
```

Only `repo2-*` lines and options the image does not set: the image's entrypoint (`ops/pgbackrest/entrypoint-pgbackrest.sh`) writes
repo1, `start-fast`, archiving and the `[klinikmu]` stanza section (`pg1-path`, `pg1-user`), and pgBackRest refuses an option set
twice (`option 'start-fast' cannot be set multiple times`; production layout drill 2026-12-07, which ran this file against an
S3-compatible TLS endpoint: full and diff backups, `check`, and a restore from repo2).

`archive-push-queue-max`: WAL is archived to every repository, so while the bucket is unreachable `pg_wal` grows on the database
disk until PostgreSQL stops for every clinic. With the limit, pgBackRest drops the queued WAL once it passes the size and reports
success, keeping the database up; the price is a permanent gap in the archived WAL: no restore from the off-server copy gets past it
until a new repo2 backup (full, diff or incr) has finished. The probe shows `wal_archive_failing` while archiving fails and
`wal_gap_possible` from then until such a backup is recorded, so after any bucket outage run `backup.sh diff` at once
(OBSERVABILITY.md, backup-stale). When the database restarts uncleanly (OOM kill, power loss), PostgreSQL's crash recovery empties
`pg_stat_archiver`, so an earlier failure is forgotten; the probe then shows `wal_gap_possible` because those statistics were reset
after the last backup. So also run
`backup.sh diff` after every unclean database restart. The drop is logged (`dropped WAL file`). WAL written faster than it is
archived (a large import, a table rewrite) can pass the limit with the bucket healthy: it is dropped the same way. pgBackRest reports
success for it, so the image's archive command (`ops/pgbackrest/pgbackrest-archive-push.sh`) reads that log line and fails once for each
dropped file: PostgreSQL counts the failure and the probe shows `wal_gap_possible` until a backup is recorded. This needs the image built
from this version. Still set the limit well above the WAL of the largest import. Recommended: set it (availability over a recovery-point gap during an
outage) and alert on disk use above 80 %; without it, the bucket outage becomes a database outage. The stanza name comes from
`PGBACKREST_STANZA` (`klinikmu` in `deploy/production/database.compose.yaml`); the image archives WAL to every repository.

Schedule: Coolify scheduled tasks running `backup.sh` in the database container (`deploy/production/README.md`): weekly full and
daily diff to repo2, recorded with `ops_record_backup` for `/api/health/backup`; a weekly local full on repo1 so its WAL expires.
After the first backup, run `pgbackrest --stanza=klinikmu check` and a restore drill into a scratch instance (RELEASE.md); record
both. The retention above keeps about four weeks of fulls with point-in-time recovery inside that window; change it only with an
owner decision (privacy 13 retention).


## Go-live gates before the first real patient object (RESEARCH-VALIDATION-W14, DEC-158)

All four are owner / ops actions; none is code. Do not set `OBJECT_STORE_*` in production until each is done and recorded in
`RELEASE.md`.

1. **Second copy of the bucket** (Permenkes 24/2022 Pasal 20(4–5): backup at a different location, periodic, in an SOP; spec DR-1):
   pgBackRest backs up PostgreSQL only. Use Biznet NEO Object Storage "Multi 2 Region" (Jakarta MidPlaza + Cimanggis) or a nightly
   copy to a second bucket in the other region, and run the restore drill with the KEK escrow (DR-2) over both the database and the
   objects.
2. **Lifecycle rule scope**: the noncurrent-version expiry above applies to `exports/` only. Confirm with Biznet that lifecycle rules
   can be filtered by prefix (and that versioning and replication are offered); if prefix filters are unsupported, skip the rule and
   accept that export bytes linger in noncurrent versions — never apply it bucket-wide.
3. **Processor agreement** (UU PDP Pasal 51(5), 46; Permenkes 24/2022 Pasal 22(3–4)): name Biznet Gio object storage (and the backup
   bucket) as sub-processors the clinic approves in writing, with the non-disclosure clause and the 3×24 h breach-notice chain.
4. **Certificates** (Permenkes 24/2022 Pasal 20(3)(b): certified cloud): obtain Biznet Gio's current certificates (e.g. ISO 27001 /
   27017) and their scope for the object-storage service; file them with the PRIV-5 gate. Confirm the endpoint host and region
   string with Biznet (not on any public page).
