// 0286 and 0287 drift check (c-led-3): only ledger_period_lock (0286), ledger_waiting and ledger_close_check (0287) are replaced, and they keep owner, grants, volatility,
// security and search_path; the added functions are closed to everyone and only the reader is open to the app; no policy changed.
import { rmSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

type Fn = { k: string; def: string; facts: string };
let h: Harness; let dirs: string[] = [];
let before: { fns: Map<string, Fn>; pol: string }; let after: typeof before; let repaired: typeof before;
async function capture(db: pg.ClientBase) {
  const f = await db.query<Fn>(`select p.oid::regprocedure::text as k, pg_get_functiondef(p.oid) as def, concat_ws('|', p.provolatile, p.prosecdef, p.proowner, replace(array_to_string(p.proconfig, ';'), '"', ''), p.proacl::text) as facts
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`);
  const p = await db.query(`select polrelid::regclass::text t, polname, polcmd, polroles::text, pg_get_expr(polqual, polrelid) q, pg_get_expr(polwithcheck, polrelid) c from pg_policy order by 1, 2`);
  return { fns: new Map(f.rows.map((x) => [x.k, x])), pol: JSON.stringify(p.rows) };
}
beforeAll(async () => {
  dirs = ["0285_commission_slip_tax_repairs", "0286_ledger_month_close", "0287_ledger_month_close_repairs"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  before = await capture(h.admin);
  await runMigrations(url, { folder: dirs[1] });
  after = await capture(h.admin);
  await runMigrations(url, { folder: dirs[2] });
  repaired = await capture(h.admin);
}, 300_000);
afterAll(async () => { await h?.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

it("replaces the month lock only, with its attributes and grants", () => {
  expect([...before.fns].filter(([k, f]) => after.fns.get(k)?.def !== f.def).map(([k]) => k)).toEqual(["ledger_period_lock(text,text)"]);
  for (const [k, f] of before.fns) expect(after.fns.get(k)!.facts, k).toBe(f.facts);
  expect(after.pol).toBe(before.pol);
});
it("opens the reader to the app and nothing else", async () => {
  const added = [...after.fns.keys()].filter((k) => !before.fns.has(k)).sort();
  expect(added).toEqual(["ledger_close_blockers()", "ledger_close_check(text)", "ledger_unsettled_shifts(uuid,date)"]);
  for (const k of added) {
    expect(after.fns.get(k)!.facts, k).toContain("search_path=pg_catalog, pg_temp");
    const r = (await h.admin.query(`select has_function_privilege('public', $1::regprocedure, 'execute') p, has_function_privilege('clinic_app', $1::regprocedure, 'execute') a`, [k])).rows[0];
    expect([k, r.p, r.a]).toEqual([k, false, k === "ledger_close_check(text)"]);
  }
});
it("0287 replaces the waiting count and the reader only, and adds two closed helpers", async () => {
  expect([...after.fns].filter(([k, f]) => repaired.fns.get(k)?.def !== f.def).map(([k]) => k).sort()).toEqual(["ledger_close_check(text)", "ledger_waiting(uuid,date)"]);
  for (const [k, f] of after.fns) expect(repaired.fns.get(k)!.facts, k).toBe(f.facts);
  expect(repaired.pol).toBe(after.pol);
  const added = [...repaired.fns.keys()].filter((k) => !after.fns.has(k)).sort();
  expect(added).toEqual(["ledger_event_day(uuid,uuid)", "ledger_visit_day(uuid,uuid)"]);
  for (const k of added) {
    expect(repaired.fns.get(k)!.facts, k).toContain("search_path=pg_catalog, pg_temp");
    expect((await h.admin.query(`select has_function_privilege('public', $1::regprocedure, 'execute') p, has_function_privilege('clinic_app', $1::regprocedure, 'execute') a`, [k])).rows[0]).toEqual({ p: false, a: false });
  }
});
