// The Drizzle files say what the finished database has: every mirrored table with each column, its type and whether it may be empty, and no name of a unique, check or index
// that the database does not know (a foreign key without a name of its own gets a made-up one in Drizzle). The drift tests beside this one look at single migrations; this one looks at the end of the chain.
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as schema from "../../src/db/schema";
import { createHarness, type Harness } from "../rls/harness";

let h: Harness;
beforeAll(async () => { h = await createHarness(); }, 300_000);
afterAll(async () => { await h?.close(); });

const tables = [...new Set((Object.values(schema) as unknown[]).filter((t): t is PgTable => t instanceof PgTable))].map((t) => getTableConfig(t));
const plain = (type: string) => type.replace(/^(serial|bigserial)$/, (m) => (m === "serial" ? "integer" : "bigint")).replace(/^varchar/, "character varying").replace(/^time$/, "time without time zone").replace(/ /g, "");

it("every mirrored table is the table of the finished database", async () => {
  expect(tables.length).toBeGreaterThan(300);
  const cols = new Map<string, Map<string, string>>(); const names = new Map<string, Set<string>>();
  for (const r of (await h.admin.query(`select c.relname t, a.attname n, format_type(a.atttypid, a.atttypmod) y, a.attnotnull nn from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and a.attnum > 0 and not a.attisdropped`)).rows) {
    if (!cols.has(r.t)) cols.set(r.t, new Map());
    cols.get(r.t)!.set(r.n, `${plain(r.y)}${r.nn ? " not null" : ""}`);
  }
  for (const r of (await h.admin.query(`select conrelid::regclass::text t, conname n from pg_constraint where connamespace = 'public'::regnamespace and conrelid <> 0
    union select indrelid::regclass::text, relname from pg_index join pg_class i on i.oid = indexrelid where i.relnamespace = 'public'::regnamespace`)).rows) {
    const t = r.t.replaceAll('"', ""); if (!names.has(t)) names.set(t, new Set()); names.get(t)!.add(r.n);
  }
  const wrong: string[] = [];
  for (const c of tables) {
    const db = cols.get(c.name);
    if (!db) { wrong.push(`${c.name}: no such table`); continue; }
    const mirror = new Map(c.columns.map((x) => [x.name, `${plain(x.getSQLType())}${x.notNull ? " not null" : ""}`]));
    for (const [n, v] of mirror) if (db.get(n) !== v) wrong.push(`${c.name}.${n}: file ${v}, database ${db.get(n) ?? "nothing"}`);
    for (const n of db.keys()) if (!mirror.has(n)) wrong.push(`${c.name}.${n}: only in the database`);
    for (const n of [...c.uniqueConstraints.map((u) => u.name!), ...c.checks.map((x) => x.name), ...c.indexes.map((i) => i.config.name!)])
      if (!names.get(c.name)?.has(n)) wrong.push(`${c.name}: ${n} is no unique, check or index of the database`);
  }
  expect(wrong).toEqual([]);
});
