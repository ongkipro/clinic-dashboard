// 0278 and 0285 drift check (c-com-3): only the claimed functions are replaced; owner, grants, volatility, security and search_path stay; the new ones are not public.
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
let before2: Map<string, Fn>;
let after2: Map<string, Fn>;
beforeAll(async () => {
  dirs = ["0277_deposit_hold_terms", "0278_commission_slip_tax", "0284_listed_price", "0285_commission_slip_tax_repairs"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  before = await capture();
  await runMigrations(url, { folder: dirs[1] });
  after = await capture();
  await runMigrations(url, { folder: dirs[2] });
  before2 = await capture();
  await runMigrations(url, { folder: dirs[3] });
  after2 = await capture();
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
it("replaces only the claimed functions, with their attributes and grants", () => {
  expect([...before.keys()].filter((k) => !after.has(k))).toEqual([]);
  expect([...after.values()].filter((f) => before.has(f.k) && before.get(f.k)!.def !== f.def).map((f) => f.name).sort()).toEqual(["commission_batch_get", "commission_batches_list", "commission_mine",
    "commission_payout_moves", "ledger_map_version", "ledger_rule_commission", "ledger_seed_accounts", "payout_batches_guard"]);
  expect([...after.values()].filter((f) => before.has(f.k) && before.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
});
it("adds functions with a fixed search_path that nobody may call but the app, and of those only five", () => {
  const added = [...after.values()].filter((f) => !before.has(f.k));
  expect(added.map((f) => f.name).sort()).toEqual(["commission_batch_file", "commission_batch_pay", "commission_batch_seen", "commission_batch_send", "commission_pay_window", "commission_payout_taxes",
    "commission_recovery_months", "commission_slip", "staff_employment_at", "staff_employment_set"]);
  for (const f of added) {
    expect(f.attrs, f.name).toContain("search_path=pg_catalog, pg_temp");
    expect(/[{,]=X/.test(f.attrs), `${f.name} is not public`).toBe(false);
  }
  expect(added.filter((f) => f.attrs.includes("clinic_app=X")).map((f) => f.name).sort()).toEqual(["commission_batch_file", "commission_batch_pay", "commission_batch_send", "commission_slip", "staff_employment_set"]);
});
it("0285 replaces three bodies and nothing else", () => {
  expect([...after2.keys()].sort()).toEqual([...before2.keys()].sort());
  expect([...after2.values()].filter((f) => before2.get(f.k)!.def !== f.def).map((f) => f.name).sort()).toEqual(["approval_subject", "commission_batch_mark_paid", "commission_batch_pay"]);
  expect([...after2.values()].filter((f) => before2.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
});
