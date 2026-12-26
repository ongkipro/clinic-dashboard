// 0269 drift check (c-com-2): only the claimed functions are replaced; owner, grants, volatility, security and search_path stay; the new ones are not public.
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

let h: Harness;
let dirs: string[] = [];
type Fn = { k: string; name: string; def: string; attrs: string };
const capture = async () => new Map(((await h.admin.query(
  `select p.oid::regprocedure::text as k, p.proname as name, md5(p.prosrc) as def, concat_ws('|', p.proowner, p.provolatile, p.prosecdef, array_to_string(p.proconfig, ';'), p.proacl::text) as attrs
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'`)).rows as Fn[]).map((x) => [x.k, x]));
let before: Map<string, Fn>;
let after: Map<string, Fn>;
beforeAll(async () => {
  dirs = ["0268_complaint_call_repairs", "0269_commission_recovery"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  before = await capture();
  await runMigrations(url, { folder: dirs[1] });
  after = await capture();
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
it("replaces only the claimed functions, with their attributes and grants", () => {
  expect([...before.keys()].filter((k) => !after.has(k))).toEqual([]);
  expect([...after.values()].filter((f) => before.has(f.k) && before.get(f.k)!.def !== f.def).map((f) => f.name).sort()).toEqual(["commission_batch_get", "commission_batch_submit",
    "commission_batch_sync", "commission_batches_list", "commission_carry_in", "commission_exit_receivables", "commission_guiding_at", "commission_invoice_issued", "commission_mine", "commission_reduce",
    "dashboard_kpi", "kpi_definition_since", "ledger_journal_export", "ledger_map_version", "ledger_opening_facts", "ledger_post_event", "ledger_rule_commission", "ledger_rule_since",
    "ledger_seed_accounts", "staff_commission_receivable_decide", "subledger_export", "subledger_movements", "subledger_rollforward"]);
  expect([...after.values()].filter((f) => before.has(f.k) && before.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
});
it("adds functions with a fixed search_path that nobody may call but the app, and of those only two", () => {
  const added = [...after.values()].filter((f) => !before.has(f.k));
  expect(added.map((f) => f.name).sort()).toEqual(["commission_batch_candidates", "commission_batch_split", "commission_debt", "commission_entitlement_paid", "commission_left_at",
    "commission_payout_moves", "commission_same_money", "ledger_rule_staff_debt", "staff_debt_decide", "staff_debt_get", "staff_debt_since", "staff_debt_waiting", "staff_open_instalments"]);
  for (const f of added) {
    expect(f.attrs, f.name).toContain("search_path=pg_catalog, pg_temp");
    expect(/[{,]=X/.test(f.attrs), `${f.name} is not public`).toBe(false);
  }
  expect(added.filter((f) => f.attrs.includes("clinic_app=X")).map((f) => f.name).sort()).toEqual(["staff_debt_decide", "staff_debt_get"]);
});
