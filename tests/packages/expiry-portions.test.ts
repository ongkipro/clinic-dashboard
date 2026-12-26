// 0616: the daily expiry closes the overdue packages of a clinic in portions, each its own transaction, so a payment at the counter waits for ten
// packages and not for all of them. Stopped halfway or run twice, it ends in the same place. And closing one package does not open every
// bill of the clinic, also while PostgreSQL has no statistics: pages are counted, not time. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry";
import { addDays, dayAt, type PackageWorld, packageWorld } from "./package-world";

const N = 23;
let w: PackageWorld;
let item: string;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
async function overdue(n: number) {
  const pkgs: { id: string; patient: string }[] = [];
  for (let i = 0; i < n; i++) {
    const patient = await w.patient(w.A, w.A.b1);
    const { pkg: packageId } = await w.sell(w.FO, patient, item, 3_000_000);
    await w.setEnd(packageId, `${addDays(dayAt(), -2 - (i % 5))} 23:59`);
    pkgs.push({ id: packageId, patient });
  }
  return pkgs;
}
/** How many of these packages each transaction closed. */
const perTransaction = async (ids: string[]) => (await q("select count(*)::int as n from packages where id = any($1) and state = 'expired' group by xmin order by 1 desc", [ids])).map((r) => r.n as number);

beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("EXP", 6_000_000, [{ serviceItemId: w.facial, count: 10 }], 365);
}, 300_000);
afterAll(() => w?.close());

describe("the daily expiry in portions", () => {
  it("no transaction closes more than ten packages, all are closed, and a second run changes nothing", async () => {
    const pkgs = await overdue(N);
    const ids = pkgs.map((p) => p.id);
    expect(await runPackageExpiryScan(w.worker)).toBe(N);
    expect(await perTransaction(ids)).toEqual([10, 10, 3]);
    for (const p of pkgs) expect(await w.balance(p.patient)).toBe(3_000_000);
    const entries = async () => (await q("select count(*)::int as n, sum(amount)::bigint as s from balance_entries where tenant_id = $1", [w.A.tenantId]))[0];
    const was = await entries();
    expect(await runPackageExpiryScan(w.worker)).toBe(0);
    expect(await entries()).toEqual(was);
  }, 180_000);

  it("stopped after the first portion, the next run closes the rest, each package once", async () => {
    const pkgs = await overdue(12);
    const ids = pkgs.map((p) => p.id);
    let asked = 0;
    const dies = new Proxy(w.worker, { get: (pool, k) => k !== "query" ? Reflect.get(pool, k) : (sql: string, args?: unknown[]) => {
      if (/package_expiry_scan_tenant/.test(sql) && args?.[0] === w.A.tenantId && ++asked > 1) throw new Error("the server is gone");
      return pool.query(sql, args);
    } });
    await expect(runPackageExpiryScan(dies)).rejects.toThrow("the server is gone");
    expect(await perTransaction(ids)).toEqual([10]);
    expect(await runPackageExpiryScan(w.worker)).toBe(2);
    for (const p of pkgs) expect(await w.balance(p.patient)).toBe(3_000_000);
  }, 180_000);

  it("what is held does not stop the others, and the older application still closes all of them in one call", async () => {
    const pkgs = await overdue(3);
    await w.worker.query("select package_expiry_scan_tenant($1, null::date) as n", [w.A.tenantId]).then((r) => expect(r.rows[0].n).toBe(3));
    expect(await perTransaction(pkgs.map((p) => p.id))).toEqual([3]);
    for (const limit of [0, null]) await expect(w.worker.query("select * from package_expiry_scan_tenant($1, null::date, $2)", [w.A.tenantId, limit])).rejects.toMatchObject({ code: "22023" });
  }, 120_000);

  it("closing a package reads its own changed sessions, not every bill of the clinic", async () => {
    const BILLS = 3000;
    const [pkg] = await overdue(1);
    const db = w.h.admin;
    const pages = async () => {
      await db.query("savepoint closing");
      for (const t of ["invoices", "invoice_lines"]) await db.query(`alter table ${t} enable trigger all`);
      const { Plan: p } = (await q("explain (analyze, buffers, format json) select package_close_do(p, 'expired', 'validity_end', p.created_by, p.created_as, now()) from packages p where p.id = $1", [pkg.id]))[0]["QUERY PLAN"][0];
      await db.query("rollback to savepoint closing");
      return p["Shared Hit Blocks"] + p["Shared Read Blocks"];
    };
    await db.query("begin");
    try {
      for (const t of ["invoices", "invoice_lines"]) await db.query(`alter table ${t} disable trigger all`);
      const alone = await pages();
      for (const t of ["invoices", "invoice_lines"]) await db.query(`alter table ${t} disable trigger all`);
      // shapes: other bills with one line each
      for (const { c } of await q("select conname as c from pg_constraint where conrelid = 'invoices'::regclass and contype = 'c'")) await db.query(`alter table invoices drop constraint "${c}"`);
      await db.query(`insert into invoices (id, tenant_id, branch_id, sold_branch_id, patient_id, state, number, issued_at, command_key, created_by, created_as)
        select md5('bill' || g)::uuid, i.tenant_id, i.branch_id, i.sold_branch_id, i.patient_id, 'issued', 'S-' || g, i.issued_at, 'shape-' || g, i.created_by, i.created_as
          from invoices i join packages p on p.invoice_id = i.id, generate_series(1, ${BILLS}) g where p.id = $1`, [pkg.id]);
      await db.query(`insert into invoice_lines (tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, line_total, tax_category, tax_basis, vat_base, vat_amount)
        select l.tenant_id, l.branch_id, md5('bill' || g)::uuid, l.item_id, l.catalog_version_id, 1, 1000, 1000, 'non_object', 'shape', 1000, 0
          from invoice_lines l join packages p on p.invoice_line_id = l.id, generate_series(1, ${BILLS}) g where p.id = $1`, [pkg.id]);
      expect((await q("select count(*)::int as n from pg_statistic where starelid in ('invoices'::regclass, 'invoice_lines'::regclass)"))[0].n, "no statistics").toBe(0);
      expect((await pages()) - alone).toBeLessThan(BILLS / 2); // 0121 opened every issued bill to find the difference lines of one package
    } finally {
      await db.query("rollback");
    }
  }, 60_000);
});
