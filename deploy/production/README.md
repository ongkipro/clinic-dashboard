# Production deployment (Coolify, Biznet Gio Jakarta) — definition, not yet deployed

The server and its Coolify already exist and carry staging (`RELEASE.md` owner gate 1, host step 1 of 2026-12-07); the two
production resources do not exist yet and nothing of production has run. Deploying is an owner decision behind `RELEASE.md`,
`production-gate` and every owner gate. Real patient data additionally needs the ARCH-10 gate (owner gate 8). Built and drilled
locally on 2026-12-07 (`HYG-AUDIT-76`, `BUILD-LOG.md`).

## Two Coolify resources

| Resource | Compose file | Services | Why separate |
|---|---|---|---|
| database | `/deploy/production/database.compose.yaml` | `postgres` (the `ops/pgbackrest` image: PostgreSQL 16 + pgBackRest, WAL archiving) | Coolify's stop acts on a whole resource; the application-only rollback (`scripts/release-rollback.mjs stop`, RELEASE.md) must leave the database running |
| application | `/deploy/production/compose.yaml` | `migrate` (one-shot), `app`, `worker` (one image) | redeployed and rolled back on its own |

Both: Docker Compose build pack, base directory `/`, **auto-deploy off**, every variable **runtime only** and **Inject Build Args
off** (as staging, `deploy/staging/README.md`). They meet on one external Docker network, `klinikmu-production`; the application
reaches PostgreSQL as `klinikmu-db:5432` (a network alias, so Coolify's container renaming does not matter). The database
publishes no port. Deploy the database first; `migrate` fails until `klinikmu-db` answers.

Domains: **none in Coolify** (leave the application's Domains empty). `app.klinikmu.com`, `vendor.klinikmu.com` (DNS-only) and
`klinikmu.id` (Cloudflare-proxied, H-02c) are Traefik routers in the `app` service's labels, with the edge rules below ("Edge"). So is
the optional `SITE_HOST` (KlinikMu's own site, DEC-219; proxied; off until "Edge" step 7), and so are the clinics' addresses
(`<slug>.klinikmu.id`, later their own domains; proxied; "Edge" step 8): one catch-all router, the application knows the names.

## Edge (Traefik; ARCH-3, RELEASE.md owner gate 1, HYG-AUDIT-79)

| Host | Router (label) | Who may connect | TLS | Rate limit (per source) |
|---|---|---|---|---|
| `app.klinikmu.com` | `klinikmu-app` (+ `-http`: 301 to https) | anyone | Let's Encrypt (`letsencrypt` resolver), TLS ≥ 1.2 | `app-ratelimit` 100/s, burst 600 |
| `vendor.klinikmu.com` | `klinikmu-vendor` (+ `-http`) | `vendor-allow` (host-only file) | same | `vendor-ratelimit` 20/s, burst 200 |
| `klinikmu.id` | `klinikmu-booking` (no port-80 router) | `cloudflare-only` (Cloudflare's published ranges, TCP peer) | Cloudflare Origin CA certificate from the file provider (no resolver); per-hostname AOP: client certificate from the owner's CA required (`booking-aop`) | `booking-ratelimit` 20/s, burst 200, per `Cf-Connecting-Ip` |
| `SITE_HOST` (optional; unset: the router names `site.invalid`) | `klinikmu-site` (no port-80 router) | `cloudflare-only` | its own Origin CA certificate, for that one name; per-hostname AOP (`booking-aop`) | `booking-ratelimit`, per `Cf-Connecting-Ip` |
| every other name: `<slug>.klinikmu.id` and own domains of clinics | `klinikmu-clinics` (catch-all, priority 10, no port-80 router) | `cloudflare-only` | the TLS option `default`: client certificate from the owner's CA required (zone-level AOP); shown the Origin CA certificate of step 2 | `booking-ratelimit`, per `Cf-Connecting-Ip` |
| the server IP | the same | — | no handshake without that client certificate | — (HTTP: Traefik's 404) |

Why labels and not Coolify Domains: a Domain makes Coolify generate its own routers for the same host. They would carry none of
these middlewares, so a missing middleware (which takes our router down) would leave the generated one serving the host: fail open.
And two routers for `klinikmu.id` with different TLS options make Traefik drop to the default TLS option, silently ending the mTLS
requirement (Traefik TLS options docs), unless `--core.strictTLSOptions=true` is set (step 1). With labels only, every fault answers
404, 421 or no handshake; the drill proves each. The option named `default` is the strict one, because a rule without `Host()` cannot name an
option: app. and vendor. name `staff`, and a router that forgets to is closed, not open. The proxy forwards to the app's address on `klinikmu-edge` (`traefik.docker.network`);
Coolify also joins the proxy to the application's own `<uuid>` network, which routing does not use.
Security headers come from the application (`src/proxy.ts`: CSP, HSTS on app./vendor., nosniff, referrer and permissions policy,
cache control); the edge adds none, so nothing is duplicated or contradicted.

**One directory, one configuration (drilled).** Traefik's file provider reads `/data/coolify/proxy/dynamic` as a single unit, and
it is the only file provider (`filename` and `directory` are mutually exclusive), so the vendor allowlist cannot live apart from the
edge rules. What an invalid file there (bad YAML, a misspelt field) does:

- **Live edit** (Coolify's Dynamic Configurations or a file write): Traefik refuses the new directory and keeps the last good
  configuration; every host keeps working with the old rules. Nothing looks broken.
- **The next proxy start with that file still there** (proxy restart, Coolify upgrade or proxy reset, server reboot): Traefik has no
  file configuration at all, so **every KlinikMu host is down**: app., vendor. and `klinikmu.id` refuse the handshake,
  and unknown names get one again, with a 404 (the option `default` lives in the file). Coolify's own `coolify.yaml` routes are gone
  too. Fixing the file recovers live, without another restart.
- **`klinikmu-edge.yaml` missing**: the same outage at once (no handshake). Fail closed, never open.

So **check every edit before it is saved**: copy `deploy/production/traefik/check-dynamic.sh` to the host once (it needs only docker),
write the candidate outside the directory, then

```sh
/root/check-dynamic.sh /root/klinikmu-vendor-allow.yaml && install -m 0644 /root/klinikmu-vendor-allow.yaml /data/coolify/proxy/dynamic/
```

It loads the live directory with the candidate in place into a throwaway Traefik of the image ID the running `coolify-proxy` uses (no
network, never pulls; `TRAEFIK_IMAGE=` overrides; it prints the image) and refuses what Traefik's file
provider would refuse. Edit in the Coolify UI only by pasting content that passed it. After any edit:
`docker logs --since 2m coolify-proxy 2>&1 | grep -i 'error while building configuration'` must print nothing.

Files: `traefik/klinikmu-edge.yaml` (middlewares, TLS options, the origin certificate entry; in the repository), the vendor allowlist
(host-only, template `traefik/vendor-allow.example.yaml`), the owner's AOP CA certificate and the Cloudflare Origin CA certificate and
key (host-only). Host steps, each with the owner's approval:

1. **Proxy** (Servers › Proxy › Configuration): Traefik ≥ v3.1.3 (`docker exec coolify-proxy traefik version`); no
   `forwardedHeaders.insecure` / `trustedIPs` (also not Coolify's Cloudflare trusted-IPs option: the vendor console's `x-real-ip`
   must stay the TCP peer); add `--core.strictTLSOptions=true` to the `traefik` command (a static option: a second router for a host
   with other TLS options then fails closed instead of falling back to the default option; drilled); add `klinikmu-edge` to the
   `traefik` service's `networks` and as an `external: true` network, save, restart the proxy, and check
   `docker inspect -f '{{json .NetworkSettings.Networks}}' coolify-proxy` lists `klinikmu-edge`. Turn the proxy's default redirect
   off, so Coolify deletes its catch-all `dynamic/default_redirect_503.yaml` (it answers every unknown host with 503); Traefik then
   answers 404. The provider firewall leaves only 80 and 443 open (the default proxy also publishes 8080).
2. **Origin certificate for `klinikmu.id`** (Cloudflare › SSL/TLS › Origin Server › Create Certificate; Cloudflare generates the key,
   hostnames `klinikmu.id` and `*.klinikmu.id` **only**, PEM; the private key is shown once). Cloudflare trusts it in Full (strict)
   (set on both zones 2026-12-07); browsers do not, which is fine because `klinikmu.id` is only reached through the proxy. No ACME
   runs through Cloudflare. On the host:
   ```sh
   install -d -m 0700 -o root -g root /data/coolify/proxy/origin
   install -m 0600 -o root -g root klinikmu-id.pem klinikmu-id.key /data/coolify/proxy/origin/   # then delete the local copies
   ```
   Do **not** reuse the staging Origin CA certificate already on the host (`/data/coolify/proxy/certs/klinikmu.pem`, loaded by
   `dynamic/klinikmu-origin-cert.yaml`): it also covers `klinikmu.com` and `*.klinikmu.com`. A file-provided certificate covering a
   name makes Traefik's ACME skip Let's Encrypt for it, so DNS-only `app.` / `vendor.` would be served a certificate browsers reject,
   `sniStrict` would answer every `*.klinikmu.com` name, and staging and production would share one origin key. For the same reason
   **remove `dynamic/klinikmu-origin-cert.yaml` and that certificate when staging leaves the host, before `app.` / `vendor.` get DNS**,
   and check from outside: `openssl s_client -connect <server IP>:443 -servername app.klinikmu.com </dev/null | openssl x509 -noout
   -issuer` names Let's Encrypt.
   Renew before it expires (Cloudflare shows the date). Missing files: no certificate matches `klinikmu.id` and the handshake is
   refused (drilled). The file is also the default certificate (`stores.default`): it is what Cloudflare is shown for a clinic's own domain.
3. **Authenticated Origin Pulls, per hostname** (Cloudflare's shared global AOP certificate is presented by every Cloudflare
   account and only proves the request came from Cloudflare's network, so it is never trusted here). On the owner's machine:
   ```sh
   openssl req -x509 -newkey rsa:4096 -sha256 -days 3650 -subj "/CN=KlinikMu AOP CA" -keyout aop-ca.key -out klinikmu-aop-ca.pem
   openssl req -newkey rsa:2048 -nodes -subj "/CN=klinikmu.id AOP" -keyout aop-client.key -out aop-client.csr
   openssl x509 -req -in aop-client.csr -CA klinikmu-aop-ca.pem -CAkey aop-ca.key -CAcreateserial -days 825 -sha256 \
     -extfile <(echo extendedKeyUsage=clientAuth) -out aop-client.pem
   ```
   `aop-ca.key` stays offline with the KEK escrow. Upload `aop-client.pem` + `aop-client.key` to Cloudflare ("Upload a Hostname
   Client Certificate") and enable it for `klinikmu.id` ("Enable or Disable a Hostname for Client Authentication"),
   https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/set-up/per-hostname/; SSL/TLS mode Full
   (strict). Then `install -D -m 0644 klinikmu-aop-ca.pem /data/coolify/proxy/aop/klinikmu-aop-ca.pem` (a certificate, no key).
   A missing or unreadable CA file refuses every booking handshake (drilled), never accepts any client.
4. **Vendor allowlist**: the template with the vendor office and owner addresses, checked with `check-dynamic.sh`, saved as
   `/data/coolify/proxy/dynamic/klinikmu-vendor-allow.yaml`. Decision: no permissive default. Missing, or present with an empty
   list, `vendor.klinikmu.com` answers 421 to everyone and the clinic hosts are unaffected (drilled); invalid YAML is the
   directory-wide case above. Recovery when the owner's address changes: replace that file (checked) from the Coolify dashboard,
   over SSH, or from Biznet Gio's web console if SSH is also limited to the old address; Traefik reloads it within seconds, no
   restart or redeploy. The console's own allowlist (DEC-141, `vendor:allow-address`) is separate and still applies.
5. **Edge rules**: `traefik/klinikmu-edge.yaml` unchanged, checked with `check-dynamic.sh`, saved as
   `/data/coolify/proxy/dynamic/klinikmu-edge.yaml`, after steps 2–4 (its TLS option and certificate name those files).
   **From that moment every router on this proxy that names no TLS option refuses clients without our certificate** (the option `default`): the staging
   stack, whose routers Coolify makes from its Domains, and the Coolify dashboard if it is opened through this proxy. Move staging off the host or
   accept that it is off, and try another way to the dashboard, before this step. The test day of a new clinic and the owner's walk
   need staging, so do them before this step or give staging a server of its own (owner decision).
   Re-fetch https://www.cloudflare.com/ips-v4 and `/ips-v6` before each release; `tests/platform/production-edge.test.ts` fails once
   the snapshot date in the file is 120 days old.
6. Deploy the application, then from outside the server: `curl -sI https://app.klinikmu.com/api/health` (200),
   `curl -sI http://app.klinikmu.com/` (301), `curl -sI https://vendor.klinikmu.com/` from a non-listed address (403),
   `curl -sI --resolve klinikmu.id:443:<server IP> https://klinikmu.id/` (handshake refused), `curl -skI https://<server IP>/`
   (handshake refused), `curl -sI -H 'Host: x.invalid' http://<server IP>/` (404), and `https://klinikmu.id/` through Cloudflare (404 with
   `x-host-policy: refused`: the application refuses the booking host's bare root by design, so this header proves the request
   reached it; once a clinic site is published, `https://klinikmu.id/<slug>` answers 308 to `https://<slug>.klinikmu.id/`), and (required) `openssl s_client -connect <server IP>:443 -servername app.klinikmu.com </dev/null | openssl x509 -noout -issuer`
   and the same for `vendor.klinikmu.com` name Let's Encrypt (step 2: a covering file certificate makes ACME skip them).
7. **The site (`SITE_HOST`, optional, HYG-AUDIT-100)**, only when the owner opens it; until then leave `SITE_HOST` unset. The site's
   quota trusts `cf-connecting-ip`, so all of this comes before the variable: the name is proxied in Cloudflare (Full (strict)); a
   Cloudflare Origin CA certificate for **that one name** (no wildcard: one covering `*.klinikmu.com` would make ACME skip `app.` and
   `vendor.`, step 2) saved as `/data/coolify/proxy/origin/klinikmu-site.pem` and `.key` (0600), then re-save `klinikmu-edge.yaml` so
   Traefik loads it; the AOP client certificate enabled for that hostname too (step 3; `booking-aop` requires it); the name added to
   the Turnstile widget. In Coolify turn the application's **Escape special characters in labels?** off (on by default; it would keep
   `${SITE_HOST…}` in the router's rule as literal text, and the site would answer nothing; no other label holds a `$`), set
   `SITE_HOST` (runtime) and redeploy. Then from outside: `docker inspect` of `app` shows the real name in
   `traefik.http.routers.klinikmu-site.rule`, `https://<SITE_HOST>/` through Cloudflare answers 200, and
   `curl -sI --resolve <SITE_HOST>:443:<server IP> https://<SITE_HOST>/` is refused in the handshake.
8. **Clinics' addresses** (`spec/08-DOMAIN-ROUTING.md`, Runbook, in the documentation repository: the order, the check and the undo of each step; every step is the owner's). Before the first
   deployment that carries them: proxied DNS records `*` and `asal` to the server and `CNAME cname` to `asal.klinikmu.id`; the AOP client
   certificate of step 3 uploaded a second time as the **zone-level** certificate and switched on (Cloudflare applies it to the names step 3 does not
   list, custom hostnames included); `klinikmu.id` added to the Turnstile widget. Then from outside: `https://x1.klinikmu.id/` through Cloudflare answers
   404 with `x-host-policy: refused`, `curl -skI --resolve x1.klinikmu.id:443:<server IP> https://x1.klinikmu.id/` is refused in the handshake, and
   `https://klinikmu.id/<slug>` leads to the clinic's subdomain. Own domains stay off (`SITE_DOMAIN_ADAPTER` unset = `off`) until runbook steps 9 to 14 are proven with a
   domain of the owner; then `manual`. A release from before this step answers 404 on every clinic address: roll forward, not back.

Rollback: a Coolify rollback or redeploy of a commit from before these labels (HYG-AUDIT-79) runs `app` without routers while the
Domains stay empty: every host answers 404 until a commit with the labels is deployed again.

Re-check after every Coolify upgrade, proxy reset or "Reset configuration to default", and in the first week after go-live:
`docker inspect -f '{{json .NetworkSettings.Networks}}' coolify-proxy` still lists `klinikmu-edge` (a regenerated proxy configuration
drops it, and then requests to every host fail at the proxy); the proxy command still carries `--core.strictTLSOptions=true` and no `trustedIPs`;
`dynamic/default_redirect_503.yaml` is still absent; the external checks of step 6 still pass; and the proxy log shows no
"error while building configuration".

Certificates: app. and vendor. use Let's Encrypt HTTP-01 on port 80 (keep 80 open); `klinikmu.id` uses the Origin CA certificate
(step 2). IPv6: publish AAAA records for app./vendor. only if the proxy's Docker network has IPv6; otherwise Docker forwards IPv6
clients from its gateway address, which the vendor allowlist refuses and the rate limit lumps into one bucket. Coolify's proxy runs
Traefik's default version check (an outbound call to Traefik Labs); `--global.checknewversion=false` turns it off if wanted.

Drill (no Coolify, no external call): `heavy-run --lock clinic-dashboard-env -- deploy/production/traefik/edge-drill.sh` runs
`traefik:v3.7.20` (the production proxy's version; `TRAEFIK_IMAGE=` overrides) with Coolify's static settings plus `--core.strictTLSOptions=true` against the unchanged file and labels, including
the invalid-file, missing-file, missing-certificate and TLS-conflict cases and `check-dynamic.sh`;
`tests/platform/production-edge.test.ts` checks that every label references a defined middleware or TLS option.

## Maintenance page (not switched on)

`deploy/production/maintenance/maintenance.html` is one file without requests, scripts or a product name, for the time the application does not answer.
The application cannot serve it itself. Switching it on is a host step for the owner's go-live list: a small static file service that answers every
path with this file, status 503, `Retry-After: 120` and `Cache-Control: no-store`, behind a router on the app, booking, vendor and site hosts with the
lowest priority (Traefik drops the application's own routers when its container is gone, so this one then answers). Not drilled yet. A planned
maintenance while the application runs is announced in the console (Gangguan & Pengumuman); it then shows above the sign-in form too.

## One-time host preparation (root)

```sh
docker network create klinikmu-production
docker network create klinikmu-edge   # proxy <-> app only ("Edge")
# KEK (ARCH-7, H-06): app and worker run as uid 1000. Offline escrow copy with the owner; never a Coolify variable.
install -d -m 0750 -o root -g 1000 /data/klinikmu/production
umask 077; printf '1:%s\ncurrent=1\n' "$(openssl rand -base64 32)" > /data/klinikmu/production/kek
chown 1000:1000 /data/klinikmu/production/kek && chmod 0400 /data/klinikmu/production/kek
# pgBackRest repo2 (off-server bucket, deploy/object-storage.md template): postgres in the image is uid 999.
install -d -m 0750 -o 999 -g 999 /data/klinikmu/production/pgbackrest
# write /data/klinikmu/production/pgbackrest/repo2.conf from the template ([global] repo2-* lines, S3 key and cipher pass), then:
chown 999:999 /data/klinikmu/production/pgbackrest/repo2.conf && chmod 0400 /data/klinikmu/production/pgbackrest/repo2.conf
```

The repo2 cipher pass goes into the owner's escrow with the KEK: without it the off-server backups cannot be restored.

Container log rotation: the compose files cap our own containers at 100 MB each (`max-size: "20m"`, `max-file: "5"`), while
containers that are not ours (Coolify, its proxy) take the default of the host. Check after the first deployment and after every
Coolify upgrade:

```sh
docker inspect -f '{{.Name}} {{json .HostConfig.LogConfig}}' $(docker ps -q)
```

Every line must show a `max-size` (if Coolify drops our `logging` line, the same check shows it). If a foreign container has no
`max-size`, the default in `/etc/docker/daemon.json` needs one; that restarts Docker and is the owner's decision.

## Variables

Database resource: `DB_OWNER_PASSWORD` (`openssl rand -hex 32`) and `PGBACKREST_REPO1_CIPHER_PASS` (`openssl rand -base64 48`,
kept in escrow), both required. Optional: `DB_MAX_CONNECTIONS` (unset = 120) and `DB_SHARED_BUFFERS` (unset = 256MB), which go with
`APP_POOL_MAX` of the application resource (unset = 20): at least 2 x (`APP_POOL_MAX` + 31) + 10 connections. A server of 4 GB: `APP_POOL_MAX`
10 and `DB_MAX_CONNECTIONS` 100; 8 GB: the defaults, `DB_SHARED_BUFFERS` up to 768MB (a quarter of the container's limit). A change of
the two database values needs a restart of the database (a short stop), planned by the owner.

Every database password goes unescaped into a `postgres://` URL, so it uses only `A-Z a-z 0-9 _ -`: generate it with
`openssl rand -hex 32` (base64 contains `/`, which breaks the URL; `roles.sh` refuses such a login password).

Application resource, required (`${NAME:?}`: the deployment fails without them):

- `DB_OWNER_PASSWORD` (the same value as on the database resource; used only by `migrate`), `APP_DB_PASSWORD`,
  `AUTH_DB_PASSWORD`, `VENDOR_DB_PASSWORD`, `OPERATOR_DB_PASSWORD`, `EXECUTOR_DB_PASSWORD` (`openssl rand -hex 32` each;
  `roles.sh` sets them on every deploy). `EXECUTOR_DATABASE_URL` (the `clinic_executor_login` the worker's lifecycle executor and
  Impor Pasien stage/apply use) is built from `EXECUTOR_DB_PASSWORD` in `compose.yaml` (HYG-AUDIT-77); do not set it in Coolify. The same holds for `OPERATOR_DATABASE_URL` (the data page of a support
  session, `/vendor/sesi/[id]`), built from `OPERATOR_DB_PASSWORD`; without it that page says it is not set up.
- `APP_RELEASE_DIGEST`: the full commit hash of the release (40 lower-case hex characters). Coolify documents a predefined
  `SOURCE_COMMIT` that a variable may refer to: set `APP_RELEASE_DIGEST` to `$SOURCE_COMMIT` once and it follows every
  deployment. Not tried on our server yet: the first line of `storage:confirm` shows the value that arrived; if it is not the
  commit, type the hash by hand before each deployment.
- `RESIDENCY_<KIND>_{PROVIDER,REGION,COUNTRY}` for `DATABASE`, `OBJECT_STORAGE`, `BACKUPS`, `LOGS`, `ERROR_TRACKING`: the truthful
  location of each (ARCH-9, ARCH-10). No defaults here, unlike staging: a production value must be a statement, not a fallback.

Generated by Coolify: `SERVICE_BASE64_64_{AUTH,AFTERCARE,IMPORT,PIXEL,BOOKING,SITEPROBE}`. Optional, as on staging: `TURNSTILE_SECRET_KEY`
and `TURNSTILE_SITE_KEY` (set both before opening public booking; the server accepts only a token solved on the host it is sent to, so
Cloudflare's test secret keys, which always answer `example.com`, are refused), `SITE_HOST` ("Edge" step 7), `SITE_DOMAIN_ADAPTER` ("Edge" step 8; unset = no own domains),
`TURNSTILE_SITE_KEY_<n>` and `TURNSTILE_SECRET_KEY_<n>` (a further widget for own domains; add them to `compose.yaml` with the first one), `OBJECT_STORE_*` (the Biznet clinical
bucket, all six or none, `deploy/object-storage.md`), `HEALTH_PROBE_TOKEN`, `ALERT_*`, `OPS_*`
(`OPS_BACKUP_MAX_AGE_HOURS` defaults to 26 here, OBS-4).

The app refuses to serve (every request 500, the health check included; its log names the variable, never the value) when one of the five signing
secrets, a database address, `KEK_FILE` or `TRUSTED_IP_HEADER` is missing, a secret is short, repeated or a demo value, `APP_URL` or `VENDOR_URL` is
not https, or `ALLOW_INSECURE_APP_URL` is set (`src/lib/production-config.ts`).

`migrate` checks the database's environment marker before it migrates: a stack whose `DEPLOY_ENV` differs from the marker stops
with nothing migrated (a staging stack pointed at the production database, drilled). On a fresh database it migrates, then
`roles.sh` writes `platform_environment = production` (DEC-125).

## Backups (H-07, DR-1, OBS-4)

`backup.sh` (in the database image) runs pgBackRest, then records an off-server (repo2) backup with `ops_record_backup`, so
`/api/health/backup` reports its age; a failed backup records nothing and the probe degrades after 26 h. WAL goes to both
repositories; repo1 (the local volume) gets a weekly full only so its WAL expires (pgBackRest expires WAL per repository, behind
that repository's backups), and it is never recorded. Coolify › database resource › Scheduled Tasks, container `postgres`
(frequencies use the server's timezone):

| Name | Command | Frequency | Timeout (s) |
|---|---|---|---|
| `backup-full` | `backup.sh full` | `0 1 * * 0` (Sunday 01:00) | 14400 |
| `backup-diff` | `backup.sh diff` | `0 1 * * 1-6` | 3600 |
| `backup-local` | `backup.sh full 1` | `0 1 * * 3` (Wednesday, apart from the repo2 full) | 14400 |

A diff is not recorded while the newest full on repo2 is older than 8 days, so a weekly full that keeps failing turns the probe
stale within a day instead of hiding behind daily diffs. Until `OBJECT_STORE_*` is set, clinical media live in PostgreSQL and a
full grows with them: raise the full's timeout if a run nears it.

First deploy order: database resource → application resource (its `migrate` creates `ops_record_backup`; `backup.sh` refuses to
run a recorded backup before that) → backups (`backup-full`, then `backup-local`, once each with **Execute Now**; WAL archiving
fails until the stanza exists, the first full supplies `RELEASE.md` `Backup-Proof`, and then run the restore drill against the
bucket, owner gate 2) → first KlinikMu account ("First KlinikMu account (once)" below) → Profil Perusahaan with all company fields
and the five storage places (`Lokasi Data`) → `storage:confirm` ("After every release: confirm the storage location" below) →
papers (`RELEASE.md` owner gates 4, 8 and 13) → first clinic.
Coolify's own database backups stay off (pgBackRest only, ARCH-6). Set `archive-push-queue-max` in `repo2.conf` (template and
trade-off in `deploy/object-storage.md`) and alert on disk use above 80 %: WAL waits on the database disk while the bucket is down.

The database image is built on the server from `ops/pgbackrest` with exact apt pins (a known ceiling): when the PostgreSQL apt
repository drops a pinned version, a database redeploy fails to build while the running container keeps working. Bump the pin
(and re-run the restore drill), or move to a CI-built image referenced by digest, before that happens.

## Commands on the server (owner role)

Prepare the shell once for every command in this section:

```sh
# bash on the server, as root. Prints no password. Close this shell when you are done.
APP=<uuid of the application resource>; DB=<uuid of the database resource>
APPC=$(docker ps --format '{{.Names}}' | grep "^app-$APP")       # exactly one name each; wait if a deployment still runs
DBC=$(docker ps --format '{{.Names}}' | grep "^postgres-$DB")
IMG=$(docker inspect -f '{{.Config.Image}}' "$APPC")
P=$(docker exec "$DBC" printenv POSTGRES_PASSWORD)
DATABASE_URL="postgres://clinic_owner:$P@klinikmu-db:5432/clinic_dashboard"; export DATABASE_URL; unset P
```

Each command starts a container of its own instead of `docker exec` in `app` so the owner password never enters the running
application.

### After every release: confirm the storage location

```sh
docker run --rm --network klinikmu-production -e DATABASE_URL \
  --env-file <(docker exec "$APPC" printenv | grep -E '^(DEPLOY_ENV|APP_RELEASE_DIGEST|RESIDENCY_[A-Z_]+)=') \
  --entrypoint node "$IMG" /app/migrate/worker/db/storage-confirm.js
```

The values come from the running `app` container, so what is confirmed is what runs. Run it after every release, after a change
of a `RESIDENCY_*` value, after every change of Lokasi Data in the console, and after a rollback. Until it has run, all clinics
are refused when they register a patient or change a patient's data, take, confirm or receive a DP for an online booking, or import;
patients cannot send anything from their own page or answer a survey. Visits, cashier and stock go on. Release outside opening
hours and run it as soon as the deployment is healthy. When something is wrong, the command changes nothing and says what to fix.
After a rollback, `APP_RELEASE_DIGEST` in Coolify may still name the newer release. Its confirmation goes on only when that release was
confirmed before the rollback; otherwise everything above stays refused until the command has run. So always run it after a rollback,
note in `BUILD-LOG.md` when the first line names the newer release, and correct the variable with the next deployment.

### First KlinikMu account (once)

```sh
docker run --rm -it --network klinikmu-production -e DATABASE_URL -w /app/migrate --entrypoint node "$IMG" \
  --disable-warning=MODULE_TYPELESS_PACKAGE_JSON src/db/vendor-bootstrap.ts --email <email> --nama "<full name>"
```

Type the password twice at the hidden prompt (at least 15 characters); a second run is refused. Then sign in at
`https://vendor.klinikmu.com/vendor/masuk` from an address of the vendor allowlist ("Edge" step 4) and set up the authenticator.
Next, invite in Konsol Pengelola › Tim a second Pemilik Platform with an authenticator, and ensure that one of the two, or a third
person, has the role Keuangan: the first Owner of a clinic can only be invited by two people, and go-live stays closed without
them. Three Pemilik Platform are better: if one loses the phone, two others are needed for recovery (`DEC-233`).

### Emergency console address

```sh
docker run --rm --network klinikmu-production -e DATABASE_URL -w /app/migrate --entrypoint node "$IMG" \
  --disable-warning=MODULE_TYPELESS_PACKAGE_JSON src/db/vendor-allow-address.ts <ip>/32 --operator "<full name>" --reason "<why>"
```

For the rules and logging behaviour, see `deploy/staging/README.md` ("Emergency: add a console address").

### Stuck event receipts

Same container form with `src/db/receipt-retry.ts` (`<consumer>` to list, or `<consumer> <receipt id>... --operator "<full name>" --reason "<why>"`); rules in `OBSERVABILITY.md` (`worker-stalled`).

## Rollback

`scripts/release-rollback.mjs` against the **application** resource (`COOLIFY_APP_UUID` = the application, never the database).
The database is never rolled back by a script (RELEASE.md, "Rollback procedure"). The previous image's `migrate` runs first on the
newer database: it applies nothing, reverts nothing and re-sets the login roles' passwords (HYG-AUDIT-113).
