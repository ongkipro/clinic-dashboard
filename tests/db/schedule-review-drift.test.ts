// 0300 drift check (r-schedule): the repairs of the outside review replace these functions and add none; owner, grants, volatility, security and
// search_path stay.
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
let before: Map<string, Fn>; let after: Map<string, Fn>;

beforeAll(async () => {
  dirs = ["0299_medicine_stopped_notice", "0300_schedule_review_repairs"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  before = await functions();
  await runMigrations(url, { folder: dirs[1] });
  after = await functions();
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

it("replaces only the claimed functions, with their attributes and grants, and adds none", () => {
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  expect([...after.values()].filter((f) => before.get(f.k)!.def !== f.def).map((f) => f.name).sort()).toEqual([
    "_public_booking_pick", "appointment_arrive_late", "appointment_detail", "appointment_replace_staff", "appointment_reschedule", "appointment_staff_options",
    "appointments_guard", "appointments_unstaffed", "appointments_window", "booking_create", "booking_hold_desk", "credential_alert_scan_tenant", "interval_rule_at",
    "outbound_claim_tenant", "public_booking_otp_verify_and_book", "report_treatment_stops", "report_treatments", "staff_work_items", "target_plans_selected"]);
  expect([...after.values()].filter((f) => before.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
});
