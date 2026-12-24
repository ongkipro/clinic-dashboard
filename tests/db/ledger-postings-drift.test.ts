// 0256, 0261 and 0270 drift check (c-led-1): the functions these migrations replace are the claimed ones and keep their owner, grants, volatility, security and
// search_path; the added functions are closed to everyone; no policy of an earlier table changed; the Drizzle mirror names every column, unique, check,
// foreign key and index of the new tables.
import { rmSync } from "node:fs";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import * as postings from "../../src/modules/accounting/postings/schema";
import * as start from "../../src/modules/accounting/start/schema";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

type Fn = { def: string; volatile: string; secdef: boolean; config: string | null; acl: string | null };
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
  dirs = ["0255_commission_earned", "0256_ledger_postings", "0260_merge_undo_repairs", "0261_ledger_start", "0269_commission_recovery", "0270_ledger_postings_repairs"].map(migrationsUpTo);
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
const P256 = ["approval_subject", "ledger_handover_exceptions", "ledger_journal_export", "ledger_map_version", "ledger_post_event", "ledger_rule_deposit", "ledger_rule_payment_allocated", "ledger_rule_product_line", "ledger_rule_receivable_collected", "ledger_rule_refund_paid", "ledger_rule_reversal",
  "payable_get", "payable_overview", "subledger_movements", "supplier_credit_expectation_write_off", "supplier_credit_expectations_guard", "supplier_credit_note_record", "supplier_credit_notes_guard",
  "supplier_invoice_record", "supplier_invoices_total_check", "supplier_payable_reverse", "vat_fact_record"];
const P261 = ["compliance_config_version", "coretax_doc_retur", "coretax_lines", "coretax_status", "ledger_journal", "ledger_journal_export", "ledger_manual_post", "ledger_open_period", "ledger_period_lock",
  "ledger_report", "ledger_status_json", "tax_profile_get"];
describe.each([["0256", 0, P256], ["0261", 2, P261], ["0270", 4, ["ledger_journal_export", "ledger_rule_deposit", "ledger_rule_supplier_credit_note", "recon_report", "tax_profile_get"]]] as [string, number, string[]][])("%s", (_t, at, replaced) => {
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
const tables = ([...Object.values(postings), ...Object.values(start)] as unknown[]).filter((t): t is PgTable => is(t, PgTable));
it.each(tables.map((t) => [getTableConfig(t).name, t] as const))("the Drizzle mirror of %s, with RLS on", async (table, t) => {
  const c = getTableConfig(t);
  expect((await h.admin.query(`select relrowsecurity r from pg_class where oid = $1::regclass`, [table])).rows).toEqual([{ r: true }]);
  const cols = (await h.admin.query(`select attname n, attnotnull nn from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by 1`, [table])).rows.map((r) => [r.n, r.nn]);
  expect(c.columns.map((x) => [x.name, x.notNull]).sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1))).toEqual(cols);
  const db = new Set((await h.admin.query(`select conname n from pg_constraint where conrelid = $1::regclass union select indexrelid::regclass::text from pg_index where indrelid = $1::regclass`, [table])).rows.map((r) => r.n as string));
  const mirror = [...c.uniqueConstraints.map((u) => u.name!), ...c.checks.map((x) => x.name), ...c.indexes.map((i) => i.config.name!), ...c.foreignKeys.map((f) => f.getName())];
  expect(mirror.filter((n) => !db.has(n))).toEqual([]);
});
