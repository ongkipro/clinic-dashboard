// T8 (DECIDED-q-tax.md, migration 0339): at a PKP the VAT of value that moves to the patient's balance stays paid. Used for something taxed it is not
// charged twice; paid out it lowers the VAT; used for something exempt nothing is lowered until finance decides. Closed gate: exactly as before.
// VAT owed = every VAT movement of the clinic (subledger 'vat'); the journal follows it entry by entry.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { publish } from "../../src/modules/catalog/catalog";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { payRefund, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { cancelPackage, setPackageContents, topUpBalance } from "../../src/modules/packages/packages";
import { mergePatients, mergeView, unmergeWithMoney } from "../../src/modules/patients/merge/merge";
import { balanceVat, decideBalanceVat, vatPaidPart } from "../../src/modules/tax/balance-vat";
import { setTaxProfile } from "../../src/modules/tax/tax";
import { runOutboxBatch } from "../../src/workers/outbox";
import { dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";
import { signGate } from "../support/gate";

let w: PackageWorld;
let OWN2: P; let RO: P; let BFIN: P;
let taxed: string; let small: string; let exempt: string;
const G = 1_110_000, V = 110_000; // a taxed package and its VAT

async function pkp(own: P) {
  await w.h.admin.query("alter table tax_profile_changes disable trigger tax_profile_changes_guard");
  await w.h.admin.query("alter table tenants disable trigger tenants_tax_guard");
  await w.as(own, (db) => setTaxProfile(db, key(), { isPkp: true, pkpEffectiveFrom: dayAt(1), npwp: "012345678901234", reason: "PKP" }));
  await w.h.admin.query(`update tax_profile_changes set pkp_effective_from = $2::date - 40, changed_at = now() - interval '45 days' where tenant_id = $1`, [own.tenantId, dayAt()]);
  await w.h.admin.query(`update tenants set pkp_effective_from = $2::date - 40 where id = $1`, [own.tenantId, dayAt()]);
  await w.h.admin.query("alter table tax_profile_changes enable always trigger tax_profile_changes_guard");
  await w.h.admin.query("alter table tenants enable always trigger tenants_tax_guard");
}
async function item(kind: "taxable_service" | "exempt_medical", c: string, price: number) {
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "package", code: c }, { name: `Paket ${c}`, tax_category: kind, tax_basis: "Dasar uji", normal_price: price, installments_allowed: true } as never, "Paket baru"));
  await w.as(w.OWN, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: w.facial, count: 1 }]));
  return v.itemId;
}
const cash = (n: number) => ({ method: "cash", amount: n, cashTendered: n });
const saldo = (n: number) => ({ method: "balance", amount: n });
async function buy(pid: string, it: string, pay: object[]) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: it, quantity: 1 }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, pay as never));
  const r = (await w.h.admin.query(`select p.id, p.invoice_line_id from packages p where p.invoice_id = $1`, [invoiceId])).rows[0];
  return { pkg: r.id as string, line: r.invoice_line_id as string, invoiceId };
}
const cancel = (pkg: string, p = w.MGR) => w.as(p, (db) => cancelPackage(db, key(), pkg, "Pasien pindah kota"));
const topUp = (pid: string, n: number) => w.as(w.FO, (db) => topUpBalance(db, key(), pid, w.A.b1, cash(n) as never));
const owed = async () => Number((await w.h.admin.query(`select coalesce(sum(m.amount), 0) v from subledger_movements($1, array['vat']) m`, [w.A.tenantId])).rows[0].v);
const left = (pid: string) => w.as(w.FIN, (db) => vatPaidPart(db, pid));
const moves = async (pid: string) => (await w.h.admin.query(`select m.kind, m.value::int v, m.vat::int t from balance_vat_moves m join balance_accounts a on a.id = m.account_id where a.patient_id = $1 order by m.seq`, [pid])).rows.map((r) => [r.kind, r.v, r.t]);
const account = async (k: string) => Number((await w.h.admin.query(`select coalesce(sum(l.debit - l.credit), 0) s from journal_lines l join ledger_accounts a on a.id = l.account_id where a.tenant_id = $1 and a.key = $2`, [w.A.tenantId, k])).rows[0].s);
async function drain() {
  for (let i = 0; i < 40; i++) {
    const [r] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "t8", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped === 0) return;
  }
}
// the books and the lists of the app say the same: VAT owed, VAT paid on balances, balances
async function agree() {
  await drain();
  expect(await account("vat_payable")).toBe(-(await owed()));
  const s = await w.as(w.FIN, balanceVat);
  expect(await account("vat_paid_balance")).toBe(s.vat + s.pending.reduce((x, p) => x + p.vat, 0));
  const r = await w.as(w.FIN, (db) => rollforward(db, { from: dayAt(-1), to: dayAt() } as never));
  expect(Object.values((r as unknown as { checks: Record<string, { mismatched?: unknown[] }> }).checks).flatMap((c) => c.mismatched ?? [])).toEqual([]);
}

beforeAll(async () => {
  w = await packageWorld();
  OWN2 = await w.person(w.A, "owner"); RO = await w.person(w.A, "records_officer", w.A.b1); BFIN = await w.person(w.B, "finance");
  taxed = await item("taxable_service", "T8-TX", G);
  small = await item("taxable_service", "T8-SM", 333_000);
  exempt = await item("exempt_medical", "T8-EX", 500_000);
  await signGate(w.as, "tax_advice", w.FIN, w.OWN, "2026-12-01");
  await pkp(w.OWN);
}, 300_000);
afterAll(() => w?.close());

describe("VAT of value moved to the balance", () => {
  it("before the clinic switches the rule on, moving to the balance lowers the VAT as it always did", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await buy(pid, taxed, [cash(G)]);
    expect(await owed()).toBe(V);
    await cancel(pkg);
    expect(await owed()).toBe(0);
    expect(await moves(pid)).toEqual([]);
    expect((await w.as(w.FIN, balanceVat)).on).toBe(false);
  });

  it("switched on: a close keeps the VAT, a full use releases it once, the new bill carries its own", async () => {
    await signGate(w.as, "balance_vat_rule", w.FIN, w.OWN, "2026-12-24");
    const before = await owed();
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await buy(pid, taxed, [cash(G)]);
    await cancel(pkg);
    expect(await owed()).toBe(before + V); // still paid
    expect(await left(pid)).toBe(G);
    await buy(pid, taxed, [saldo(G)]);
    expect(await owed()).toBe(before + V); // not twice
    expect(await left(pid)).toBe(0);
    expect(await moves(pid)).toEqual([["held", G, V], ["used", -G, -V]]);
    await agree();
  });

  it("a part used takes its share of the VAT, the last part takes the rest; money without VAT stays behind", async () => {
    const before = await owed();
    const pid = await w.patient(w.A, w.A.b1);
    await topUp(pid, 200_000);
    await cancel((await buy(pid, taxed, [cash(G)])).pkg);
    for (let i = 0; i < 3; i++) await buy(pid, small, [saldo(333_000)]); // 33,000 VAT each
    expect(await left(pid)).toBe(G - 999_000);
    expect(await owed()).toBe(before + V);
    await buy(pid, small, [saldo(311_000), cash(22_000)]); // the last 111,000 with VAT and the 200,000 without
    expect(await left(pid)).toBe(0);
    expect(await owed()).toBe(before + 4 * 33_000);
    expect((await moves(pid)).map((m) => m[2]).reduce((x: number, y) => x + (y as number), 0)).toBe(0);
    await agree();
  });

  it("a refund paid in money lowers the VAT; a refund to the balance does not", async () => {
    const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "T8-SVC" }, {
      name: "Layanan Uji", tax_category: "taxable_service", tax_basis: "Dasar uji", normal_price: G, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Baru"));
    if (v.approvalId) await w.as(w.FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    const before = await owed();
    for (const destination of ["balance", "cash"] as const) {
      const pid = await w.patient(w.A, w.A.b1);
      const { v: visitId } = await w.visitWith(pid, w.A.b1, [v.versionId]);
      const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId }));
      await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: v.itemId, quantity: 1 }]));
      await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [cash(G)] as never));
      const line = (await w.h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string;
      const r = await w.as(w.MGR, (db) => requestRefund(db, key(), line, { amount: G, destination, reason: "Pasien batal, belum dilayani" }));
      if (r.approval_id) await w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, true));
      if (destination === "cash") {
        await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "cash"));
        expect(await moves(pid)).toEqual([["held", G, V], ["refunded", -G, -V]]);
      } else expect(await left(pid)).toBe(G);
      expect(await owed()).toBe(before + V); // the balance one is still paid; the cash one is lowered
    }
    await agree();
  });

  it("used for something exempt: money without VAT goes first, nothing is lowered, finance decides once with a reason", async () => {
    const before = await owed();
    const pid = await w.patient(w.A, w.A.b1);
    await topUp(pid, 100_000);
    await cancel((await buy(pid, taxed, [cash(G)])).pkg);
    await buy(pid, exempt, [saldo(500_000)]);
    expect(await moves(pid)).toEqual([["held", G, V], ["exempt", -400_000, -39_639]]);
    expect(await owed()).toBe(before + V);
    await agree();
    const s = await w.as(w.FIN, balanceVat);
    expect(s.pending).toHaveLength(1);
    expect(s.pending[0]).toMatchObject({ value: 400_000, vat: 39_639, branch: "PK1" });
    expect(JSON.stringify(s)).not.toMatch(/Pasien Paket|Paket T8/); // no name, no treatment
    const id = s.pending[0].id;
    for (const p of [w.AU, w.MGR, w.FO]) expect(await why(w.as(p, (db) => decideBalanceVat(db, key(), id, "lowered", "Pembetulan SPT")))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(BFIN, (db) => decideBalanceVat(db, key(), id, "lowered", "Pembetulan SPT")))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.FIN, (db) => decideBalanceVat(db, key(), id, "lowered", " ")))).toMatch(/^ERR_INVALID_INPUT/);
    const k = key();
    const [x, y] = await Promise.all([0, 1].map(() => w.as(w.FIN, (db) => decideBalanceVat(db, k, id, "lowered", "Pembetulan SPT Desember"))));
    expect(x.id).toBe(y.id);
    expect(await why(w.as(w.OWN, (db) => decideBalanceVat(db, key(), id, "cost", "Dicatat biaya")))).toBe("ERR_VERSION_CONFLICT:already_decided");
    expect(await owed()).toBe(before + V - 39_639);
    // the next one as a cost: the VAT stays owed
    await buy(pid, exempt, [saldo(500_000)]);
    const p2 = (await w.as(w.FIN, balanceVat)).pending[0];
    await w.as(OWN2, (db) => decideBalanceVat(db, key(), p2.id, "cost", "Selisih kecil, dicatat biaya"));
    expect(await owed()).toBe(before + V - 39_639);
    expect((await w.as(w.FIN, balanceVat)).decided.map((d) => d.decision)).toEqual(["cost", "lowered"]);
    await agree();
  });

  it("a wrong merge taken back gives each person the VAT-paid part that is hers", async () => {
    const before = await owed();
    const kept = await w.patient(w.A, w.A.b1, "Rani Uji"), dup = await w.patient(w.A, w.A.b1, "Sari Uji");
    await cancel((await buy(kept, small, [cash(333_000)])).pkg);
    const theirs = await buy(dup, taxed, [cash(G)]);
    const { mergeId } = await w.as(RO, (db) => mergePatients(db, key(), kept, dup, "Dua orang yang sama menurut catatan"));
    await cancel(theirs.pkg); // moves to the kept person's balance
    expect(await left(kept)).toBe(333_000 + G);
    const v = await w.as(RO, (db) => mergeView(db, mergeId, []));
    await w.as(RO, (db) => unmergeWithMoney(db, key(), mergeId, "Dua orang yang berbeda, salah digabung", [], v.outcome!.stamp));
    expect(await left(kept)).toBe(333_000);
    expect(await left(dup)).toBe(G);
    // the part still knows its package and its owner, for a refund of that package or another merge
    expect((await w.h.admin.query(`select l.source_id, l.patient_id from balance_accounts a cross join lateral balance_vat_lots(a.tenant_id, a.id) l where a.patient_id = $1`, [dup])).rows)
      .toEqual([{ source_id: theirs.pkg, patient_id: dup }]);
    expect(await owed()).toBe(before + 33_000 + V);
    await buy(dup, taxed, [saldo(G)]);
    expect(await owed()).toBe(before + 33_000 + V);
    await agree();
  });

  it("a round amount leaves no rupiah to decide; a DP without VAT taken back never lowers the VAT of a package", async () => {
    const round = await item("taxable_service", "T8-RD", 1_000_000); // VAT 99,099: 999,999.45 back again
    const pid = await w.patient(w.A, w.A.b1);
    await cancel((await buy(pid, round, [cash(1_000_000)])).pkg);
    await buy(pid, round, [saldo(1_000_000)]);
    expect(await moves(pid)).toEqual([["held", 1_000_000, 99_099], ["used", -1_000_000, -99_099]]);
    await agree();

    const other = await w.patient(w.A, w.A.b1);
    await cancel((await buy(other, taxed, [cash(G)])).pkg);
    const c = w.h.admin;
    try {
      await c.query("begin");
      await c.query(`select balance_post($1, $2, $3, 'dp_correction_undo', -300000, jsonb_build_object('source_kind', 'booking_deposit', 'source_id', uuid_generate_v7()), 'dp_undo_test', $4, 'owner')`, [w.A.tenantId, other, w.A.b1, w.OWN.staffId]);
      await c.query("set constraints all immediate");
      expect((await c.query(`select m.kind, m.value::int v from balance_vat_moves m join balance_accounts a on a.id = m.account_id where a.patient_id = $1 order by m.seq`, [other])).rows)
        .toEqual([{ kind: "held", v: G }, { kind: "exempt", v: -300_000 }]);
    } finally {
      await c.query("rollback");
    }
  });

  it("a bill of taxed and exempt lines paid from the balance in three parts leaves no rupiah of rounding to decide", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    await cancel((await buy(pid, await item("taxable_service", "T8-RC", 100_000), [cash(100_000)])).pkg);
    await topUp(pid, 200_000);
    const c = w.h.admin;
    const pay = (await c.query(`select id from payments where patient_id = $1 order by received_at desc limit 1`, [pid])).rows[0].id;
    try {
      await c.query("begin");
      await c.query("alter table balance_entries disable trigger balance_entries_guard; drop index balance_entries_payment_key"); // three uses beside one payment, rolled back
      // the share balance_vat_taxed_part reads for a third of a receivable of 300.000 with 100.000 taxed
      await c.query(`create or replace function balance_vat_taxed_part(p_tenant uuid, p_payment uuid) returns bigint language sql stable set search_path = pg_catalog, pg_temp as 'select (100000::bigint * 100000 / 300000)'`);
      for (const n of [1, 2, 3])
        await c.query(`select balance_post($1, $2, $3, 'use', -100000, jsonb_build_object('payment_id', $4::uuid), $5, $6, 'fo_cashier')`, [w.A.tenantId, pid, w.A.b1, pay, `vat_parts_${n}`, w.FO.staffId]);
      await c.query("set constraints all immediate");
      const rows = (await c.query(`select m.kind, m.value::int v from balance_vat_moves m join balance_accounts a on a.id = m.account_id where a.patient_id = $1 order by m.seq`, [pid])).rows;
      expect(rows.filter((r) => r.kind === "exempt")).toEqual([]);
      expect(rows.reduce((x, r) => x + r.v, 0)).toBe(0);
    } finally {
      await c.query("rollback");
    }
  });

  it("withdrawn: nothing new is kept, what was kept is still released; rows are never changed; a non-member reads nothing", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    await cancel((await buy(pid, small, [cash(333_000)])).pkg);
    const before = await owed();
    const it2 = (await w.h.admin.query(`select i.id, f.id file from evidence_items i join evidence_files f on f.item_id = i.id where i.tenant_id = $1 and i.obligation_key = 'balance_vat_rule'`, [w.A.tenantId])).rows[0];
    await w.as(w.OWN, (db) => db.query(`select evidence_decide($1, $2, 'revoked', 'Kembali ke cara lama', null)`, [it2.id, it2.file]));
    await buy(pid, small, [saldo(333_000)]);
    expect(await owed()).toBe(before);
    const other = await buy(pid, small, [cash(333_000)]);
    await cancel(other.pkg);
    expect(await owed()).toBe(before);
    expect(await left(pid)).toBe(0);
    await agree();
    await expect(w.h.admin.query(`update balance_vat_moves set vat = 1`)).rejects.toThrow();
    await expect(w.h.admin.query(`delete from balance_vat_moves`)).rejects.toThrow();
    expect((await w.as(w.DOC, (db) => db.query(`select count(*)::int n from balance_vat_moves`))).rows[0].n).toBe(0);
    expect((await w.as(BFIN, (db) => db.query(`select count(*)::int n from balance_vat_moves`))).rows[0].n).toBe(0);
    expect(await why(w.as(w.FO, balanceVat))).toMatch(/^ERR_FORBIDDEN/);
  });
});
