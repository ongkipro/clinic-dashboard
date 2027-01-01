// 0273, 0282 and 0677 drift check (c-led-2, P13, its repairs and the choice of a drawer): the functions it replaces are the claimed ones and keep their owner, grants, volatility, security and search_path; the
// added functions are closed to everyone; no policy of an earlier table changed; the Drizzle mirror names every column, unique, check, foreign key and
// index of the new tables.
import { rmSync } from "node:fs";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import * as cash from "../../src/modules/accounting/cash/schema";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";
import { type Fn } from "./catalog";

let h: Harness;
let step: { fns: Map<string, Fn>; pol: Map<string, string> }[];
let dirs: string[] = [];
async function capture(db: pg.ClientBase) {
  const f = await db.query<{ k: string; def: string; volatile: string; secdef: boolean; config: string | null; acl: string | null }>(
    `select p.oid::regprocedure::text as k, pg_get_functiondef(p.oid) as def, p.provolatile as volatile, p.prosecdef as secdef, array_to_string(p.proconfig, ';') as config, p.proacl::text as acl
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`);
  const p = await db.query<{ k: string; v: string }>(`select c.relname || '.' || p.polname as k, p.polcmd::text || ' ' || p.polroles::text || ' ' || coalesce(pg_get_expr(p.polqual, p.polrelid), '')
      || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') as v from pg_policy p join pg_class c on c.oid = p.polrelid`);
  return { fns: new Map(f.rows.map((x) => [x.k, x])), pol: new Map(p.rows.map((x) => [x.k, x.v])) };
}
beforeAll(async () => {
  dirs = ["0272_deposit_outcomes_repairs", "0273_cash_drawer_petty_bank", "0281_control_record_repairs", "0282_cash_drawer_repairs", "0676_doctor_in_the_room", "0677_drawer_choice"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  step = [await capture(h.admin)];
  for (const folder of dirs.slice(1)) {
    await runMigrations(url, { folder });
    step.push(await capture(h.admin));
  }
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const P273 = ["approval_subject", "cash_shift_expected", "cash_shift_for", "cash_shift_open", "cash_shift_submit", "cash_shifts_guard", "ledger_map_version", "ledger_post_event", "ledger_rule_commission",
  "ledger_rule_expense", "ledger_rule_since", "ledger_rule_supplier_payment", "ledger_seed_accounts", "subledger_movements"];
const P282 = ["cash_float_waiting", "cash_move_add", "cash_move_record", "cash_move_reverse", "cash_shift_cash", "cash_shift_expected", "cash_shift_explain_only", "cash_shift_float", "cash_shift_for",
  "cash_shift_hand_over", "cash_shift_open", "petty_cash_get", "stock_journal_export"];
const P677 = ["branch_left", "cash_float_waiting", "cash_shift_base", "cash_shift_cash", "cash_shift_explain_only", "cash_shift_get", "cash_shift_hand_over", "cash_shift_open", "cash_shift_undivided", "payment_machine_choose", "payments_shift"];
describe.each([["0273", 0, P273], ["0282", 2, P282], ["0677", 4, P677]] as [string, number, string[]][])("%s", (_m, at, replaced) => {
  it("replaces only the claimed functions, each with its attributes and grants, and changes no policy", () => {
    const [before, after] = [step[at], step[at + 1]];
    expect([...before.fns.keys()].filter((k) => !after.fns.has(k))).toEqual([]);
    expect([...before.fns].filter(([k, f]) => after.fns.get(k)!.def !== f.def).map(([k]) => k.replace(/\(.*/, "")).sort()).toEqual(replaced);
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
const tables = (Object.values(cash) as unknown[]).filter((t): t is PgTable => is(t, PgTable));
it.each(tables.map((t) => [getTableConfig(t).name, t] as const))("the Drizzle mirror of %s, with RLS on", async (table, t) => {
  const c = getTableConfig(t);
  expect((await h.admin.query(`select relrowsecurity r from pg_class where oid = $1::regclass`, [table])).rows).toEqual([{ r: true }]);
  const cols = (await h.admin.query(`select attname n, attnotnull nn from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by 1`, [table])).rows.map((r) => [r.n, r.nn]);
  expect(c.columns.map((x) => [x.name, x.notNull]).sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1))).toEqual(cols);
  const db = new Set((await h.admin.query(`select conname n from pg_constraint where conrelid = $1::regclass union select indexrelid::regclass::text from pg_index where indrelid = $1::regclass`, [table])).rows.map((r) => r.n as string));
  const mirror = [...c.uniqueConstraints.map((u) => u.name!), ...c.checks.map((x) => x.name), ...c.indexes.map((i) => i.config.name!), ...c.foreignKeys.map((f) => f.getName())];
  expect(mirror.filter((n) => !db.has(n))).toEqual([]);
});
