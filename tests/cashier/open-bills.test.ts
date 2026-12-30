// Tagihan Terbuka pagination and true totals (row 3, 0669): kasir_open_bills counts and sums every unpaid bill of a branch
// beyond the 200-row cap of kasir_queue, pages cleanly without duplicates, clamps pages past the end, masks names for the
// auditor, and enforces role, branch and tenant boundaries. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, kasirQueue, openBills, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { code, key, type P, type PackageWorld, packageWorld } from "../packages/package-world";

let w: PackageWorld;
let BFO: P;
let item: string;
let patientId: string;

async function makeBill(by: P, pid: string, pay = 0) {
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(by, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
  if (pay > 0) await w.as(by, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: pay, cashTendered: pay }]));
  return invoiceId;
}

beforeAll(async () => {
  w = await packageWorld();
  BFO = await w.person(w.B, "fo_cashier", w.B.b1);
  item = (await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "OPENB" }, { name: "Serum Terbuka", tax_category: "non_object", tax_basis: "Barang", normal_price: 120_000 } as never, "Produk"))).itemId;
  await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: item, unit: "pcs", storage: "ruang", highValue: false, active: true, registrationNo: "NA18240000669" }));
  patientId = await w.patient(w.A, w.A.b1, "Sari Terbuka");
}, 300_000);
afterAll(() => w?.close());

describe("kasir_open_bills (0669)", () => {
  let unpaid1: string;
  let paidFull: string;

  it("totals and sums unpaid and partly paid bills accurately, excluding paid bills", async () => {
    unpaid1 = await makeBill(w.FO, patientId, 0);
    const unpaid2 = await makeBill(w.FO, patientId, 0);
    const unpaid3 = await makeBill(w.FO, patientId, 0);
    const partial = await makeBill(w.FO, patientId, 40_000);
    paidFull = await makeBill(w.FO, patientId, 120_000);

    const res = await w.as(w.FO, (db) => openBills(db, w.A.b1, 1));
    expect(res.total).toBe(4);
    expect(res.page).toBe(1);
    expect(res.rows).toHaveLength(4);
    expect(res.rows.map((r) => r.id)).toEqual(expect.arrayContaining([unpaid1, unpaid2, unpaid3, partial]));
    expect(res.rows.some((r) => r.id === paidFull)).toBe(false);
    expect(res.owed).toBe(res.rows.reduce((s, r) => s + r.outstanding, 0));
    expect(res.owed).toBe(3 * 120_000 + 80_000);
  });

  it("paginates past 200 rows without duplicates, clamps page 99 to the last page, and keeps kasir_queue at 200", async () => {
    const ids = Array.from({ length: 205 }, () => crypto.randomUUID());
    await w.h.admin.query("begin");
    try {
      await w.h.admin.query("set local session_replication_role = replica");
      for (const t of ["invoices", "invoice_lines", "payment_allocations"]) await w.h.admin.query(`alter table ${t} disable trigger user`);
      await w.h.admin.query(
        `insert into invoices (id, tenant_id, branch_id, sold_branch_id, patient_id, visit_id, number, state, is_pkp_at_issue, issued_at, issued_by, issued_as, command_key, created_by, created_as, counter, consultation)
         select u.new_id, i.tenant_id, i.branch_id, i.sold_branch_id, i.patient_id, null, i.number || '-C' || u.n, i.state, i.is_pkp_at_issue,
                i.issued_at + make_interval(secs => u.n::int), i.issued_by, i.issued_as, 'copy-open-' || u.n || '-' || u.new_id::text, i.created_by, i.created_as, i.counter, false
           from invoices i cross join unnest($2::uuid[]) with ordinality as u(new_id, n)
          where i.id = $1`,
        [unpaid1, ids],
      );
      await w.h.admin.query(
        `insert into invoice_lines (tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, discount, line_total, tax_category, tax_basis, vat_base, vat_amount)
         select l.tenant_id, l.branch_id, u.new_id, l.item_id, l.catalog_version_id, l.quantity, l.unit_price, l.discount, l.line_total, l.tax_category, l.tax_basis, l.vat_base, l.vat_amount
           from invoice_lines l cross join unnest($2::uuid[]) as u(new_id)
          where l.invoice_id = $1`,
        [unpaid1, ids],
      );
      // what the ledger takes off a line besides money: a cancelled part, a part that became a receivable; a practice payment takes nothing off
      await w.h.admin.query(`update invoice_lines set cancelled_amount = 20000 where invoice_id = $1`, [ids[0]]);
      await w.h.admin.query(`update invoice_lines set receivable_amount = 30000 where invoice_id = $1`, [ids[1]]);
      await w.h.admin.query(
        `insert into payment_allocations (tenant_id, branch_id, payment_id, invoice_line_id, amount, method, environment, is_simulated)
         select l.tenant_id, l.branch_id, gen_random_uuid(), l.id, 50000, 'cash', 'local', true from invoice_lines l where l.invoice_id = $1`, [ids[2]]);
      for (const t of ["invoices", "invoice_lines", "payment_allocations"]) {
        for (const r of (await w.h.admin.query(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal`, [t])).rows) {
          await w.h.admin.query(`alter table ${t} enable always trigger ${r.tgname}`);
        }
      }
      await w.h.admin.query("commit");
    } catch (e) {
      await w.h.admin.query("rollback");
      throw e;
    }

    const p1 = await w.as(w.FO, (db) => openBills(db, w.A.b1, 1));
    const p2 = await w.as(w.FO, (db) => openBills(db, w.A.b1, 2));
    const p99 = await w.as(w.FO, (db) => openBills(db, w.A.b1, 99));
    expect(p1.total).toBe(209);
    expect(p1.owed).toBe(208 * 120_000 + 80_000 - 20_000 - 30_000);
    const ledger = (await w.h.admin.query(`select sum(kasir_outstanding(tenant_id, id))::float8 as owed, count(*) filter (where kasir_outstanding(tenant_id, id) > 0)::int as n from invoices where branch_id = $1 and state = 'issued'`, [w.A.b1])).rows[0];
    expect([p1.owed, p1.total]).toEqual([ledger.owed, ledger.n]);
    expect([...p1.rows, ...p2.rows].reduce((s, r) => s + r.outstanding, 0)).toBe(p1.owed);
    expect(p1.page).toBe(1);
    expect(p1.rows).toHaveLength(200);
    expect(p2.page).toBe(2);
    expect(p2.rows).toHaveLength(9);
    const allIds = [...p1.rows, ...p2.rows].map((r) => r.id);
    expect(new Set(allIds).size).toBe(209);
    expect(allIds).not.toContain(paidFull);
    expect(p99.page).toBe(2);
    expect(p99.rows.map((r) => r.id)).toEqual(p2.rows.map((r) => r.id));

    const queue = await w.as(w.FO, (db) => kasirQueue(db, w.A.b1));
    expect(queue.open).toHaveLength(200);
  });

  it("refuses bad page, forbidden role, another branch and another clinic; masks patient names for auditor", async () => {
    expect(await code(w.as(w.FO, (db) => openBills(db, w.A.b1, 0)))).toBe("ERR_INVALID_INPUT");
    expect(await code(w.as(w.DOC, (db) => openBills(db, w.A.b1, 1)))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(w.FO2, (db) => openBills(db, w.A.b1, 1)))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(w.BOWN, (db) => openBills(db, w.A.b1, 1)))).toBe("ERR_NOT_FOUND");
    expect((await w.as(BFO, (db) => openBills(db, w.B.b1, 1))).total).toBe(0);

    const aud = await w.as(w.AU, (db) => openBills(db, w.A.b1, 1));
    expect(aud.total).toBe(209);
    expect(aud.rows.every((r) => r.patient?.name === null)).toBe(true);
  });
});
