// T-002: a fresh database migrates, and the schema honours 05 §3.1:
// UNIQUE(tenant_id, id) on every tenant table, composite tenant FKs between
// tenant tables, ON DELETE RESTRICT on every business FK.
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setTimeout as sleep } from "node:timers/promises";
import { LOCAL_DATABASE_URL, MIGRATION_LOCK_KEY, MIGRATIONS_FOLDER, MigrationDriftError, runMigrations } from "../../src/db/migrate";
import { contractViolations } from "./contract";
import { migrationsUpTo } from "./migrations-up-to";
import { createTestDatabase, dropTestDatabase, testClient } from "../rls/harness";
import { CLOCK_OFFSET } from "../rls/moved-clock";

// Tests create a throwaway database on TEST_DATABASE_URL's server. Only loopback hosts
// are accepted outside CI so a developer shell pointed at a shared server is refused.
const adminUrl = process.env.TEST_DATABASE_URL ?? LOCAL_DATABASE_URL;
const adminHost = new URL(adminUrl).hostname;
if (!process.env.CI && !["127.0.0.1", "localhost", "::1", "[::1]"].includes(adminHost)) {
  throw new Error(`refusing to create test databases on non-loopback host ${adminHost}`);
}
const dbName = `t002_${randomUUID().replaceAll("-", "")}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let admin: pg.Client;
let db: pg.Client;

beforeAll(async () => {
  admin = testClient({ connectionString: adminUrl });
  await admin.connect();
  await createTestDatabase(admin, dbName);
  await runMigrations(testUrl);
  db = testClient({ connectionString: testUrl });
  await db.connect();
});

afterAll(async () => {
  await db?.end();
  if (admin) await dropTestDatabase(admin, dbName);
  await admin?.end();
});

async function rows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return (await db.query(text, values)).rows as T[];
}

describe("fresh database migration", () => {
  it("creates the foundation tables", async () => {
    const names = (
      await rows<{ t: string }>(
        `select tablename as t from pg_tables where schemaname = 'public' order by 1`,
      )
    ).map((r) => r.t);
    expect(names).toEqual(expect.arrayContaining(["branches", "tenants", "tenants_registry"]));
  });

  it("two concurrent runners on a fresh database both succeed", async () => {
    const name = `${dbName}_c`;
    await createTestDatabase(admin, name);
    try {
      const u = new URL(testUrl);
      u.pathname = `/${name}`;
      await expect(
        Promise.all([runMigrations(u.toString()), runMigrations(u.toString())]),
      ).resolves.toEqual([undefined, undefined]);
    } finally {
      await dropTestDatabase(admin, name);
    }
  }, 60_000); // two full runs of every migration; CI runs the restore drill beside this suite

  it("a runner waits for the migration lock longer than the 5 s DDL lock timeout", async () => {
    const name = `${dbName}_w`;
    await createTestDatabase(admin, name);
    const u = new URL(testUrl);
    u.pathname = `/${name}`;
    const holder = testClient({ connectionString: u.toString() });
    await holder.connect();
    try {
      await holder.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
      const run = runMigrations(u.toString());
      const settled = await Promise.race([run.then(() => "done", () => "failed"), sleep(6_500).then(() => "waiting")]);
      expect(settled).toBe("waiting");
      await holder.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]);
      await expect(run).resolves.toBeUndefined();
    } finally {
      await holder.end();
      await dropTestDatabase(admin, name);
    }
  }, 60_000);

  it("refuses to run when an applied migration was edited (drift)", async () => {
    const [row] = (await db.query(`select id, hash from drizzle.__drizzle_migrations order by id limit 1`)).rows;
    await db.query(`update drizzle.__drizzle_migrations set hash = 'edited' where id = $1`, [row.id]);
    try {
      await expect(runMigrations(testUrl)).rejects.toBeInstanceOf(MigrationDriftError);
    } finally {
      await db.query(`update drizzle.__drizzle_migrations set hash = $2 where id = $1`, [row.id, row.hash]);
    }
    await expect(runMigrations(testUrl)).resolves.toBeUndefined();
  });

  it("refuses an unapplied migration older than the newest applied one", async () => {
    const [first] = (await db.query(`select id, hash, created_at from drizzle.__drizzle_migrations order by created_at limit 1`)).rows;
    await db.query(`delete from drizzle.__drizzle_migrations where id = $1`, [first.id]);
    try {
      await expect(runMigrations(testUrl)).rejects.toThrow("would be skipped");
    } finally {
      await db.query(`insert into drizzle.__drizzle_migrations (id, hash, created_at) values ($1, $2, $3)`, [first.id, first.hash, first.created_at]);
    }
  });

  it("refuses an applied migration that has no file", async () => {
    await db.query(`insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', 1)`);
    try {
      await expect(runMigrations(testUrl)).rejects.toThrow("has no file");
    } finally {
      await db.query(`delete from drizzle.__drizzle_migrations where created_at = 1`);
    }
  });

  // HYG-AUDIT-113 (DEL-4): an application-only rollback redeploys the previous image, whose migrate step runs on the newer database.
  describe("a rollback: an older image's migrate on a database a newer release migrated", () => {
    const tags = (JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
    const applied = () => rows<{ hash: string }>(`select hash, created_at from drizzle.__drizzle_migrations order by created_at`);

    it("passes, applies nothing and leaves the migration record as it was, one and three releases back", async () => {
      const before = await applied();
      expect(before).toHaveLength(tags.length);
      for (const back of [1, 3]) {
        const folder = migrationsUpTo(tags[tags.length - 1 - back]);
        try {
          await expect(runMigrations(testUrl, { folder }), `${back} back`).resolves.toBeUndefined();
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
        expect(await applied()).toEqual(before);
      }
    });

    it("still refuses there an edited migration, and an applied one missing below the image's newest file", async () => {
      const folder = migrationsUpTo(tags[tags.length - 2]);
      const [row] = (await db.query(`select id, hash from drizzle.__drizzle_migrations order by created_at limit 1`)).rows;
      try {
        await db.query(`update drizzle.__drizzle_migrations set hash = 'edited' where id = $1`, [row.id]);
        await expect(runMigrations(testUrl, { folder })).rejects.toThrow("was edited");
        await db.query(`update drizzle.__drizzle_migrations set hash = $2 where id = $1`, [row.id, row.hash]);
        await db.query(`insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', 1)`);
        await expect(runMigrations(testUrl, { folder })).rejects.toThrow("has no file");
      } finally {
        await db.query(`delete from drizzle.__drizzle_migrations where created_at = 1`);
        await db.query(`update drizzle.__drizzle_migrations set hash = $2 where id = $1`, [row.id, row.hash]);
        rmSync(folder, { recursive: true, force: true });
      }
    });
  });

  // One transaction for all files needed about 13,000 lock entries on a fresh database (0643); a default PostgreSQL server holds about 12,800.
  it("commits each file by itself: a failing file is undone whole, the files before it stay, and the next run goes on there", async () => {
    const name = `${dbName}_f`;
    const u = new URL(testUrl);
    u.pathname = `/${name}`;
    const folder = migrationsUpTo("0001_foundation");
    const file = (n: number) => join(folder, `990${n}_x.sql`);
    const journalFile = join(folder, "meta/_journal.json");
    const journal = JSON.parse(readFileSync(journalFile, "utf8")) as { entries: { idx: number; when: number; tag: string }[] };
    const last = journal.entries[journal.entries.length - 1];
    for (const n of [1, 2]) journal.entries.push({ ...last, idx: last.idx + n, when: last.when + n, tag: `990${n}_x` });
    writeFileSync(journalFile, JSON.stringify(journal));
    writeFileSync(file(1), "CREATE TABLE public.step_one (id int);");
    writeFileSync(file(2), "CREATE TABLE public.step_two (id int);--> statement-breakpoint\nSELECT 1/0;");
    await createTestDatabase(admin, name);
    const c = testClient({ connectionString: u.toString() });
    await c.connect();
    const state = async () =>
      (await c.query(`select to_regclass('public.step_one') is not null as one, to_regclass('public.step_two') is not null as two,
                             (select count(*)::int from drizzle.__drizzle_migrations) as n`)).rows[0];
    try {
      await expect(runMigrations(u.toString(), { folder })).rejects.toThrow("SELECT 1/0");
      expect(await state()).toEqual({ one: true, two: false, n: journal.entries.length - 1 });
      writeFileSync(file(2), "CREATE TABLE public.step_two (id int);");
      await runMigrations(u.toString(), { folder });
      expect(await state()).toEqual({ one: true, two: true, n: journal.entries.length });
    } finally {
      await c.end();
      await dropTestDatabase(admin, name);
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("refuses pending files that are out of order before it applies any of them", async () => {
    const folder = migrationsUpTo("0001_foundation");
    const journalFile = join(folder, "meta/_journal.json");
    const journal = JSON.parse(readFileSync(journalFile, "utf8")) as { entries: { idx: number; when: number; tag: string }[] };
    [journal.entries[0].when, journal.entries[1].when] = [journal.entries[1].when, journal.entries[0].when];
    writeFileSync(journalFile, JSON.stringify(journal));
    const name = `${dbName}_o`;
    const u = new URL(testUrl);
    u.pathname = `/${name}`;
    await createTestDatabase(admin, name);
    const c = testClient({ connectionString: u.toString() });
    await c.connect();
    try {
      await expect(runMigrations(u.toString(), { folder })).rejects.toBeInstanceOf(MigrationDriftError);
      expect((await c.query(`select count(*)::int as n from drizzle.__drizzle_migrations`)).rows[0].n).toBe(0);
    } finally {
      await c.end();
      await dropTestDatabase(admin, name);
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("tries a file again when the running application holds its table past the lock timeout, and no other error", async () => {
    const folder = migrationsUpTo("0001_foundation");
    const journalFile = join(folder, "meta/_journal.json");
    const journal = JSON.parse(readFileSync(journalFile, "utf8")) as { entries: { idx: number; when: number; tag: string }[] };
    const last = journal.entries[journal.entries.length - 1];
    const name = `${dbName}_r`;
    const u = new URL(testUrl);
    u.pathname = `/${name}`;
    await createTestDatabase(admin, name);
    const app = testClient({ connectionString: u.toString() });
    await app.connect();
    try {
      await runMigrations(u.toString(), { folder });
      journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 1, tag: "9901_x" });
      writeFileSync(journalFile, JSON.stringify(journal));
      writeFileSync(join(folder, "9901_x.sql"), "CREATE TABLE public.step_one (id int);--> statement-breakpoint\nALTER TABLE public.branches ADD COLUMN step_two int;");
      await app.query("begin");
      await app.query("select count(*) from public.branches"); // an open read keeps ALTER TABLE out
      const run = runMigrations(u.toString(), { folder });
      const settled = await Promise.race([run.then(() => "done", () => "failed"), sleep(6_000).then(() => "waiting")]);
      expect(settled).toBe("waiting"); // the first try ended at 5 s (55P03)
      await app.query("commit");
      await expect(run).resolves.toBeUndefined();
      const [{ n }] = (await app.query(`select count(*)::int as n from drizzle.__drizzle_migrations`)).rows;
      expect(n).toBe(journal.entries.length); // recorded once, though it ran twice
    } finally {
      await app.end();
      await dropTestDatabase(admin, name);
      rmSync(folder, { recursive: true, force: true });
    }
  }, 60_000);

  it("re-running migrations is a no-op", async () => {
    await expect(runMigrations(testUrl)).resolves.toBeUndefined();
  });
});

describe("05 §3.1 constraint contract", () => {
  it("the migrated schema has no violations", async () => {
    expect(await contractViolations(db)).toEqual([]);
  });

  // Each fixture is created inside a rolled-back transaction to prove the checker
  // catches the defect it claims to catch.
  async function violationsWith(ddl: string): Promise<string[]> {
    await db.query("begin");
    try {
      await db.query(ddl);
      return await contractViolations(db);
    } finally {
      await db.query("rollback");
    }
  }

  it("flags a table without tenant_id that is not a platform table", async () => {
    // A fixture name no task will create (T-044: "appointments" was the example here until it became real;
    // the fifth collision of this kind, so fixtures are named fixture_*).
    expect(await violationsWith(`create table fixture_unclassified (id uuid primary key)`)).toEqual([
      "public.fixture_unclassified: unclassified table without tenant_id",
    ]);
  });

  it("flags tables outside the public schema too", async () => {
    expect(
      await violationsWith(`create schema extra; create table extra.notes (id uuid primary key)`),
    ).toEqual(["extra.notes: unclassified table without tenant_id"]);
  });

  it("flags a nullable tenant_id and a missing UNIQUE(tenant_id, id)", async () => {
    expect(
      await violationsWith(`create table fixture_invoices (id uuid primary key, tenant_id uuid)`), // a name no migration owns
    ).toEqual(["public.fixture_invoices: tenant_id is nullable", "public.fixture_invoices: missing UNIQUE(tenant_id, id)"]);
  });

  it("flags a foreign key that is not ON DELETE RESTRICT", async () => {
    // "fixture_rooms" stands for a new tenant table; the real rooms table exists since T-036.
    const v = await violationsWith(
      `create table fixture_rooms (id uuid primary key, tenant_id uuid not null, branch_id uuid not null,
         unique (tenant_id, id),
         constraint fixture_rooms_branch_fk foreign key (tenant_id, branch_id)
           references branches (tenant_id, id) on delete cascade)`,
    );
    expect(v).toEqual(["public.fixture_rooms.fixture_rooms_branch_fk: ON DELETE is not RESTRICT"]);
  });

  it("flags a single-column FK between tenant tables", async () => {
    const v = await violationsWith(
      `create table fixture_rooms (id uuid primary key, tenant_id uuid not null, branch_id uuid not null,
         unique (tenant_id, id),
         constraint fixture_rooms_branch_fk foreign key (branch_id) references branches (id) on delete restrict)`,
    );
    expect(v).toEqual(["public.fixture_rooms.fixture_rooms_branch_fk: not composite (tenant_id, id) key (branch_id->id)"]);
  });

  it("flags a composite FK that targets a key other than (tenant_id, id)", async () => {
    const v = await violationsWith(
      `create table fixture_rooms (id uuid primary key, tenant_id uuid not null, branch_code text not null,
         unique (tenant_id, id),
         constraint fixture_rooms_branch_fk foreign key (tenant_id, branch_code)
           references branches (tenant_id, code) on delete restrict)`,
    );
    expect(v).toEqual([
      "public.fixture_rooms.fixture_rooms_branch_fk: not composite (tenant_id, id) key (tenant_id->tenant_id, branch_code->code)",
    ]);
  });

  it("accepts a wider same-row key that includes (tenant_id, id)", async () => {
    const v = await violationsWith(
      `alter table branches add constraint branches_wide_key unique (tenant_id, id, code);
       create table fixture_rooms (id uuid primary key, tenant_id uuid not null, branch_id uuid not null,
         branch_code text not null, unique (tenant_id, id),
         constraint fixture_rooms_branch_fk foreign key (tenant_id, branch_id, branch_code)
           references branches (tenant_id, id, code) on delete restrict)`,
    );
    expect(v).toEqual([]);
  });

  it("flags a composite FK whose columns are mis-paired", async () => {
    const v = await violationsWith(
      `create table fixture_rooms (id uuid primary key, tenant_id uuid not null, branch_id uuid not null,
         unique (tenant_id, id),
         constraint fixture_rooms_branch_fk foreign key (tenant_id, branch_id)
           references branches (id, tenant_id) on delete restrict)`,
    );
    expect(v).toEqual([
      "public.fixture_rooms.fixture_rooms_branch_fk: not composite (tenant_id, id) key (tenant_id->id, branch_id->tenant_id)",
    ]);
  });
});

describe("foundation behaviour", () => {
  async function newTenant(): Promise<string> {
    const [r] = await rows<{ id: string }>(
      `insert into tenants_registry default values returning id`,
    );
    await db.query(
      `insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Sintetis', 'emkm')`,
      [r.id],
    );
    return r.id;
  }

  it.skipIf(CLOCK_OFFSET)("generates UUIDv7 ids carrying the current millisecond timestamp", async () => {
    const before = Date.now();
    const [r] = await rows<{ id: string }>(`select uuid_generate_v7()::text as id`);
    const after = Date.now();
    expect(r.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const ms = Number.parseInt(r.id.replaceAll("-", "").slice(0, 12), 16);
    expect(ms).toBeGreaterThanOrEqual(before - 1000); // tolerate client/server clock skew
    expect(ms).toBeLessThanOrEqual(after + 1000);
  });

  it("a tenant needs a registry row", async () => {
    await expect(
      db.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'x', 'emkm')`, [
        randomUUID(),
      ]),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("branch code is unique per tenant, not globally", async () => {
    const a = await newTenant();
    const b = await newTenant();
    const insert = (t: string) =>
      db.query(
        `insert into branches (tenant_id, code, name, timezone) values ($1, 'CAB01', 'Cabang', 'Asia/Jakarta')`,
        [t],
      );
    await insert(a);
    await insert(b);
    await expect(insert(a)).rejects.toMatchObject({ code: "23505" });
  });

  it("deleting a tenant with branches is restricted", async () => {
    const a = await newTenant();
    await db.query(
      `insert into branches (tenant_id, code, name, timezone) values ($1, 'CAB01', 'Cabang', 'Asia/Makassar')`,
      [a],
    );
    await expect(db.query(`delete from tenants where id = $1`, [a])).rejects.toMatchObject({
      code: "23503",
    });
    await expect(db.query(`delete from tenants_registry where id = $1`, [a])).rejects.toMatchObject(
      { code: "23503" },
    );
  });

  it("rejects an unknown branch timezone", async () => {
    const a = await newTenant();
    await expect(
      db.query(
        `insert into branches (tenant_id, code, name, timezone) values ($1, 'X', 'X', 'UTC')`,
        [a],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
