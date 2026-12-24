// P17 drift check (0253): the functions this migration replaces are the claimed ones and keep their grants, volatility, security and search_path; the
// added functions are open to clinic_app only where the app calls them; no policy changed; the Drizzle mirror names every column, unique, check, foreign key and
// index of the new tables.
import { rmSync } from "node:fs";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { pharmacyRuleStarts, stockItemProfiles } from "../../src/modules/inventory/schema";
import { dispensings, dispensingSplits, medicineCompoundings, prescriptionCopies, prescriptionItems, prescriptionPickups } from "../../src/modules/pharmacy/schema";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

type Fn = { def: string; volatile: string; secdef: boolean; config: string | null; acl: string | null };
let h: Harness;
let before: Map<string, Fn>; let after: Map<string, Fn>;
let polBefore: Map<string, string>; let polAfter: Map<string, string>;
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
  dirs = [migrationsUpTo("0252_refund_rules_repairs"), migrationsUpTo("0253_pharmacy_groups_repeats")];
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  before = await capture(h.admin); polBefore = await policies(h.admin);
  await runMigrations(url, { folder: dirs[1] });
  after = await capture(h.admin); polAfter = await policies(h.admin);
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const name = (k: string) => k.replace(/\(.*/, "");
// Columns and checks of 0328 and 0329 (tests/db/pharmacy-rules-drift.test.ts)
const LATER = new Set(["received_by_name", "received_by_relation", "dispensings_receiver_check", "form", "use_by_reason", "medicine_compoundings_form_check"]);

const TABLES: [string, PgTable][] = [["dispensing_splits", dispensingSplits], ["medicine_compoundings", medicineCompoundings], ["pharmacy_rule_starts", pharmacyRuleStarts],
  ["prescription_copies", prescriptionCopies], ["prescription_pickups", prescriptionPickups], ["stock_item_profiles", stockItemProfiles]];

describe("0253", () => {
  it("replaces only the claimed functions, each with its attributes and grants", () => {
    expect([...before.keys()].filter((k) => !after.has(k))).toEqual([]);
    const changed = [...before].filter(([k, f]) => after.get(k)!.def !== f.def).map(([k]) => k);
    expect(changed.map(name).sort()).toEqual(["commission_accrue_line", "dispense_hand_over", "dispense_prepare", "dispensing_blocker", "dispensings_guard", "item_is_medicine", "kasir_counter_items",
      "kasir_invoice_get", "ledger_post_event", "pharmacy_dispensing_get", "pharmacy_dispensing_row", "prescription_copy", "prescription_get", "prescription_item_add", "prescription_items_guard",
      "prescription_sign", "stock_dispose", "stock_item_medicine", "stock_unfit_reason", "subledger_performance"]);
    const facts = ({ volatile, secdef, config, acl }: Fn) => ({ volatile, secdef, config: config?.replaceAll('"', "") ?? null, acl });
    for (const [k, f] of before) expect(facts(after.get(k)!), k).toEqual(facts(f));
  });
  it("the added functions: the app may call the sixteen commands and readers, nothing else", () => {
    const added = [...after].filter(([k]) => !before.has(k));
    expect(added.filter(([, f]) => f.acl?.includes("clinic_app=X") && f.secdef).map(([k]) => name(k)).sort()).toEqual(["compounding_options", "dispensing_days_set", "dispensing_split", "medicine_compound",
      "pharmacy_rules_set", "prescription_copy_make", "prescription_pickup_bill", "prescription_pickup_cancel", "prescription_pickup_get", "prescription_pickup_list", "prescription_pickup_request",
      "prescription_pickup_waiting", "stock_card_documents", "stock_item_profile_get", "stock_item_profile_list", "stock_item_profile_set"]);
    for (const [k, f] of added) {
      expect(f.config, k).toContain("search_path=pg_catalog, pg_temp");
      expect(f.acl === null || /(^|[{,])=X/.test(f.acl), `${k} is open to everyone`).toBe(false);
      expect(f.secdef, `${k} runs as its owner without being meant to`).toBe(Boolean(f.acl?.includes("clinic_app=X")));
    }
  });
  it("changes no policy; nobody reads the new tables directly", async () => {
    for (const [k, v] of polBefore) expect(polAfter.get(k), k).toBe(v);
    const { rows } = await h.admin.query(`select relname, relrowsecurity r, has_table_privilege('clinic_app', oid, 'select') s from pg_class where relname = any($1) order by 1`, [TABLES.map(([t]) => t)]);
    expect(rows).toEqual(TABLES.map(([relname]) => ({ relname, r: true, s: false })));
  });
  it.each([...TABLES, ["dispensings", dispensings], ["prescription_items", prescriptionItems]] as [string, PgTable][])("the Drizzle mirror of %s", async (table, t) => {
    const c = getTableConfig(t);
    const cols = (await h.admin.query(`select attname n, attnotnull nn from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by 1`, [table])).rows.map((r) => [r.n, r.nn]);
    expect(c.columns.filter((x) => table === "stock_item_profiles" || !LATER.has(x.name)).map((x) => [x.name, x.notNull]).sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1))).toEqual(cols);
    const db = new Set((await h.admin.query(`select conname n from pg_constraint where conrelid = $1::regclass union select indexrelid::regclass::text from pg_index where indrelid = $1::regclass`, [table])).rows.map((r) => r.n as string));
    const mirror = [...c.uniqueConstraints.map((u) => u.name!), ...c.checks.map((x) => x.name), ...c.indexes.map((i) => i.config.name!), ...c.foreignKeys.map((f) => f.getName())];
    expect(mirror.filter((n) => !db.has(n) && !LATER.has(n))).toEqual([]);
  });
});
