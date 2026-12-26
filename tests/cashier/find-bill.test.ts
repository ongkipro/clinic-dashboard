// Cari tagihan (AU-money-2, 0555): a paid bill of last month is found by name, No. RM, bill and receipt number, from the profile and by Ctrl K; another branch and
// another clinic find nothing. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findInvoices, issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { findPatients } from "../../src/modules/patients/search/search";
import { topUpBalance } from "../../src/modules/packages/packages";
import { code, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld; let BFO: P; let AP: P; let item: string;
let paid: { pid: string; id: string; number: string; receipt: string; receiptId: string; mrn: string };
const row = async (q: string, a: unknown[]) => (await w.h.admin.query(q, a)).rows[0];
async function bill(by: P, pid: string | null, pay = true) {
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), pid ? { patientId: pid } : { counter: true }));
  await w.as(by, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
  if (pay) await w.as(by, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 120_000, cashTendered: 120_000 }]));
  return invoiceId;
}
const find = async (by: P, query: string) => (await w.as(by, (db) => findInvoices(db, { query }))).map((x) => x.id);

beforeAll(async () => {
  w = await packageWorld();
  BFO = await w.person(w.B, "fo_cashier", w.B.b1); AP = await w.person(w.A, "admin_pusat");
  item = (await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "CARI" }, { name: "Krim Malam", tax_category: "non_object", tax_basis: "Barang", normal_price: 120_000 } as never, "Produk"))).itemId;
  await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: item, unit: "pcs", storage: "ruang", highValue: false, active: true, registrationNo: "NA18240000555" })); // a counter sale needs its stock item
  const pid = await w.patient(w.A, w.A.b1, "Ratna Cariwati");
  const id = await bill(w.FO, pid);
  // last month: far outside the two days the queue shows
  await w.h.admin.query(`alter table invoices disable trigger user`); // the clock of a bill cannot be moved by the product
  await w.h.admin.query(`update invoices set issued_at = issued_at - interval '32 days' where id = $1`, [id]);
  await w.h.admin.query(`alter table invoices enable trigger user`);
  const r = await row(`select i.number, r.number receipt, r.id receipt_id, p.mrn from invoices i join receipts r on r.invoice_id = i.id join patients p on p.id = i.patient_id where i.id = $1`, [id]);
  paid = { pid, id, number: r.number, receipt: r.receipt, receiptId: r.receipt_id, mrn: r.mrn };
}, 300_000);
afterAll(() => w?.close());

describe("a paid bill of last month", () => {
  it("is found by name, No. RM, bill and receipt number, with its branch and what is left", async () => {
    for (const q of ["cariwati", ` ${paid.mrn} `, paid.number.toLowerCase(), paid.receipt]) expect(await find(w.FO, q), q).toEqual([paid.id]);
    expect((await w.as(w.FO, (db) => findInvoices(db, { query: paid.number })))[0]).toMatchObject({ number: paid.number, state: "issued", outstanding: 0, total: 120_000, branch: "PK1", patient: { name: "Ratna Cariwati" } });
    expect(await find(w.FO, "%%")).toEqual([]); // a sign, not a pattern
  });
  it("by the profile: every bill of the patient at the branch, paid and open, also of a number merged into it", async () => {
    const twin = await w.patient(w.A, w.A.b1, "Ratna C.");
    const open = await bill(w.FO, twin, false);
    const rm = await w.person(w.A, "records_officer", w.A.b1);
    await w.h.admin.query(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Data ganda dari pendaftaran', $4, 'records_officer')`, [w.A.tenantId, paid.pid, twin, rm.staffId]);
    for (const by of [paid.pid, twin]) expect((await w.as(w.MGR, (db) => findInvoices(db, { patientId: by }))).map((x) => [x.id, x.outstanding])).toEqual([[open, 120_000], [paid.id, 0]]);
    expect(await find(w.FO, "cariwati")).toEqual([open, paid.id]);
    expect((await w.as(w.FO2, (db) => findInvoices(db, { patientId: paid.pid })))).toEqual([]);
    expect((await w.as(BFO, (db) => findInvoices(db, { patientId: paid.pid })))).toEqual([]);
  });
  it("another branch and another clinic find nothing; owner and finance find it from everywhere; the auditor by number only, without the name", async () => {
    for (const by of [w.FO2, w.MGR2, BFO]) for (const q of ["cariwati", paid.number, paid.receipt, paid.mrn]) expect(await find(by, q)).toEqual([]);
    for (const by of [w.OWN, w.FIN]) expect(await find(by, paid.receipt)).toEqual([paid.id]);
    expect(await find(w.AU, "cariwati")).toEqual([]);
    const seen = await w.as(w.AU, (db) => findInvoices(db, { query: paid.number }));
    expect(seen[0].patient?.name).toBeNull();
  });
  it("wrong role and wrong words are refused", async () => {
    for (const by of [AP, w.DOC, w.PH]) expect(await code(w.as(by, (db) => findInvoices(db, { query: paid.number })))).toBe("ERR_FORBIDDEN");
    for (const q of ["", "a", "x".repeat(81)]) expect(await why(w.as(w.FO, (db) => findInvoices(db, { query: q })))).toBe("ERR_INVALID_INPUT:query");
  });
});

describe("Ctrl K takes a bill or receipt number", () => {
  const ask = async (by: P, q: string) => { const r = await w.as(by, (db) => findPatients(db, q)); if (!r.ok) throw new Error(r.code); return r; };
  it("the bill, the receipt and the patient; nothing to open at another branch", async () => {
    expect(await ask(w.FO, paid.number.slice(4))).toMatchObject({ bill: { kind: "invoice", id: paid.id, total: 120_000 }, rows: [{ id: paid.pid, invoice: { number: paid.number } }] });
    expect(await ask(w.FO, paid.receipt.toLowerCase())).toMatchObject({ bill: { kind: "receipt", id: paid.receiptId, number: paid.receipt }, rows: [{ id: paid.pid }] });
    expect(await ask(w.FO2, paid.number)).toMatchObject({ rows: [] });
    for (const by of [w.FO2, BFO, w.DOC]) expect((await ask(by, paid.number)).bill, by.role).toBeUndefined(); // the doctor has the patient, not the cashier's page
    expect((await ask(w.DOC, paid.number)).rows[0]).toMatchObject({ id: paid.pid, invoice: { total: null } });
  });
  it("a cashier of two branches standing in the other one reads no amount of this one", async () => {
    const both = await w.person(w.A, "fo_cashier", w.A.b1, w.A.b2);
    expect((await ask({ ...both, branch: w.A.b2 }, paid.number)).rows[0]?.invoice?.total ?? null).toBeNull();
  });
  it("a counter sale without a patient, and the receipt of an Isi Saldo without a bill", async () => {
    const id = await bill(w.FO, null);
    const { number } = await row(`select number from invoices where id = $1`, [id]);
    expect(await ask(w.FO, number)).toMatchObject({ bill: { id }, rows: [] });
    expect(await find(w.FO, number)).toEqual([id]);
    await w.as(w.FO, (db) => topUpBalance(db, key(), paid.pid, null, { method: "cash", amount: 50_000, cashTendered: 50_000 }));
    const r = await row(`select r.id, r.number from receipts r join balance_top_ups u on u.receipt_id = r.id where u.patient_id = $1`, [paid.pid]);
    expect(await ask(w.FO, r.number)).toMatchObject({ bill: { kind: "receipt", id: r.id, total: 50_000 }, rows: [{ id: paid.pid }] });
  });
});
