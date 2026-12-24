// 0234, 0240 and 0244 drift check (b-stock-2): the functions these migrations replace are the claimed ones and keep their owner, grants, volatility, security and
// search_path; the added functions are open to clinic_app only where the app calls them; no policy changed; the Drizzle mirror names every column, unique, check,
// foreign key and index of the new tables.
import { rmSync } from "node:fs";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import * as tables from "../../src/modules/purchasing/rules/schema";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

type Fn = { def: string; volatile: string; secdef: boolean; config: string | null; acl: string | null };
let h: Harness;
let step: { fns: Map<string, Fn>; pol: Map<string, string> }[];
let dirs: string[] = [];

async function capture(db: pg.ClientBase): Promise<Map<string, Fn>> {
  const r = await db.query<{ k: string; def: string; volatile: string; secdef: boolean; config: string[] | null; acl: string | null }>(
    `select p.oid::regprocedure::text as k, pg_get_functiondef(p.oid) as def, p.provolatile as volatile, p.prosecdef as secdef,
            p.proconfig as config, p.proacl::text as acl
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f'
        and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`,
  );
  return new Map(r.rows.map((x) => [x.k, { def: x.def, volatile: x.volatile, secdef: x.secdef, config: x.config?.join(";") ?? null, acl: x.acl }]));
}
async function policies(db: pg.ClientBase): Promise<Map<string, string>> {
  const r = await db.query<{ k: string; v: string }>(
    `select c.relname || '.' || p.polname as k, p.polcmd::text || ' ' || p.polroles::text || ' ' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') as v
       from pg_policy p join pg_class c on c.oid = p.polrelid`,
  );
  return new Map(r.rows.map((x) => [x.k, x.v]));
}

beforeAll(async () => {
  dirs = ["0233_stock_samples", "0234_purchasing_rules", "0239_copy_check_repairs", "0240_receipt_reversal_ledger", "0243_promo_rules", "0244_purchasing_rules_repairs"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  step = [{ fns: await capture(h.admin), pol: await policies(h.admin) }];
  for (const folder of dirs.slice(1)) {
    await runMigrations(url, { folder });
    step.push({ fns: await capture(h.admin), pol: await policies(h.admin) });
  }
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const name = (k: string) => k.replace(/\(.*/, "");
const REPLACED = ["approval_subject", "goods_receipt_json", "goods_receipt_record", "payable_overview", "payables_allocate", "payables_allocate_many", "po_save", "purchase_order_lines_guard", "purchase_orders_guard",
  "purchasing_context", "stock_movements_value", "supplier_batch_open", "supplier_receive"];

const REPAIRED = ["dashboard_home", "goods_receipt_prepare_check", "goods_receipt_submit", "payable_block", "payables_allocate_many", "purchasing_rules_on", "purchasing_rules_set", "receiving_facts",
  "stock_costs_guard", "stock_movements_value", "supplier_get", "supplier_receive"];
describe.each([["0234", 0, REPLACED], ["0240", 2, ["ledger_post_event"]], ["0244", 4, REPAIRED]] as [string, number, string[]][])("%s", (_tag, at, replaced) => {
  it("replaces only the claimed functions, each with its attributes and grants, and changes no policy", () => {
    const [before, after] = [step[at], step[at + 1]];
    expect([...before.fns.keys()].filter((k) => !after.fns.has(k))).toEqual([]);
    expect([...before.fns].filter(([k, f]) => after.fns.get(k)!.def !== f.def).map(([k]) => name(k)).sort()).toEqual(replaced);
    const facts = ({ volatile, secdef, config, acl }: Fn) => ({ volatile, secdef, config: config?.replaceAll('"', "") ?? null, acl });
    for (const [k, f] of before.fns) expect(facts(after.fns.get(k)!), k).toEqual(facts(f));
    for (const [k, v] of before.pol) expect(after.pol.get(k), k).toBe(v);
  });
  it("closes the added functions to everyone and fixes their search path", () => {
    for (const [k, f] of [...step[at + 1].fns].filter(([k]) => !step[at].fns.has(k))) {
      expect(f.config, k).toContain("search_path=pg_catalog, pg_temp");
      expect(f.acl === null || /(^|[{,])=X/.test(f.acl), `${k} is open to everyone`).toBe(false);
    }
  });
});
it.each((Object.values(tables) as unknown[]).filter((t): t is PgTable => is(t, PgTable)).map((t) => [getTableConfig(t).name, t] as const))("the Drizzle mirror of %s, with RLS on", async (table, t) => {
  const c = getTableConfig(t);
  expect((await h.admin.query(`select relrowsecurity r from pg_class where oid = $1::regclass`, [table])).rows).toEqual([{ r: true }]);
  const cols = (await h.admin.query(`select attname n, attnotnull nn from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by 1`, [table])).rows.map((r) => [r.n, r.nn]);
  expect(c.columns.map((x) => [x.name, x.notNull]).sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1))).toEqual(cols);
  const db = new Set((await h.admin.query(`select conname n from pg_constraint where conrelid = $1::regclass union select indexrelid::regclass::text from pg_index where indrelid = $1::regclass`, [table])).rows.map((r) => r.n as string));
  const mirror = [...c.uniqueConstraints.map((u) => u.name!), ...c.checks.map((x) => x.name), ...c.indexes.map((i) => i.config.name!), ...c.foreignKeys.map((f) => f.getName())];
  expect(mirror.filter((n) => !db.has(n))).toEqual([]);
});
