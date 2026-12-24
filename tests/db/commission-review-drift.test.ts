// 0293, 0304 and 0322 drift check (r-commission): the repairs replace only the claimed functions; owner, grants, volatility, security and search_path stay; the one
// function added is the daily scan.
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
const at: Map<string, Fn>[] = [];
beforeAll(async () => {
  dirs = ["0292_control_when_booked", "0293_commission_review", "0303_outside_review_clinical_2", "0304_commission_review_2", "0321_staff_leaving_check", "0322_commission_review_3"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  at.push(await capture());
  for (const d of dirs.slice(1)) {
    await runMigrations(url, { folder: d });
    at.push(await capture());
  }
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const changed = (a: Map<string, Fn>, b: Map<string, Fn>) => ({
  added: [...b.keys()].filter((k) => !a.has(k)), gone: [...a.keys()].filter((k) => !b.has(k)),
  bodies: [...b.values()].filter((f) => a.has(f.k) && a.get(f.k)!.def !== f.def).map((f) => f.name).sort(),
  attrs: [...b.values()].filter((f) => a.has(f.k) && a.get(f.k)!.attrs !== f.attrs).map((f) => f.name),
});
it("each replaces only the claimed functions, with their attributes and grants", () => {
  expect(changed(at[0], at[1])).toEqual({ added: [], gone: [], attrs: [], bodies: ["commission_batch_open", "commission_batch_sync", "commission_patient_merged", "commission_payout_moves", "commission_session_cheaper", "commission_session_sync"] });
  expect(changed(at[2], at[3])).toEqual({ added: ["commission_exit_scan_tenant(uuid,date)"], gone: [], attrs: [], bodies: ["commission_attribute_sale", "commission_attribution_sync", "commission_batch_mark_paid", "commission_batch_open", "commission_batch_send", "commission_patient_merged", "commission_rule_simulate", "commission_rules_list", "staff_debt_decide", "staff_duties_end", "staff_open_instalments"] });
  expect(changed(at[4], at[5])).toEqual({ added: [], gone: [], attrs: [], bodies: ["commission_batch_pay", "commission_exit_receivables", "commission_patient_merged", "commission_rule_decide", "commission_rule_versions_guard"] });
});
