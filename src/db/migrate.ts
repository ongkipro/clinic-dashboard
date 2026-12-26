// Migration runner: `pnpm db:migrate`. Node runs this file with built-in type stripping,
// so it imports nothing local.
//
// - Direct PostgreSQL connection only: MIG-1 timeouts are sent as startup options,
//   which connection poolers may reject.
// - Every pending file is applied and recorded in a transaction of its own. A failing file is undone whole, the files
//   before it stay, and the next run goes on there: expand-only.test.ts proves that every step is a schema the previous
//   image runs on. One transaction for all files (drizzle's own migrator) needed about 13,000 lock entries for a fresh
//   database at 0643, more than a default PostgreSQL server holds (53200), and kept every table locked to the end.
// - A session advisory lock on the same single connection serialises concurrent runners.
// - Applied migrations are immutable: Drizzle only compares timestamps, so an edited
//   migration would silently leave existing databases on the old SQL. The runner
//   refuses to continue when an applied migration's hash differs from the file.
// - Rollback (DEL-4, HYG-AUDIT-113): the previous image's migrate step runs on a database that a newer release already
//   migrated. Applied migrations newer than every file in this image are therefore accepted, counted in the log and left
//   alone; nothing is applied. They are expand-only (tests/db/expand-only.test.ts), so the older image runs on them.
// - DATABASE_URL is configuration (ARCH-9). Only an explicit non-production run may fall
//   back to the local Compose database.
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";

export const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../drizzle", import.meta.url));
export const MIGRATION_LOCK_KEY = 7_202_611_020; // arbitrary, stable advisory-lock key for migrations
export const LOCAL_DATABASE_URL =
  "postgres://clinic:clinic_local_only@127.0.0.1:5432/clinic_dashboard";

export class MigrationDriftError extends Error {}

// The previous release still serves while this runs: a file can meet its transactions in a deadlock or wait past lock_timeout.
const LOCK_CONFLICT = ["40P01", "55P03"];
const FILE_ATTEMPTS = 10;

// drizzle's own migrator with one commit per file: the same schema, table and record, so databases migrated by it go on here.
async function applyPending(client: pg.Client, folder: string): Promise<void> {
  const db = drizzle(client);
  const files = readMigrationFiles({ migrationsFolder: folder });
  await client.query(`create schema if not exists drizzle`);
  await client.query(`create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`);
  const last = await client.query<{ at: string }>(`select coalesce(max(created_at), 0) as at from drizzle.__drizzle_migrations`);
  const pending = files.filter((f) => f.folderMillis > Number(last.rows[0].at));
  // Checked before the first commit: a file older than the one before it could never be applied after a run that stopped between them.
  pending.forEach((m, i) => {
    if (i > 0 && m.folderMillis <= pending[i - 1].folderMillis) {
      throw new MigrationDriftError(`migration ${m.folderMillis} is not newer than the one before it in drizzle/meta/_journal.json; regenerate it`);
    }
  });
  for (const m of pending) {
    for (let attempt = 1; ; attempt++) {
      try {
        await db.transaction(async (tx) => {
          for (const statement of m.sql) await tx.execute(sql.raw(statement));
          await tx.execute(sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${m.hash}, ${m.folderMillis})`);
        });
        break;
      } catch (e) {
        const code = ((e as Error).cause as { code?: string } | undefined)?.code ?? "";
        if (!LOCK_CONFLICT.includes(code) || attempt === FILE_ATTEMPTS) throw e;
        console.log(`migrate: ${code} against the running application, file ${m.folderMillis} undone and tried again (${attempt + 1} of ${FILE_ATTEMPTS})`);
        await sleep(attempt * 200);
      }
    }
  }
}

// Returns how many applied migrations are newer than this image (0 except on a rollback).
async function assertNoDrift(client: pg.Client, folder: string): Promise<number> {
  const exists = await client.query(`select to_regclass('drizzle.__drizzle_migrations') as t`);
  if (!exists.rows[0].t) return 0;
  const applied = await client.query<{ hash: string; created_at: string }>(
    `select hash, created_at from drizzle.__drizzle_migrations order by created_at`,
  );
  const files = new Map<string, string>();
  for (const m of readMigrationFiles({ migrationsFolder: folder })) {
    const key = String(m.folderMillis);
    if (files.has(key)) {
      throw new MigrationDriftError(
        `duplicate migration timestamp ${key} in drizzle/meta/_journal.json; regenerate the newer migration`,
      );
    }
    files.set(key, m.hash);
  }
  // Drizzle runs only files newer than the newest applied one, so an unapplied file with
  // an older timestamp (e.g. merged from another branch) would be skipped silently.
  const newest = applied.rows.reduce((m, r) => Math.max(m, Number(r.created_at)), 0);
  const appliedAt = new Set(applied.rows.map((r) => String(r.created_at)));
  for (const at of files.keys()) {
    if (!appliedAt.has(at) && Number(at) < newest) {
      throw new MigrationDriftError(
        `migration ${at} is older than the newest applied migration and would be skipped; regenerate it`,
      );
    }
  }
  const newestFile = Math.max(...[...files.keys()].map(Number)); // no file at all: -Infinity, refused below
  let ahead = 0;
  for (const row of applied.rows) {
    const hash = files.get(String(row.created_at));
    if (hash === undefined && files.size > 0 && Number(row.created_at) > newestFile) {
      ahead++;
      continue;
    }
    if (hash === undefined) {
      throw new MigrationDriftError(`applied migration ${row.created_at} has no file in drizzle/`);
    }
    if (hash !== row.hash) {
      throw new MigrationDriftError(
        `applied migration ${row.created_at} was edited after it ran; add a new migration instead`,
      );
    }
  }
  return ahead;
}

// `folder`: the migrations to apply (default drizzle/). Tests pass a truncated copy to migrate a
// database to an earlier point (HYG-008a drift check). `verifyClient`: optional pre-DDL guard
// invoked on the exact physical pg.Client before any lock or migration query runs.
export async function runMigrations(
  url: string,
  opts: { folder?: string; verifyClient?: (client: pg.Client) => Promise<void> } = {},
): Promise<void> {
  const folder = opts.folder ?? MIGRATIONS_FOLDER;
  const client = new pg.Client({
    connectionString: url,
    options: "-c lock_timeout=5s -c statement_timeout=30s",
  });
  await client.connect();
  try {
    if (opts.verifyClient) await opts.verifyClient(client);
    // lock_timeout also applies to advisory locks: wait for a concurrent runner (a long
    // migration on a slow server) without that limit, then restore the DDL limits.
    await client.query("set lock_timeout = 0");
    await client.query("set statement_timeout = '15min'");
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    await client.query("reset lock_timeout");
    await client.query("reset statement_timeout");
    const ahead = await assertNoDrift(client, folder);
    if (ahead > 0) {
      console.log(`migrate: rollback: the database is ${ahead} migration(s) ahead of this image; nothing to apply, nothing reverted`);
    }
    await applyPending(client, folder);
  } finally {
    await client.end(); // ends the session, releasing the advisory lock
  }
}

export function resolveDatabaseUrl(env: NodeJS.ProcessEnv): string {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (env.NODE_ENV !== "production" && env.DB_LOCAL === "1") return LOCAL_DATABASE_URL;
  throw new Error("DATABASE_URL is required (set DB_LOCAL=1 to use the local Compose database)");
}

if (import.meta.main) {
  await runMigrations(resolveDatabaseUrl(process.env));
  console.log("migrations applied");
}
