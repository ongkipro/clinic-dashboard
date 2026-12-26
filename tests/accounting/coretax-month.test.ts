// T7 (DECIDED-q-tax.md, migration 0346): the Coretax file follows the month of the payment or of the service, whichever was first: one row per bill line and
// month, read from the VAT the app recorded. File less returns = the VAT of the books, month by month. A month exported by the month of the bill keeps
// that rule, and its bills are not reported twice. With T8: a balance that carries its VAT makes no second row; only a payout is a return.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { coretaxStatus, exportCoretax, type DocKind } from "../../src/modules/accounting/coretax/coretax";
import { publish } from "../../src/modules/catalog/catalog";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { payRefund } from "../../src/modules/cashier/receivables/receivables";
import { requestPayout } from "../../src/modules/cashier/refunds/refunds";
import { cancelPackage, setPackageContents } from "../../src/modules/packages/packages";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { setTaxProfile } from "../../src/modules/tax/tax";
import { dayAt, key, type P, type PackageWorld, packageWorld } from "../packages/package-world";
import { signGate } from "../support/gate";

let w: PackageWorld;
let taxed: string; let small: string; let exempt: string;
const G = 1_110_000, V = 110_000;
const now = () => dayAt().slice(0, 7);
const prev = () => { const d = new Date(`${now()}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };
async function surgery(table: string, set: string, where: string, args: unknown[]) {
  const tr = (await w.h.admin.query(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal and tgenabled <> 'D'`, [table])).rows.map((r) => r.tgname as string);
  for (const t of tr) await w.h.admin.query(`alter table ${table} disable trigger ${t}`);
  try { await w.h.admin.query(`update ${table} set ${set} where ${where}`, args); } finally { for (const t of tr) await w.h.admin.query(`alter table ${table} enable always trigger ${t}`); }
}
async function item(kind: string, c: string, price: number) {
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "package", code: c }, { name: `Paket ${c}`, tax_category: kind, tax_basis: "Dasar uji", normal_price: price, installments_allowed: true, min_dp_pct: 10 } as never, "Paket baru"));
  await w.as(w.OWN, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: w.facial, count: 2 }]));
  return v.itemId;
}
const cash = (n: number) => ({ method: "cash", amount: n, cashTendered: n });
const pay = (invoiceId: string, t: object[]) => w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, t as never));
async function buy(pid: string, it: string, t: object[]) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: it, quantity: 1 }]));
  await pay(invoiceId, t);
  const r = (await w.h.admin.query(`select i.number, p.id, p.invoice_line_id line from packages p join invoices i on i.id = p.invoice_id where p.invoice_id = $1`, [invoiceId])).rows[0];
  return { invoiceId, number: r.number as string, pkg: r.id as string, line: r.line as string };
}
const cancel = (pkg: string) => w.as(w.MGR, (db) => cancelPackage(db, key(), pkg, "Pasien pindah kota"));
type Row = { info: string; vat: number; base: number; day: string };
async function file(period: string, kind: DocKind = "retail", p: P = w.FIN): Promise<Row[]> {
  const r = await w.as(p, (db) => exportCoretax(db, { period, kind }));
  if (!r.ok) { expect(r.refused).toBe("empty"); return []; }
  expect(r.xml).not.toMatch(/Pasien Paket|Paket CM/);
  const tag = (x: string, t: string) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(x)?.[1] ?? "";
  return kind === "retail"
    ? [...r.xml.matchAll(/<RetailInvoice>[\s\S]*?<\/RetailInvoice>/g)].map(([x]) => ({ info: tag(x, "Info"), vat: Number(tag(x, "VAT")), base: Number(tag(x, "TaxBaseSellingPrice")), day: tag(x, "TransactionDate") }))
    : [...r.xml.matchAll(/<OutputReturnData>[\s\S]*?<\/OutputReturnData>/g)].map(([x]) => ({ info: tag(x, "DocumentNumber"), vat: Number(tag(x, "ReturnVAT")), base: Number(tag(x, "ReturnTaxBase")), day: tag(x, "DocumentDate") }));
}
// the two files of a month against the VAT the books recorded in it
async function same(period: string) {
  const s = await w.as(w.FIN, (db) => coretaxStatus(db, period));
  expect(s.docs.retail.vat - s.docs.retur.vat).toBe(s.months!.recorded);
}
const of = (rows: Row[], n: string) => rows.filter((r) => r.info.startsWith(n));

beforeAll(async () => {
  w = await packageWorld();
  taxed = await item("taxable_service", "CM-TX", G);
  small = await item("taxable_service", "CM-SM", 333_000);
  exempt = await item("exempt_medical", "CM-EX", 500_000);
  await signGate(w.as, "tax_advice", w.FIN, w.OWN, "2026-12-01");
  await signGate(w.as, "coretax_retail_advice", w.FIN, w.OWN, "2026-12-01");
  for (const t of ["tax_profile_changes", "tenants"]) await w.h.admin.query(`alter table ${t} disable trigger ${t === "tenants" ? "tenants_tax_guard" : "tax_profile_changes_guard"}`);
  await w.as(w.OWN, (db) => setTaxProfile(db, key(), { isPkp: true, pkpEffectiveFrom: dayAt(1), npwp: "012345678901234", reason: "PKP" }));
  await w.h.admin.query(`update tax_profile_changes set pkp_effective_from = $2::date - 90, changed_at = now() - interval '95 days' where tenant_id = $1`, [w.A.tenantId, dayAt()]);
  await w.h.admin.query(`update tenants set pkp_effective_from = $2::date - 90 where id = $1`, [w.A.tenantId, dayAt()]);
  for (const t of ["tax_profile_changes", "tenants"]) await w.h.admin.query(`alter table ${t} enable always trigger ${t === "tenants" ? "tenants_tax_guard" : "tax_profile_changes_guard"}`);
}, 300_000);
afterAll(() => w?.close());

describe("the month of the money", () => {
  it("a bill paid in parts over two months is one row in each, together exactly the bill; an unpaid bill is in no file; an exempt one has no VAT", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const a = await buy(pid, taxed, [cash(600_000)]);
    const day = `${prev()}-20`;
    await surgery("invoices", "issued_at = $2::timestamptz, created_at = $2::timestamptz", "id = $1", [a.invoiceId, `${day} 10:00+07`]);
    await surgery("payment_allocations", "created_at = $2::timestamptz", "invoice_line_id = $1", [a.line, `${day} 10:00+07`]);
    await pay(a.invoiceId, [cash(510_000)]);
    const [x, y] = [of(await file(prev()), a.number), of(await file(now()), a.number)];
    expect([x.length, y.length]).toEqual([1, 1]);
    expect(x[0]).toMatchObject({ info: `${a.number}/1`, day });
    expect(x[0].vat + y[0].vat).toBe(V);
    expect(x[0].base + y[0].base).toBe(G - V);
    expect(x[0].vat).toBe(59_459);
    const free = await buy(pid, exempt, [cash(500_000)]);
    expect(of(await file(now()), free.number)).toEqual([expect.objectContaining({ vat: 0, base: 500_000 })]);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: taxed, quantity: 1 }]));
    const unpaid = (await w.h.admin.query(`select number from invoices where id = $1`, [invoiceId])).rows[0].number as string;
    expect(of(await file(now()), unpaid)).toEqual([]);
    await same(prev()); await same(now());
  });

  it("before T8 is switched on a close in a later month is a return of the bill line; in the same month nothing is left", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const a = await buy(pid, taxed, [cash(G)]);
    await cancel(a.pkg);
    expect(of(await file(now()), a.number)).toEqual([]);
    const b = await buy(pid, taxed, [cash(G)]);
    await surgery("invoices", "issued_at = $2::timestamptz", "id = $1", [b.invoiceId, `${prev()}-20 10:00+07`]);
    await surgery("payment_allocations", "created_at = $2::timestamptz", "invoice_line_id = $1", [b.line, `${prev()}-20 10:00+07`]);
    await cancel(b.pkg);
    expect(of(await file(prev()), b.number)).toHaveLength(1);
    expect(of(await file(now(), "retur"), b.number)).toEqual([expect.objectContaining({ vat: V, base: G - V })]);
    await same(prev()); await same(now());
  });

  it("T8: a balance that carries its VAT pays a taxed bill without a second row; a payout is one return under the first bill", async () => {
    await signGate(w.as, "balance_vat_rule", w.FIN, w.OWN, "2026-12-24");
    const pid = await w.patient(w.A, w.A.b1);
    const a = await buy(pid, taxed, [cash(G)]);
    await cancel(a.pkg);
    expect(of(await file(now()), a.number)).toEqual([expect.objectContaining({ vat: V })]); // still reported
    const b = await buy(pid, small, [{ method: "balance", amount: 333_000 }]);
    expect(of(await file(now()), b.number)).toEqual([]);
    const c = await buy(pid, small, [{ method: "balance", amount: 200_000 }, cash(133_000)]);
    const mixed = of(await file(now()), c.number);
    expect(mixed).toHaveLength(1);
    expect(Math.abs(mixed[0].vat - Math.round(133_000 * 11 / 111))).toBeLessThanOrEqual(1);
    await same(now());
    const r = await w.as(w.MGR, (db) => requestPayout(db, key(), pid, w.A.b1, { amount: 577_000, cause: "patient", reason: "Pasien minta uangnya kembali" } as never));
    const ap = r.approval_id;
    if (ap) await w.as(w.OWN, (db) => decideApproval(db, ap, true));
    await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "cash"));
    const back = of(await file(now(), "retur"), a.number);
    expect(back).toHaveLength(1);
    expect(back[0].vat).toBe(V - (await w.h.admin.query(`select -sum(vat)::int v from balance_vat_moves m join balance_accounts x on x.id = m.account_id where x.patient_id = $1 and m.kind = 'used'`, [pid])).rows[0].v);
    await same(now());
  });

  it("0407: several parts of a balance and several payouts lose no rupiah; a package from before the app is its own document; a clinic that left PKP still files a return", async () => {
    const [p1, p2, p3] = [await w.patient(w.A, w.A.b1), await w.patient(w.A, w.A.b1), await w.patient(w.A, w.A.b1)];
    const payout = async (pid: string, amount: number, by: "cash" | "transfer" = "cash") => {
      const r = await w.as(w.MGR, (db) => requestPayout(db, key(), pid, w.A.b1, { amount, cause: "patient", reason: "Pasien minta uangnya kembali" } as never));
      if (r.approval_id) await w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, true));
      await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, by, by === "transfer" ? { bank: "BCA", reference: "TRF-0407" } : undefined));
    };
    // three balances of 106 carry 11 each, the bill of 318 they pay carries 32: the rupiah left over is a return
    const [tiny, three] = [await item("taxable_service", "CM-T1", 106), await item("taxable_service", "CM-T3", 318)];
    for (let i = 0; i < 3; i++) await cancel((await buy(p1, tiny, [cash(106)])).pkg);
    await buy(p1, three, [{ method: "balance", amount: 318 }]);
    await same(now());
    // one package paid out in three parts
    const a = await buy(p2, taxed, [cash(G)]);
    await cancel(a.pkg);
    for (const n of [300_000, 300_000, 510_000]) await payout(p2, n);
    const back = of(await file(now(), "retur"), a.number);
    expect([back.length, back.reduce((t, r) => t + r.vat, 0), back.reduce((t, r) => t + r.base, 0)]).toEqual([3, V, G - V]);
    // a package without a bill line of the app: closed to the balance nothing is returned, its payout is
    const old = await buy(p3, small, [cash(333_000)]);
    await cancel(old.pkg);
    await surgery("packages", "invoice_line_id = null, invoice_id = null, restored_from_id = $2", "id = $1", [old.pkg, a.pkg]);
    const doc = `PAKET-${old.pkg.replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    expect(of(await file(now(), "retur"), doc)).toEqual([]);
    await same(now());
    await payout(p3, 333_000, "transfer"); // no payment of the app behind it
    expect(of(await file(now(), "retur"), doc)).toEqual([expect.objectContaining({ vat: 33_000 })]);
    await same(now());
    // no longer PKP: a month that holds only this return is still filed, a month with nothing is not
    const block = async (m: string) => (await w.h.admin.query(`select coretax_block($1, $2) as b`, [w.A.tenantId, m])).rows[0].b as string | null;
    const e = (await w.h.admin.query(`select id, effective_at::text as at from vat_events where tenant_id = $1 order by created_at desc, id desc limit 1`, [w.A.tenantId])).rows[0];
    const pkp = (await w.h.admin.query(`select pkp_effective_from::text as d from tenants where id = $1`, [w.A.tenantId])).rows[0].d;
    await surgery("vat_events", "effective_at = $2::timestamptz", "id = $1", [e.id, "2023-05-10 10:00+07"]);
    await surgery("tenants", "is_pkp = false, pkp_effective_from = null", "id = $1", [w.A.tenantId]);
    try {
      expect((await w.h.admin.query(`select count(*)::int as n from coretax_rows($1, '2023-05')`, [w.A.tenantId])).rows[0].n).toBe(0);
      expect(await block("2023-05")).not.toBe("not_pkp");
      expect(await block("2023-04")).toBe("not_pkp");
    } finally {
      await surgery("tenants", "is_pkp = true, pkp_effective_from = $2::date", "id = $1", [w.A.tenantId, pkp]);
      await surgery("vat_events", "effective_at = $2::timestamptz", "id = $1", [e.id, e.at]);
    }
  });

  it("outside review 025: one payout of the VAT of two bills is two returns, each with a number of its own", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const [a, b] = [await buy(pid, taxed, [cash(G)]), await buy(pid, small, [cash(333_000)])];
    await cancel(a.pkg); await cancel(b.pkg);
    const r = await w.as(w.MGR, (db) => requestPayout(db, key(), pid, w.A.b1, { amount: G + 333_000, cause: "patient", reason: "Pasien minta uangnya kembali" } as never));
    if (r.approval_id) await w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, true));
    await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "cash"));
    const x = await w.as(w.FIN, (db) => exportCoretax(db, { period: now(), kind: "retur" }));
    if (!x.ok) throw new Error(x.refused);
    const rows = [...x.xml.matchAll(/<OutputReturnData><DocumentNumber>([^<]*)<\/DocumentNumber><ReturnDocumentNumber>([^<]*)</g)].filter((m) => m[2].startsWith(`RTR-${r.refund_id}`));
    expect(rows.map((m) => m[1]).sort()).toEqual([a.number, b.number].sort());
    expect(rows.map((m) => m[2]).sort()).toEqual([`RTR-${r.refund_id}`, `RTR-${r.refund_id}-2`]);
    await same(now());
  });

  it("a month exported by the month of the bill keeps that rule; its bill is not filed again when it is paid later, only what lowers it", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: small, quantity: 1 }]));
    await surgery("invoices", "issued_at = $2::timestamptz", "id = $1", [invoiceId, `${prev()}-21 10:00+07`]);
    const r = (await w.h.admin.query(`select i.number, p.id from packages p join invoices i on i.id = p.invoice_id where i.id = $1`, [invoiceId])).rows[0];
    expect(of(await file(prev()), r.number)).toEqual([]); // by the money: nothing yet
    await w.h.admin.query(`insert into coretax_exports (tenant_id, period, doc_kind, sha256, row_count, tax_base_total, vat_total, exported_by, exported_as) values ($1, $2, 'retail', repeat('0', 64), 1, 1, 0, $3, 'finance')`,
      [w.A.tenantId, prev(), w.FIN.staffId]);
    expect(of(await file(prev()), r.number)).toEqual([expect.objectContaining({ vat: 33_000 })]);
    await pay(invoiceId, [cash(333_000)]);
    expect(of(await file(now()), r.number)).toEqual([]);
    const s = await w.as(w.AU, (db) => coretaxStatus(db, prev()));
    expect([s.basis, s.billed_until, (await w.as(w.AU, (db) => coretaxStatus(db, now()))).basis]).toEqual(["billed", prev(), "recorded"]);
    expect(new Set(s.history.map((h) => `${h.period === prev()}:${h.basis}`))).toEqual(new Set(["true:billed", "true:recorded", "false:recorded"]));
    await w.as(w.OWN, (db) => db.query(`select evidence_decide(i.id, f.id, 'revoked', 'Kembali ke cara lama', null) from evidence_items i join evidence_files f on f.item_id = i.id where i.obligation_key = 'balance_vat_rule'`));
    await cancel(r.id);
    expect(of(await file(now(), "retur"), r.number)).toEqual([expect.objectContaining({ vat: 33_000, base: 300_000 })]);
  });
});
