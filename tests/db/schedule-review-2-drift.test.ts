// 0317 drift check (r-schedule, second look): the repairs of the second outside review replace these functions and add none; owner, grants, volatility, security and
// search_path stay. 0350 replaces three of them again.
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

let h: Harness;
let dirs: string[] = [];
type Fn = { k: string; name: string; def: string; attrs: string };
const functions = async () => new Map(((await h.admin.query(
  `select p.oid::regprocedure::text as k, p.proname as name, md5(p.prosrc) as def,
          concat_ws('|', p.proowner, p.provolatile, p.prosecdef, array_to_string(p.proconfig, ';'), p.proacl::text, pg_get_expr(p.proargdefaults, 0)) as attrs
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'`)).rows as Fn[]).map((x) => [x.k, x]));
let before: Map<string, Fn>; let after: Map<string, Fn>; let before3: Map<string, Fn>; let after3: Map<string, Fn>;

beforeAll(async () => {
  dirs = ["0316_outside_review_cash_2", "0317_schedule_review_repairs_2", "0349_income_tax_proposal", "0350_schedule_review_repairs_3"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  before = await functions();
  await runMigrations(url, { folder: dirs[1] });
  after = await functions();
  await runMigrations(url, { folder: dirs[2] });
  before3 = await functions();
  await runMigrations(url, { folder: dirs[3] });
  after3 = await functions();
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

it("replaces only the claimed functions, with their attributes and grants, and adds none", () => {
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  expect([...after.values()].filter((f) => before.get(f.k)!.def !== f.def).map((f) => f.name).sort()).toEqual([
    "appointment_detail", "appointment_free_later", "appointment_reschedule", "appointments_window", "booking_hold_desk", "dashboard_home", "import_apply",
    "outbound_claim_tenant", "outbound_params", "public_booking_otp_verify_and_book", "recon_report", "safety_kit_state", "safety_reminder_scan_tenant", "staff_work_items"]);
  expect([...after.values()].filter((f) => before.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
});

it("0350 replaces three of them, with their attributes and grants", () => {
  expect([...after3.keys()].sort()).toEqual([...before3.keys()].sort());
  expect([...after3.values()].filter((f) => before3.get(f.k)!.def !== f.def).map((f) => f.name).sort()).toEqual(["appointment_reschedule", "booking_hold_desk", "staff_work_items"]);
  expect([...after3.values()].filter((f) => before3.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
});
