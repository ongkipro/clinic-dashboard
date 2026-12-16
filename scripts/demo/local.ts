// HYG-AUDIT-104: the local presentation demo. Its own PostgreSQL container (postgres-faketime.Dockerfile) on 127.0.0.1, the
// HYG-DEMO-1 staging seed (scripts/demo/seed.ts, unchanged) plus the local-only presentation layer (presentation.ts) written on
// past dates under a fake clock, and the standalone build served on the four demo hosts the way scripts/ui-run.sh does (env
// allow-list, KEK file, ALLOW_INSECURE_APP_URL, mock adapters only). Synthetic, fictional data only (DEC-034, MIG-2).
// docs/demo-local.md.
//
//   node scripts/demo/local.ts seed          rebuild the demo database from scratch (history on past dates), ~15-20 min
//   node scripts/demo/local.ts serve         serve .next/standalone on the demo hosts (foreground; Ctrl-C stops it)
//   node scripts/demo/local.ts sweep [dir]   serve in the background, run scripts/demo/sweep.ts against it (a check), stop
//   node scripts/demo/local.ts code <who>    the current 6-digit TOTP code of a demo login (a role, or an email)
//   node scripts/demo/local.ts info          URLs and the login table (the shared demo password and authenticator key)
//
// Configuration: DEMO_DB (default klinikmu_demo), DEMO_STATE_DIR (default ~/.local/share/klinikmu-demo), DEMO_CREDENTIALS_FILE
// (default <state>/credentials.json), DEMO_PORT (default 3950), DEMO_PG_PORT (default 55460), DEMO_HISTORY_DAYS (default 100).
// The state directory (0700, outside every repository) keeps what the container, the seed and the server share: secrets.json
// (Better Auth secret, HMAC secrets, database login passwords), kek, pg-password (0600 each), the fake clock's offset file
// (faketime/, readable by the container) and libfaketime's library copied out of the image.
//
// The container: one name, one label, one named volume; only that exact container and volume are ever removed or recreated
// (anything else of that name without the label is refused). The superuser password reaches it as POSTGRES_PASSWORD_FILE from
// the state directory, never in argv or the environment. It restarts with Docker (`unless-stopped`) on real time.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { chmodSync, closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setDefaultResultOrder } from "node:dns";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { runMigrations } from "../../src/db/migrate.ts";
import { initOffsetFile, parseOffset } from "./clock.ts";
import { assertOutsideRepo, assertStagingDatabase, writeCredentialsFile } from "./guard.ts";
import { base32, totp } from "./totp.ts";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
// The server listens on localhost's IPv4 address (--dns-result-order=ipv4first, as scripts/ui-run.sh): probe it the same way.
setDefaultResultOrder("ipv4first");
const DB_NAME = /^[a-z][a-z0-9_]{0,40}$/;
const PROTECTED = new Set(["postgres", "template0", "template1"]);
// Must match presentation.ts LOCAL_DEMO_MARKER (kept literal here: local.ts never loads the application modules for `code`/`info`).
const LOCAL_DEMO_MARKER = "klinikmu-local-demo (HYG-AUDIT-104)";
export const CONTAINER = "klinikmu-demo-pg";
export const VOLUME = "klinikmu-demo-pgdata";
export const IMAGE = "klinikmu-demo-pg:16.15-faketime";
const LABEL = "klinikmu.demo";
const FAKETIME_LIB = "/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1";
// One login per group role the app and the seed connect as (deploy/staging/roles.sh; the operator login has no consumer here).
const LOGINS = [
  ["app", "clinic_app"],
  ["auth", "clinic_auth"],
  ["vendor", "clinic_vendor"],
  ["executor", "clinic_executor"],
] as const;
type LoginKind = (typeof LOGINS)[number][0];

export type LocalConfig = { db: string; stateDir: string; credentialsFile: string; port: number; pgPort: number; historyDays: number };
type Secrets = {
  authSecret: string;
  aftercareOtpSecret: string;
  importHmacSecret: string;
  pixelConsentSecret: string;
  publicBookingHmacSecret: string;
  passwords: Record<LoginKind, string>;
};

const intIn = (v: string | undefined, dflt: number, lo: number, hi: number, name: string) => {
  const n = Number(v || dflt);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${name} must be an integer ${lo}-${hi}`);
  return n;
};

// N3: no database URL here; `code` and `info` need only the state directory and the credentials file.
export function localConfig(env: Record<string, string | undefined> = process.env): LocalConfig {
  const db = env.DEMO_DB || "klinikmu_demo";
  // rls_<hex> is the test harness's sweep pattern (tests/rls/harness.ts): a demo database must never look like one.
  if (!DB_NAME.test(db) || PROTECTED.has(db) || db.startsWith("rls_")) throw new Error(`REFUSED: ${JSON.stringify(db)} is not a valid demo database name`);
  const port = intIn(env.DEMO_PORT, 3950, 1024, 65535, "DEMO_PORT");
  if (port === 3000) throw new Error("DEMO_PORT must not be 3000");
  const pgPort = intIn(env.DEMO_PG_PORT, 55460, 1024, 65535, "DEMO_PG_PORT");
  // At least 60: the eight dense weeks, and the brands' demo requests 54 days back (history.ts, brands.ts).
  const historyDays = intIn(env.DEMO_HISTORY_DAYS, 100, 60, 200, "DEMO_HISTORY_DAYS");
  const stateDir = resolve(env.DEMO_STATE_DIR || join(homedir(), ".local/share/klinikmu-demo"));
  // N2: the state directory (secrets, the KEK, credentials) never lives inside the repository.
  assertOutsideRepo(stateDir, ROOT);
  return { db, stateDir, credentialsFile: resolve(env.DEMO_CREDENTIALS_FILE || join(stateDir, "credentials.json")), port, pgPort, historyDays };
}

export const loginName = (cfg: LocalConfig, kind: LoginKind) => `${cfg.db}_${kind}`;
const summaryFile = (cfg: LocalConfig) => join(cfg.stateDir, "summary.json");
const clockFile = (cfg: LocalConfig) => join(cfg.stateDir, "faketime", "offset");

// postgres:// on the container's loopback port; passwords are hex or base64url, so nothing needs escaping.
function dbUrl(cfg: LocalConfig, database: string, user: string, password: string): string {
  return `postgres://${user}:${password}@127.0.0.1:${cfg.pgPort}/${database}`;
}
const adminUrl = (cfg: LocalConfig, database = "postgres") => dbUrl(cfg, database, "postgres", readPgPassword(cfg));

export function hosts(port: number) {
  return {
    app: `http://localhost:${port}`,
    vendor: `http://vendor.localhost:${port}`,
    booking: `http://booking.localhost:${port}`,
    site: `http://site.localhost:${port}`,
  };
}

// A private directory and private files of this user only: refuse anything else rather than repair it.
function assertPrivate(path: string, kind: "dir" | "file"): void {
  const st = lstatSync(path);
  const isKind = kind === "dir" ? st.isDirectory() : st.isFile();
  if (!isKind || st.isSymbolicLink() || st.uid !== process.getuid?.() || (st.mode & 0o077) !== 0) {
    throw new Error(`REFUSED: ${path} must be a ${kind} owned by you with no group or other access`);
  }
}

function writeOnce(path: string, content: string): void {
  if (existsSync(path)) return;
  const fd = openSync(path, "wx", 0o600);
  try {
    writeFileSync(fd, content);
  } finally {
    closeSync(fd);
  }
}

function readPgPassword(cfg: LocalConfig): string {
  const f = join(cfg.stateDir, "pg-password");
  if (!existsSync(f)) throw new Error(`no ${f}: run \`node scripts/demo/local.ts seed\` first`);
  assertPrivate(f, "file");
  return readFileSync(f, "utf8").trim();
}

function ensureState(cfg: LocalConfig): { secrets: Secrets; kekFile: string } {
  mkdirSync(cfg.stateDir, { recursive: true, mode: 0o700 });
  assertPrivate(cfg.stateDir, "dir");
  const secretsFile = join(cfg.stateDir, "secrets.json");
  const r = () => randomBytes(48).toString("base64");
  // Database passwords go unescaped into postgres:// URLs: hex only (as roles.sh requires).
  const pw = () => randomBytes(24).toString("hex");
  writeOnce(
    secretsFile,
    `${JSON.stringify({
      authSecret: r(),
      aftercareOtpSecret: r(),
      importHmacSecret: r(),
      pixelConsentSecret: r(),
      publicBookingHmacSecret: r(),
      passwords: Object.fromEntries(LOGINS.map(([kind]) => [kind, pw()])),
    })}\n`,
  );
  assertPrivate(secretsFile, "file");
  // The KEK encrypts patient identity numbers; src/lib/keys/kek-file.ts accepts only a 0400/0600 file of this user.
  const kekFile = join(cfg.stateDir, "kek");
  writeOnce(kekFile, `1:${randomBytes(32).toString("base64")}\ncurrent=1\n`);
  assertPrivate(kekFile, "file");
  writeOnce(join(cfg.stateDir, "pg-password"), `${randomBytes(24).toString("hex")}\n`);
  assertPrivate(join(cfg.stateDir, "pg-password"), "file");
  // The fake clock's offset: the container's postgres user reads it through a read-only bind mount (no secret in it).
  mkdirSync(join(cfg.stateDir, "faketime"), { recursive: true });
  chmodSync(join(cfg.stateDir, "faketime"), 0o755);
  return { secrets: JSON.parse(readFileSync(secretsFile, "utf8")) as Secrets, kekFile };
}

function client(url: string): pg.Client {
  const c = new pg.Client({ connectionString: url });
  c.on("error", () => {});
  return c;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The demo container.

function docker(args: string[], capture = true): { status: number | null; out: string } {
  const r = spawnSync("docker", args, { encoding: "utf8", stdio: ["ignore", capture ? "pipe" : "inherit", "pipe"] });
  return { status: r.status, out: (r.stdout ?? "").trim() };
}

function ownLabel(kind: "container" | "volume", name: string): "absent" | "ours" | "foreign" {
  const r = docker([kind, "inspect", "-f", `{{index .${kind === "container" ? "Config.Labels" : "Labels"} "${LABEL}"}}`, name]);
  if (r.status !== 0) return "absent";
  return r.out === "1" ? "ours" : "foreign";
}

// Only the exact name carrying the label: anything else of that name belongs to someone else and is refused.
function removeOwned(kind: "container" | "volume", name: string): void {
  const own = ownLabel(kind, name);
  if (own === "foreign") throw new Error(`REFUSED: a ${kind} named ${name} exists without the ${LABEL}=1 label; it is not the demo's`);
  if (own === "ours") {
    const r = docker(kind === "container" ? ["rm", "-f", name] : ["volume", "rm", name]);
    if (r.status !== 0) throw new Error(`docker could not remove the demo ${kind} ${name}`);
  }
}

// The image revision (postgres-faketime.Dockerfile's klinikmu.demo.image label): an older image is rebuilt, not trusted.
const IMAGE_REVISION = "2";
function ensureImage(): void {
  if (docker(["image", "inspect", "-f", `{{index .Config.Labels "${LABEL}.image"}}`, IMAGE]).out === IMAGE_REVISION) return;
  console.log(`building ${IMAGE} (revision ${IMAGE_REVISION})`);
  const r = docker(["build", "-t", IMAGE, "-f", join(ROOT, "scripts/demo/postgres-faketime.Dockerfile"), join(ROOT, "scripts/demo")], false);
  if (r.status !== 0) throw new Error(`docker build of ${IMAGE} failed`);
}

function portFree(port: number): Promise<boolean> {
  return new Promise((ok) => {
    const s = createServer();
    s.once("error", () => ok(false));
    s.listen(port, "127.0.0.1", () => s.close(() => ok(true)));
  });
}

// Starts the container on the existing volume: with the fake clock while seeding, on real time otherwise.
async function startContainer(cfg: LocalConfig, fake: boolean): Promise<void> {
  if (!(await portFree(cfg.pgPort))) throw new Error(`port ${cfg.pgPort} is in use: set DEMO_PG_PORT to a free port`);
  const args = [
    "run", "-d", "--name", CONTAINER, "--label", `${LABEL}=1`, "--label", `${LABEL}.clock=${fake ? "fake" : "real"}`,
    "--restart", "unless-stopped", "-p", `127.0.0.1:${cfg.pgPort}:5432`,
    "-v", `${VOLUME}:/var/lib/postgresql/data`,
    "-v", `${join(cfg.stateDir, "pg-password")}:/run/secrets/klinikmu-demo-pg-password:ro`,
    "-e", "POSTGRES_PASSWORD_FILE=/run/secrets/klinikmu-demo-pg-password",
  ];
  // The image's postgres wrapper preloads libfaketime into the server only, after the entrypoint's drop to the postgres user
  // (postgres-faketime.Dockerfile): the entrypoint itself never runs on the fake clock.
  if (fake) args.push("-v", `${join(cfg.stateDir, "faketime")}:/run/klinikmu-faketime:ro`, "-e", "KLINIKMU_FAKETIME_FILE=/run/klinikmu-faketime/offset");
  args.push(IMAGE);
  if (docker(args).status !== 0) throw new Error(`docker could not start ${CONTAINER}`);
  await waitReady(cfg);
}

// Ready when it answers on TCP (the image's first-run init listens on its socket only).
async function waitReady(cfg: LocalConfig): Promise<void> {
  for (let i = 0; i < 240; i++) {
    const c = client(adminUrl(cfg));
    try {
      await c.connect();
      await c.query("select 1");
      await c.end();
      return;
    } catch {
      await c.end().catch(() => {});
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error(`${CONTAINER} did not accept connections within 120 s (docker logs ${CONTAINER})`);
}

// A running demo container on real time (after a reboot Docker restarts it; a stopped one is started again).
async function ensureServing(cfg: LocalConfig): Promise<void> {
  if (ownLabel("container", CONTAINER) !== "ours") throw new Error(`no demo database container: run \`node scripts/demo/local.ts seed\` first`);
  const clock = docker(["inspect", "-f", `{{index .Config.Labels "${LABEL}.clock"}}`, CONTAINER]).out;
  if (clock !== "real") throw new Error("the demo database is still on the seed's fake clock: the last seed was interrupted; run seed again");
  if (docker(["inspect", "-f", "{{.State.Running}}", CONTAINER]).out !== "true" && docker(["start", CONTAINER]).status !== 0) {
    throw new Error(`docker could not start ${CONTAINER}`);
  }
  await waitReady(cfg);
  const c = client(adminUrl(cfg, cfg.db));
  try {
    await c.connect();
    await assertStagingDatabase(c);
  } catch (e) {
    // N7: a database without its staging marker is one an interrupted seed left half made.
    throw new Error(`${(e as Error).message}\nThe demo database is incomplete (an interrupted seed): run \`node scripts/demo/local.ts seed\` again.`);
  } finally {
    await c.end().catch(() => {});
  }
}

// The database clock against real time shifted by `offsetSeconds` (the fake clock's offset, or 0): within 60 s.
async function assertClock(cfg: LocalConfig, offsetSeconds: number, problem: string): Promise<void> {
  const c = client(adminUrl(cfg));
  await c.connect();
  try {
    const at = (await c.query<{ t: Date }>("select clock_timestamp() as t")).rows[0].t;
    const expected = new Date(Date.now() + offsetSeconds * 1000);
    const skew = at.getTime() - expected.getTime();
    if (Math.abs(skew) > 60_000) throw new Error(`${problem}: its clock is ${Math.round(skew / 1000)} s off ${expected.toISOString()}`);
  } finally {
    await c.end();
  }
}

// deploy/staging/roles.sh for this database: each login LOGIN only, a member of exactly one group, CONNECT granted.
async function ensureLogins(owner: pg.Client, cfg: LocalConfig, secrets: Secrets): Promise<void> {
  await owner.query("begin");
  try {
    for (const [kind, group] of LOGINS) {
      const login = loginName(cfg, kind);
      const exists = (await owner.query("select 1 from pg_roles where rolname = $1", [login])).rowCount === 1;
      const lit = (await owner.query<{ l: string }>("select quote_literal($1) as l", [secrets.passwords[kind]])).rows[0].l;
      await owner.query(`${exists ? "ALTER" : "CREATE"} ROLE ${login} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${lit}`);
      await owner.query(`GRANT ${group} TO ${login}`);
      await owner.query(`GRANT CONNECT ON DATABASE ${cfg.db} TO ${login}`);
    }
    await owner.query("commit");
  } catch (e) {
    await owner.query("rollback").catch(() => {});
    throw e;
  }
}

// A fresh database on the fresh volume: created, marked as the local demo (COMMENT ON DATABASE, presentation.ts's guard),
// migrated, marked staging as roles.sh does, the logins made.
async function createDatabase(cfg: LocalConfig, secrets: Secrets): Promise<void> {
  const admin = client(adminUrl(cfg));
  await admin.connect();
  try {
    await admin.query(`create database ${cfg.db}`);
    const lit = (await admin.query<{ l: string }>("select quote_literal($1) as l", [LOCAL_DEMO_MARKER])).rows[0].l;
    await admin.query(`comment on database ${cfg.db} is ${lit}`);
  } finally {
    await admin.end();
  }
  await runMigrations(adminUrl(cfg, cfg.db));
  const owner = client(adminUrl(cfg, cfg.db));
  await owner.connect();
  try {
    await owner.query(
      `insert into public.platform_environment (id, deploy_env, set_at) values (1, 'staging', clock_timestamp()) on conflict (id) do nothing`,
    );
    await assertStagingDatabase(owner);
    await ensureLogins(owner, cfg, secrets);
  } finally {
    await owner.end();
  }
}

// Owner decision (2026-12-15), the local demo only (never seed.ts: review B1): after seeding, one password for every demo login
// and one authenticator key for every TOTP-enrolled one, made per seed run (the repository is public: no fixed values) and kept
// in the 0600 credentials file, which `info` prints. Better Auth 1.7 reads a stored TOTP secret `base32:<key>` (two-factor
// plugin, decryptTOTPSecret) and hashes with its own hashPassword. Every stored TOTP key is decrypt-checked against the
// credentials file first, so only the logins this seed made, on this database, change.
const EASY = "abcdefghijkmnpqrstuvwxyz23456789"; // no l, o, 0 or 1
type StoredAccount = Account & { password: string; totpUri?: string | null };
type CredentialsFile = { accounts: StoredAccount[]; shared?: { password: string; totpKey: string } } & Record<string, unknown>;

async function shareCredentials(cfg: LocalConfig, secrets: Secrets): Promise<void> {
  const { hashPassword, verifyPassword, symmetricDecrypt, symmetricEncrypt } = await import("better-auth/crypto");
  const file = JSON.parse(readFileSync(cfg.credentialsFile, "utf8")) as CredentialsFile;
  const password = Array.from({ length: 16 }, () => EASY[randomInt(EASY.length)]).join(""); // PASSWORD_MIN is 15
  const totpKey = base32(randomBytes(10)); // 80 bits, 16 characters
  const hash = await hashPassword(password);
  if (!(await verifyPassword({ hash, password }))) throw new Error("shared credentials: the password hash does not verify");
  const rows: { email: string; accountId: string; twoFactorId: string | null }[] = [];
  const c = client(adminUrl(cfg, cfg.db));
  await c.connect();
  try {
    for (const a of file.accounts) {
      const r = await c.query<{ ac: string; tf: string | null; secret: string | null }>(
        `select ac.id as ac, tf.id as tf, tf.secret from public.auth_user u
           join public.auth_account ac on ac.user_id = u.id and ac.provider_id = 'credential'
           left join public.auth_two_factor tf on tf.user_id = u.id
          where u.email = $1`,
        [a.email],
      );
      if (r.rowCount !== 1) throw new Error(`shared credentials: ${a.email} has ${r.rowCount} credential rows, expected 1`);
      const row = r.rows[0];
      if (Boolean(row.tf) !== Boolean(a.totpSecret)) throw new Error(`shared credentials: ${a.email}'s TOTP enrolment differs from the credentials file`);
      if (row.tf) {
        const plain = await symmetricDecrypt({ key: secrets.authSecret, data: row.secret! });
        if (base32(new TextEncoder().encode(plain)) !== a.totpSecret!.toUpperCase().replace(/[^A-Z2-7]/g, "")) {
          throw new Error(`shared credentials: ${a.email}'s stored TOTP key does not match the credentials file`);
        }
      }
      rows.push({ email: a.email, accountId: row.ac, twoFactorId: row.tf });
    }
    await c.query("begin");
    for (const row of rows) {
      const p = await c.query(`update public.auth_account set password = $1, updated_at = now() where id = $2`, [hash, row.accountId]);
      const t = row.twoFactorId
        ? await c.query(`update public.auth_two_factor set secret = $1, failed_verification_count = 0, locked_until = null where id = $2`, [
            await symmetricEncrypt({ key: secrets.authSecret, data: `base32:${totpKey}` }),
            row.twoFactorId,
          ])
        : { rowCount: 1 };
      if (p.rowCount !== 1 || t.rowCount !== 1) throw new Error(`shared credentials: ${row.email} was not updated exactly once`);
    }
    await c.query("commit");
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
  for (const a of file.accounts) {
    a.password = password;
    if (a.totpSecret) {
      a.totpSecret = totpKey;
      if (a.totpUri) a.totpUri = a.totpUri.replace(/secret=[^&]*/, `secret=${totpKey}`);
    }
  }
  file.shared = { password, totpKey };
  writeCredentialsFile(cfg.credentialsFile, file, { repoRoot: ROOT });
  console.log(`shared demo credentials set on ${rows.length} logins (${rows.filter((r) => r.twoFactorId).length} with TOTP); \`local.ts info\` lists them`);
}

const baseEnv = () => {
  const out: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin" };
  for (const v of ["HOME", "LANG", "LC_ALL", "TMPDIR"]) if (process.env[v]) out[v] = process.env[v]!;
  return out;
};

// Runs a command with exactly `env`; returns its standard output when `capture` (still echoed).
function run(cmd: string, args: string[], env: Record<string, string>, capture = false): string {
  // An explicit environment, nothing inherited (Next's ProcessEnv typing wants NODE_ENV, which these commands must not get).
  const r = spawnSync(cmd, args, { cwd: ROOT, env: env as NodeJS.ProcessEnv, stdio: ["inherit", capture ? "pipe" : "inherit", "inherit"], encoding: "utf8", maxBuffer: 64 << 20 });
  if (capture && r.stdout) process.stdout.write(r.stdout);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (exit ${r.status ?? r.signal})`);
  return r.stdout ?? "";
}

function dbEnv(cfg: LocalConfig, secrets: Secrets) {
  const as = (kind: LoginKind) => dbUrl(cfg, cfg.db, loginName(cfg, kind), secrets.passwords[kind]);
  return { APP_DATABASE_URL: as("app"), AUTH_DATABASE_URL: as("auth"), VENDOR_DATABASE_URL: as("vendor"), EXECUTOR_DATABASE_URL: as("executor") };
}

const wibYmd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

async function seed(cfg: LocalConfig): Promise<void> {
  const started = Date.now();
  const { secrets, kekFile } = ensureState(cfg);
  // The today phase is stamped at a business hour of today, never in the future (presentation.ts todayStamp).
  const nowWib = new Date();
  if (nowWib < new Date(`${wibYmd(nowWib)}T08:00:00+07:00`)) throw new Error("seed after 08:00 WIB: the today layer needs a business hour of today (after 21:00 it is stamped 20:30)");
  ensureImage();
  // History starts DEMO_HISTORY_DAYS ago at 08:00 WIB: the base seed runs there, so its "today" is the first history day. The
  // offset is written before the postmaster starts, so the database clock only ever moves forward.
  const t0 = new Date(`${new Date(Date.parse(`${wibYmd(nowWib)}T00:00:00Z`) - cfg.historyDays * 86_400_000).toISOString().slice(0, 10)}T08:00:00+07:00`);
  initOffsetFile(clockFile(cfg), Math.floor((t0.getTime() - Date.now()) / 1000));
  removeOwned("container", CONTAINER);
  removeOwned("volume", VOLUME);
  if (docker(["volume", "create", "--label", `${LABEL}=1`, VOLUME]).status !== 0) throw new Error(`docker could not create ${VOLUME}`);
  await startContainer(cfg, true);
  await assertClock(cfg, parseOffset(readFileSync(clockFile(cfg), "utf8")), "the demo database did not start on the demo clock");
  // The seed processes preload the same libfaketime (MT), copied out of the image; LD_PRELOAD only in their explicit env.
  const lib = join(cfg.stateDir, "libfaketimeMT.so.1");
  rmSync(lib, { force: true });
  if (docker(["cp", `${CONTAINER}:${FAKETIME_LIB}`, lib]).status !== 0) throw new Error("could not copy libfaketime out of the image");
  await createDatabase(cfg, secrets);
  const h = hosts(cfg.port);
  // An explicit environment: nothing of the caller's (provider keys, object store, webhooks, Turnstile) reaches the seed.
  const seedEnv = () => ({
    ...baseEnv(),
    ...dbEnv(cfg, secrets),
    DEPLOY_ENV: "staging",
    DATABASE_URL: adminUrl(cfg, cfg.db),
    DEMO_DB: cfg.db,
    DEMO_CREDENTIALS_FILE: cfg.credentialsFile,
    APP_URL: h.app,
    VENDOR_URL: h.vendor,
    BETTER_AUTH_SECRET: secrets.authSecret,
    DEMO_VENDOR_ALLOWLIST_CIDR: "127.0.0.1/32",
    KEK_FILE: kekFile,
    PUBLIC_BOOKING_HMAC_SECRET: secrets.publicBookingHmacSecret,
    LD_PRELOAD: lib,
    FAKETIME_TIMESTAMP_FILE: clockFile(cfg),
    FAKETIME_NO_CACHE: "1",
    DONT_FAKE_MONOTONIC: "1",
    DEMO_FAKETIME_FILE: clockFile(cfg),
    DEMO_REAL_EPOCH_MS: String(Date.now()),
  });
  // `pnpm demo:seed`'s own command, run directly (pnpm itself never runs under the fake clock).
  const node = [process.execPath, "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "./scripts/demo/register-ts.mjs"];
  const base = run(node[0], [...node.slice(1), "scripts/demo/seed.ts"], seedEnv(), true);
  const layer = run(node[0], [...node.slice(1), "scripts/demo/presentation.ts", "history", "today"], seedEnv(), true);
  // The one-line summaries (counts, no secret) for `info` and the sweep.
  const pick = (out: string, event: string) => out.split("\n").find((l) => l.includes(`"event":"${event}"`)) ?? "{}";
  const summary = { ...JSON.parse(pick(base, "staging_demo_seeded")), presentation: JSON.parse(pick(layer, "presentation_layer_applied")), seedSeconds: 0 };
  // Back to real time on the same volume: serving and reboots never run on the fake clock.
  removeOwned("container", CONTAINER);
  await startContainer(cfg, false);
  await assertClock(cfg, 0, "the demo database is not back on real time");
  // Owner decision (2026-12-15, local demo only): one password and one authenticator key for every demo login.
  await shareCredentials(cfg, secrets);
  summary.seedSeconds = Math.round((Date.now() - started) / 1000);
  summary.publicSiteSlug = "klinik-estetika-nusantara";
  writeFileSync(summaryFile(cfg), `${JSON.stringify(summary)}\n`, { mode: 0o600 });
  console.log(`seeded in ${summary.seedSeconds} s; the demo database runs on real time now (${CONTAINER}, 127.0.0.1:${cfg.pgPort})`);
}

// scripts/ui-run.sh's server: the standalone build from an allow-list environment, the four hosts on *.localhost, DEPLOY_ENV=local
// (every provider is its mock adapter; the database half of the marker stays staging, both non-production).
export function serverEnv(cfg: LocalConfig, secrets: Secrets, kekFile: string): Record<string, string> {
  const h = hosts(cfg.port);
  return {
    ...baseEnv(),
    ...dbEnv(cfg, secrets),
    NODE_ENV: "production",
    PORT: String(cfg.port),
    // localhost, not 127.0.0.1: the SITE_HOST rewrite needs it (scripts/ui-run.sh, src/lib/hosts.ts siteHostnameError).
    HOSTNAME: "localhost",
    NEXT_TELEMETRY_DISABLED: "1",
    ALLOW_INSECURE_APP_URL: "1",
    TRUSTED_IP_HEADER: "x-real-ip",
    KEK_FILE: kekFile,
    AFTERCARE_OTP_SECRET: secrets.aftercareOtpSecret,
    IMPORT_HMAC_SECRET: secrets.importHmacSecret,
    PIXEL_CONSENT_SECRET: secrets.pixelConsentSecret,
    PUBLIC_BOOKING_HMAC_SECRET: secrets.publicBookingHmacSecret,
    APP_HOST: new URL(h.app).host,
    BOOKING_HOST: new URL(h.booking).host,
    VENDOR_HOST: new URL(h.vendor).host,
    SITE_HOST: new URL(h.site).host,
    APP_URL: h.app,
    VENDOR_URL: h.vendor,
    DEPLOY_ENV: "local",
    BETTER_AUTH_SECRET: secrets.authSecret,
  };
}

// N7: an exit code or a terminating signal both mean the server is gone.
const stopped = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

async function startServer(cfg: LocalConfig, logFile?: string): Promise<ChildProcess> {
  const { secrets, kekFile } = ensureState(cfg);
  const standalone = join(ROOT, ".next/standalone");
  if (!existsSync(join(standalone, "server.js"))) {
    throw new Error("no standalone build: run `heavy-run --lock clinic-dashboard-env -- pnpm run build` first");
  }
  if (!(await portFree(cfg.port))) throw new Error(`port ${cfg.port} is in use: set DEMO_PORT to a free port`);
  await ensureServing(cfg);
  // The standalone output has no static assets or public/: refresh them so a rebuild never serves stale chunks (ui-run.sh).
  rmSync(join(standalone, ".next/static"), { recursive: true, force: true });
  cpSync(join(ROOT, ".next/static"), join(standalone, ".next/static"), { recursive: true });
  rmSync(join(standalone, "public"), { recursive: true, force: true });
  if (existsSync(join(ROOT, "public"))) cpSync(join(ROOT, "public"), join(standalone, "public"), { recursive: true });
  const out = logFile ? openSync(logFile, "a", 0o600) : "inherit";
  const child = spawn(process.execPath, ["--dns-result-order=ipv4first", "server.js"], {
    cwd: standalone,
    env: serverEnv(cfg, secrets, kekFile) as NodeJS.ProcessEnv,
    stdio: ["ignore", out, out],
  });
  const h = hosts(cfg.port);
  for (let i = 0; i < 240; i++) {
    if (stopped(child)) throw new Error(`the server stopped at start (${child.exitCode ?? child.signalCode})`);
    const ok = await fetch(`${h.app}/masuk`).then((r) => r.ok, () => false);
    if (ok) return child;
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill("SIGTERM");
  throw new Error("the server did not answer /masuk within 120 s");
}

// TERM, then KILL after 5 s (scripts/ui-run.sh); a server that already stopped is left alone.
async function stopServer(child: ChildProcess): Promise<void> {
  if (stopped(child)) return;
  const exited = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  const killer = setTimeout(() => child.kill("SIGKILL"), 5_000);
  await exited;
  clearTimeout(killer);
}

type Account = { role: string; email: string; displayName: string; totpSecret: string | null; branches: string[]; tenant?: string };
function credentials(cfg: LocalConfig): CredentialsFile {
  if (!existsSync(cfg.credentialsFile)) throw new Error(`no credentials file at ${cfg.credentialsFile}: run \`node scripts/demo/local.ts seed\``);
  assertPrivate(cfg.credentialsFile, "file");
  return JSON.parse(readFileSync(cfg.credentialsFile, "utf8")) as CredentialsFile;
}
const accounts = (cfg: LocalConfig): StoredAccount[] => credentials(cfg).accounts;
const isVendorRole = (role: string) => role === "platform_owner" || role.startsWith("vendor_");

function info(cfg: LocalConfig): void {
  const h = hosts(cfg.port);
  const slug = existsSync(summaryFile(cfg))
    ? ((JSON.parse(readFileSync(summaryFile(cfg), "utf8")) as { publicSiteSlug?: string }).publicSiteSlug ?? "<slug>")
    : "<slug>";
  console.log(`Klinik (staf):        ${h.app}/masuk`);
  console.log(`Konsol vendor:        ${h.vendor}/vendor/masuk`);
  console.log(`Situs publik klinik:  ${h.booking}/${slug}  ·  ${h.booking}/${slug}/booking`);
  console.log(`Situs KlinikMu:       ${h.site}/  ·  ${h.site}/ajukan-demo`);
  const file = credentials(cfg);
  console.log(`Credentials (0600):   ${cfg.credentialsFile}`);
  if (file.shared) {
    console.log(`Password (semua akun): ${file.shared.password}`);
    console.log(`Kunci authenticator:   ${file.shared.totpKey}  (TOTP 6 digit, 30 detik; atau \`local.ts code <peran|email>\`)`);
  }
  console.log("");
  const rows = file.accounts.map((a) => [
    a.tenant ? `${a.role} (${a.tenant})` : a.role,
    a.email,
    a.password,
    a.totpSecret ? "ya" : "tidak",
    isVendorRole(a.role) ? `${h.vendor}/vendor/masuk` : `${h.app}/masuk`,
  ]);
  const head = ["Peran", "Email", "Password", "2FA", "Login"];
  const width = head.map((x, i) => Math.max(x.length, ...rows.map((r) => r[i].length)));
  for (const r of [head, ...rows]) console.log(`  ${r.map((x, i) => (i === r.length - 1 ? x : x.padEnd(width[i]))).join("  ")}`);
}

// A role names the main clinic's or the vendor's login; a brand owner is named by email.
function code(cfg: LocalConfig, who: string | undefined): void {
  const all = accounts(cfg);
  const a = all.find((x) => x.email === who) ?? all.find((x) => x.role === who && !x.tenant);
  if (!a) throw new Error(`no demo login for ${JSON.stringify(who)} (a role such as owner, or an email)`);
  if (!a.totpSecret) throw new Error(`${a.email} has no TOTP (its role does not need one)`);
  const left = 30 - Math.floor((Date.now() / 1000) % 30);
  console.log(`${totp(a.totpSecret)}  (${a.email}, valid ${left} s more)`);
}

async function main(): Promise<void> {
  const [cmd, arg] = process.argv.slice(2);
  const cfg = localConfig();
  if (cmd === "seed") return seed(cfg);
  if (cmd === "info") return info(cfg);
  if (cmd === "code") return code(cfg, arg);
  if (cmd === "serve") {
    const child = await startServer(cfg);
    info(cfg);
    console.log("Serving; Ctrl-C stops the server (the demo database keeps running).");
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => child.kill("SIGTERM"));
    await new Promise((r) => child.once("exit", r));
    return;
  }
  if (cmd === "sweep") {
    const out = resolve(arg || join(cfg.stateDir, "sweep"));
    mkdirSync(out, { recursive: true });
    const child = await startServer(cfg, join(out, "server.log"));
    try {
      const h = hosts(cfg.port);
      run(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "scripts/demo/sweep.ts", out], {
        ...baseEnv(),
        PLAYWRIGHT_CORE: process.env.PLAYWRIGHT_CORE ?? "",
        DEMO_CREDENTIALS_FILE: cfg.credentialsFile,
        DEMO_SUMMARY_FILE: summaryFile(cfg),
        APP_BASE: h.app,
        VENDOR_BASE: h.vendor,
        BOOKING_BASE: h.booking,
        SITE_BASE: h.site,
        ...(process.env.SWEEP_ROLES ? { SWEEP_ROLES: process.env.SWEEP_ROLES } : {}),
      });
    } finally {
      await stopServer(child);
    }
    return;
  }
  console.error("usage: node scripts/demo/local.ts seed | serve | sweep [dir] | code <role|email> | info");
  process.exitCode = 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main().catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
