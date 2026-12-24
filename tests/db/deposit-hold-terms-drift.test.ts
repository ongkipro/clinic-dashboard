// 0277, 0279, 0283 and 0284 drift check (b-cash-5): the functions they replace are the claimed ones and keep their owner, grants, volatility, security and search_path; the
// added functions are closed to everyone; no policy changed; the Drizzle mirror names every column, unique, check, foreign key and index of the new tables.
import { rmSync } from "node:fs";
import { getTableConfig } from "drizzle-orm/pg-core";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { appointmentDepositTerms, depositLegalApprovals, lineListedPrices } from "../../src/modules/cashier/schema";
import { appointmentLateNotes, bookingHoldNotes } from "../../src/modules/scheduling/schema";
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
  dirs = ["0276_consent_photo_repairs", "0277_deposit_hold_terms", "0278_commission_slip_tax", "0279_booking_day_price", "0282_cash_drawer_repairs", "0283_deposit_hold_repairs", "0284_listed_price"].map(migrationsUpTo);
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
const P08 = ["appointment_detail", "appointment_no_show_from", "appointments_guard", "appointments_window", "booking_deposits_guard", "catalog_publish", "deposit_change_result", "deposit_desk", "deposit_on_patient_change",
  "deposit_receive", "deposit_setting", "deposit_visited", "kasir_patient_sale_options", "payments_guard", "public_booking_catalog", "public_booking_otp_verify_and_book", "resource_reservations_guard"];
const P09 = ["appointment_detail", "appointment_reschedule", "invoice_line_snapshot", "kasir_visit_lines"];

describe.each([["0277", 0, P08], ["0279", 2, P09], ["0283", 4, ["appointment_no_room", "booking_hold_desk", "deposit_desk", "deposit_settle"]], ["0284", 5, ["audit_unusual_rows", "invoice_issue", "invoice_line_snapshot"]]] as [string, number, string[]][])("%s", (_tag, at, replaced) => {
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
it("rows of before keep their result: a DP still forfeits, a service still asks everybody", async () => {
  const d = (await h.admin.query(`select table_name || '.' || column_name c, column_default d from information_schema.columns where (table_name, column_name) in (('booking_deposits','forfeits'), ('catalog_versions','booking_dp_new_only')) order by 1`)).rows;
  expect(d).toEqual([{ c: "booking_deposits.forfeits", d: "true" }, { c: "catalog_versions.booking_dp_new_only", d: "false" }]);
});
it.each([appointmentDepositTerms, depositLegalApprovals, appointmentLateNotes, bookingHoldNotes, lineListedPrices].map((t) => [getTableConfig(t).name, t] as const))("the Drizzle mirror of %s, with RLS on", async (table, t) => {
  const c = getTableConfig(t);
  expect((await h.admin.query(`select relrowsecurity r from pg_class where oid = $1::regclass`, [table])).rows).toEqual([{ r: true }]);
  const cols = (await h.admin.query(`select attname n, attnotnull nn from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by 1`, [table])).rows.map((r) => [r.n, r.nn]);
  expect(c.columns.map((x) => [x.name, x.notNull]).sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1))).toEqual(cols);
  const db = new Set((await h.admin.query(`select conname n from pg_constraint where conrelid = $1::regclass union select indexrelid::regclass::text from pg_index where indrelid = $1::regclass`, [table])).rows.map((r) => r.n as string));
  const mirror = [...c.uniqueConstraints.map((u) => u.name!), ...c.checks.map((x) => x.name), ...c.indexes.map((i) => i.config.name!), ...c.foreignKeys.map((f) => f.getName())];
  expect(mirror.filter((n) => !db.has(n))).toEqual([]);
});
