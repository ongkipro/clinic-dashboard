// A row that the database refuses must not reach a log: PostgreSQL puts the whole row, a patient's name and birth date with it, into the error's
// `detail` and values into `where` and the message. withoutRow (src/db/rls/context.ts) takes them out before any caller sees the error; the database
// containers do the same for the server's own log (log_error_verbosity, tests/platform/production-compose.test.ts).
import { inspect } from "node:util";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, withoutRow, withTenantContext } from "../../src/db/rls/context";
import { openAppPool, withoutRows } from "../../src/db/rls/pool";
import { createHarness, type Harness, testPool } from "./harness";

const NAME = "Sari Contoh Rahasia";
const BORN = "1991-02-03";
const TENANT = "00000000-0000-7000-8000-0000000000aa";
let h: Harness;
let app: pg.Pool;
let plain: pg.Pool;
beforeAll(async () => {
  h = await createHarness();
  // Made for this test: a table with a check, a unique key and a date, filled inside a function like the commands of the application.
  await h.admin.query(`create table refused_row (name text primary key, born date not null, visits int check (visits > 0));
    create function refused_row_add(p_name text, p_born text, p_visits int) returns void language plpgsql security definer set search_path = pg_catalog, public as $f$
      begin insert into refused_row values (p_name, p_born::date, p_visits); end $f$;
    revoke all on function refused_row_add(text, text, int) from public;
    grant execute on function refused_row_add(text, text, int) to clinic_app;`);
  const url = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: url, max: 1 });
  plain = testPool({ connectionString: url, max: 1 });
});
afterAll(async () => {
  await Promise.all([app?.end(), plain?.end()]);
  await h?.close();
});

const refused = async (run: () => Promise<unknown>) => {
  const e = await run().then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(Error);
  return e as Error & { code: string; constraint?: string; detail?: string };
};
/** Everything console.error, JSON or a framework could write of it. */
const written = (e: Error) => inspect(e, { showHidden: true, depth: 6 }) + JSON.stringify(e) + e.stack;
const ADD = `select refused_row_add($1, $2, $3)`;

describe("a refused row", () => {
  it("is really in the error of an unguarded pool, or this file proves nothing", async () => {
    const e = await refused(() => plain.query(ADD, [NAME, BORN, 0]));
    expect(written(e)).toContain(NAME);
    expect(written(e)).toContain(BORN);
  });

  it.each([
    ["check", [NAME, BORN, 0], "23514"],
    ["empty field", [NAME, null, 1], "23502"],
    ["wrong date", [NAME, `${NAME} ${BORN}`, 1], "22007"],
  ])("%s: no value of the row in the error, from the pool, a client and a tenant context", async (_, values, code) => {
    const client = async () => {
      const c = await app.connect();
      try {
        return await c.query(ADD, values);
      } finally {
        c.release();
      }
    };
    const ctx = { tenantId: TENANT, allowedBranchIds: "*" as const, roles: ["owner"] };
    for (const run of [
      () => app.query(ADD, values),
      client,
      () => withTenantContext(app, ctx, (db) => db.query(ADD, values)),
      () => withTenantContext(plain, ctx, (db) => db.query(ADD, values)), // a pool opened by hand
    ]) {
      const e = await refused(run);
      expect(e.code).toBe(code);
      expect(written(e)).not.toMatch(/Sari|Rahasia|1991/);
    }
  });

  it("a double key keeps the name of the constraint, which the code reads", async () => {
    await app.query(ADD, [NAME, BORN, 1]);
    const e = await refused(() => app.query(ADD, [NAME, BORN, 1]));
    expect(e).toMatchObject({ code: "23505", constraint: "refused_row_pkey", detail: undefined });
    expect(written(e)).not.toMatch(/Sari|1991/);
  });

  it("a refusal of our own keeps its reason and detail", () => {
    const own = Object.assign(new Error("ERR_INVALID_INPUT: qty_must_be_positive"), { code: "P0001", detail: "row 3" });
    withoutRow(own);
    expect(own).toMatchObject({ message: "ERR_INVALID_INPUT: qty_must_be_positive", detail: "row 3" });
    for (const x of [null, undefined, "text", new Error("plain")]) expect(() => withoutRow(x)).not.toThrow();
  });

  it("a pool opened by hand is guarded by withoutRows", async () => {
    const pool = withoutRows(testPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 1 }));
    try {
      expect(written(await refused(() => pool.query(ADD, ["Lain Orang", BORN, 0])))).not.toMatch(/Lain Orang|1991/);
    } finally {
      await pool.end();
    }
  });
});
