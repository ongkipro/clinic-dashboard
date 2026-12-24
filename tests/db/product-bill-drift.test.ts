// P03 drift check (0232, 0233): the functions these migrations replace are the claimed ones and keep their owner, grants, volatility, security and search_path; the
// added functions are open to clinic_app only where the app calls them; no policy changed; the Drizzle mirror names every column, unique, check, foreign key and
// index of the new tables.
import { rmSync } from "node:fs";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { invoiceLines } from "../../src/modules/cashier/schema";
import { stockSamples } from "../../src/modules/inventory/schema";
import { dispensingReleases, productDeclines } from "../../src/modules/pharmacy/schema";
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
  dirs = [migrationsUpTo("0231_delegation_devices_competence"), migrationsUpTo("0233_stock_samples")];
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

describe("0232 and 0233", () => {
  it("replace only the claimed functions, each with its attributes and grants", () => {
    expect([...before.keys()].filter((k) => !after.has(k))).toEqual([]);
    const changed = [...before].filter(([k, f]) => after.get(k)!.def !== f.def).map(([k]) => k);
    expect(changed.map(name).sort()).toEqual([
      "cash_shift_unbilled", "commission_accrue_line", "discount_sync", "dispense_hand_over", "dispensing_billed_by", "dispensing_blocker", "dispensings_guard", "invoice_issue", "invoice_lines_guard",
      "kasir_queue", "kasir_visit_lines", "ledger_post_event", "ledger_rule_product_handed", "ledger_rule_product_line", "ledger_rule_reversal", "ledger_wake_visit", "line_group", "line_group_state",
      "pharmacy_dispensing_row", "pharmacy_prep_list", "refund_settle", "subledger_performance", "treatment_payment_blocker", "treatment_unbilled_counted", "visit_close"]);
    const facts = ({ volatile, secdef, config, acl }: Fn) => ({ volatile, secdef, config: config?.replaceAll('"', "") ?? null, acl });
    for (const [k, f] of before) expect(facts(after.get(k)!), k).toEqual(facts(f));
  });
  it("the added functions: the app may call the seven commands and readers, nothing else", () => {
    const added = [...after].filter(([k]) => !before.has(k));
    expect(added.filter(([, f]) => f.acl?.includes("clinic_app=X") && f.secdef).map(([k]) => name(k)).sort()).toEqual(
      ["dispensing_release", "dispensing_release_options", "product_decline", "product_decline_settle", "product_decline_withdraw", "stock_sample_list", "stock_sample_out"]);
    for (const [k, f] of added) {
      expect(f.config, k).toContain("search_path=pg_catalog, pg_temp");
      expect(f.acl === null || /(^|[{,])=X/.test(f.acl), `${k} is open to everyone`).toBe(false);
    }
  });
  it("change no policy; the new tables have RLS on", async () => {
    for (const [k, v] of polBefore) expect(polAfter.get(k), k).toBe(v);
    const { rows } = await h.admin.query(`select relname, relrowsecurity r from pg_class where relname in ('product_declines','dispensing_releases','stock_samples') order by 1`);
    expect(rows).toEqual(["dispensing_releases", "product_declines", "stock_samples"].map((relname) => ({ relname, r: true })));
  });
  it.each([["product_declines", productDeclines], ["dispensing_releases", dispensingReleases], ["stock_samples", stockSamples], ["invoice_lines", invoiceLines]] as [string, PgTable][])("the Drizzle mirror of %s", async (table, t) => {
    const c = getTableConfig(t);
    const cols = (await h.admin.query(`select attname n, attnotnull nn from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by 1`, [table])).rows.map((r) => [r.n, r.nn]);
    expect(c.columns.map((x) => [x.name, x.notNull]).sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1))).toEqual(cols);
    const db = new Set((await h.admin.query(`select conname n from pg_constraint where conrelid = $1::regclass union select indexrelid::regclass::text from pg_index where indrelid = $1::regclass`, [table])).rows.map((r) => r.n as string));
    const mirror = [...c.uniqueConstraints.map((u) => u.name!), ...c.checks.map((x) => x.name), ...c.indexes.map((i) => i.config.name!), ...c.foreignKeys.map((f) => f.getName())];
    expect(mirror.filter((n) => !db.has(n))).toEqual([]);
  });
});
