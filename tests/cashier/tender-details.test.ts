// q-market-3 and q-market-4 (migration tender_details): a card instalment is a detail of an EDC payment by credit card; "Paylater" is a tender the owner
// switches on (SET-14), with a provider and a reference that pays once, waiting in Kliring gateway, and going back through the provider only.
// Refusals of role, branch and clinic, double submit, journal and sub-ledger. Synthetic data (MIG-2); no provider is called.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { settlementDesk } from "../../src/modules/accounting/cash/bank";
import { recordGatewaySettlement, rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { subjectView } from "../../src/app/(app)/persetujuan/subject-model";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { approvalSubject } from "../../src/modules/approvals/inbox";
import { patientBalance } from "../../src/modules/balance/balance";
import { getReceipt, issueKasirInvoice, kasirInvoice, openKasirInvoice, receivePayment, type Tender } from "../../src/modules/cashier/kasir/kasir";
import { cardDetails, instalmentOf, INSTALMENT_MONTHS, PAYLATER_PROVIDERS } from "../../src/modules/cashier/kasir/tender";
import { payRefund, refundOptions, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { payoutOptions, refundDetail, requestPayout, takeOffLine } from "../../src/modules/cashier/refunds/refunds";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry";
import { packageExtension, restorePackage } from "../../src/modules/packages/extension";
import { cancelPackage, decideSubstitution, interruptedToBalance, requestSubstitution, topUpBalance } from "../../src/modules/packages/packages";
import { answerReversal, decideReversal, requestReversal } from "../../src/modules/packages/reversal";
import { changeSetting } from "../../src/modules/settings/settings";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { runOutboxBatch } from "../../src/workers/outbox";
import { dayAt, key, type P, packageWorld, why } from "../packages/package-world";
import { before0634 } from "../support/before-0634";

let w: Awaited<ReturnType<typeof packageWorld>>;
let serum: string, toner: string, BFIN: P, BFO: P;
let n = 0;
const ref = () => `KRD-${Date.now()}-${++n}`;
async function product(c: string, price: number) {
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "product", code: c }, { name: c, tax_category: "non_object", tax_basis: "Barang", normal_price: price } as never, "Produk"));
  await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: v.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  return v.itemId;
}
const methods = (metode: string[]) => w.as(w.OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode, provider: "mock", link_jam: 24 }, reason: "Uji metode bayar" }));
const ALL = ["tunai", "qris", "edc", "transfer", "saldo", "paylater"];
async function bill(items: string[] = [serum], pid?: string) {
  const patientId = pid ?? (await w.patient(w.A, w.A.b1));
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, items.map((itemId) => ({ itemId, quantity: 1 }))));
  return { inv: invoiceId, pid: patientId };
}
const pay = (inv: string, tenders: Tender[], by = w.FO, k = key()) => w.as(by, (db) => receivePayment(db, k, inv, tenders));
const later = (amount: number, provider = "Kredivo", reference = ref()): Tender => ({ method: "paylater", amount, details: { provider, reference } });
const card = (amount: number, d: Record<string, string>): Tender => ({ method: "edc", amount, details: d });
const cash = (amount: number): Tender => ({ method: "cash", amount, cashTendered: amount });
const line = async (inv: string, i = 0) => (await w.as(w.FO, (db) => refundOptions(db, inv))).lines[i];
const q = async (sql: string, args: unknown[]) => (await w.h.admin.query(sql, args)).rows;
async function approved(lineId: string, amount: number) {
  const r = await w.as(w.FO, (db) => requestRefund(db, key(), lineId, { amount, destination: "cash", cause: "patient", reason: "Pasien batal" }));
  await w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, true));
  return r;
}
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [x] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "tnd", limit: 200, leaseSeconds: 5 });
    if (x.done + x.skipped + x.failed === 0) break;
  }
}
const ledger = async (account: string) => Number((await q(`select coalesce(sum(l.debit - l.credit), 0)::bigint b from journal_lines l join ledger_accounts a on a.id = l.account_id
  where l.tenant_id = $1 and a.key = $2`, [w.A.tenantId, account]))[0].b);
const clearing = async () => (await w.as(w.FIN, (db) => rollforward(db, { from: dayAt(-1), to: dayAt() }))).ledgers.gateway_clearing.by_dim;

beforeAll(async () => {
  w = await packageWorld();
  BFIN = await w.person(w.B, "finance"); BFO = await w.person(w.B, "fo_cashier", w.B.b1);
  serum = await product("TND-SRM", 1_000_000);
  toner = await product("TND-TNR", 500_000);
}, 300_000);
afterAll(() => w?.close());

describe("the lists are the same in the database and in the forms", () => {
  it("months and providers", async () => {
    const [r] = await q(`select card_instalment_months() m, paylater_providers() p`, []);
    expect(r).toEqual({ m: [...INSTALMENT_MONTHS], p: [...PAYLATER_PROVIDERS] });
    expect(instalmentOf("edc", "Debit", "6")).toBeUndefined();
    expect(instalmentOf("edc", "Kredit", "24")).toBeUndefined();
    expect(cardDetails("edc", "Kredit", "penuh")).toEqual({ card_type: "Kredit" });
    expect(cardDetails("edc", "Kredit", "6")).toEqual({ card_type: "Kredit", instalment_months: "6" });
    expect(cardDetails("transfer", "Kredit", "6")).toEqual({});
  });
});

describe("cicilan kartu", () => {
  it("the bill is paid in full today; the term is on the receipt and in the period's split", async () => {
    const { inv } = await bill();
    const r = await pay(inv, [card(1_000_000, { card_type: "Kredit", bank: "BCA", instalment_months: "6" })]);
    expect(r.outstanding).toBe(0);
    const d = await w.as(w.FO, (db) => kasirInvoice(db, inv));
    expect(d.receipts[0].payments[0]).toMatchObject({ method: "edc", instalment_months: "6", provider: null });
    expect((await w.as(w.FO, (db) => getReceipt(db, r.receipt_id))).body).toContain("EDC cicilan kartu 6 bulan");
    const desk = await w.as(w.FIN, (db) => settlementDesk(db, { from: dayAt(), to: dayAt(), branchId: null }));
    expect(desk.split).toContainEqual({ branch_id: w.A.b1, method: "edc", label: "6", count: 1, amount: 1_000_000 });
  });
  it("only a credit card in the EDC, only 3, 6 or 12 months", async () => {
    const { inv } = await bill();
    const no = "ERR_INVALID_INPUT:card_instalment";
    expect(await why(pay(inv, [card(1_000_000, { card_type: "Debit", instalment_months: "6" })]))).toBe(no);
    expect(await why(pay(inv, [card(1_000_000, { instalment_months: "6" })]))).toBe(no);
    expect(await why(pay(inv, [card(1_000_000, { card_type: "Kredit", instalment_months: "24" })]))).toBe(no);
    expect(await why(pay(inv, [{ method: "transfer", amount: 1_000_000, details: { card_type: "Kredit", instalment_months: "6" } }]))).toBe(no);
    expect(await why(pay(inv, [card(1_000_000, { card_type: "Kredit" })]))).toBe("ok");
  });
  it("Isi Saldo takes the same detail and the same refusal", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const up = (details: Record<string, string>) => w.as(w.FO, (db) => topUpBalance(db, key(), pid, w.A.b1, { method: "edc", amount: 600_000, details }));
    expect(await why(up({ card_type: "Debit", instalment_months: "3" }))).toBe("ERR_INVALID_INPUT:card_instalment");
    const r = await up({ card_type: "Kredit", instalment_months: "3" });
    expect((await w.as(w.FO, (db) => getReceipt(db, r.receipt_id))).body).toContain("EDC cicilan kartu 3 bulan");
  });
});

describe("paylater", () => {
  it("is not offered and is refused until the owner switches it on", async () => {
    const { inv } = await bill();
    const offered = async () => (await w.as(w.FO, (db) => kasirInvoice(db, inv))).tenders.map((t) => t.method);
    expect(await offered()).not.toContain("paylater");
    expect(await why(pay(inv, [later(1_000_000)]))).toBe("ERR_NOT_AVAILABLE:method_disabled");
    await methods(ALL);
    expect(await offered()).toContain("paylater");
    const other = await w.as(w.BOWN, (db) => db.query(`select kasir_method_enabled('paylater', now()) e`)).catch(() => null);
    expect(other?.rows[0].e ?? false).toBe(false);
  });
  it("provider, reference, and one payment per reference and provider; the same key answers once", async () => {
    const { inv } = await bill();
    expect(await why(pay(inv, [{ method: "paylater", amount: 1_000_000 }]))).toBe("ERR_INVALID_INPUT:paylater_provider");
    expect(await why(pay(inv, [later(1_000_000, "Pinjol Lain")]))).toBe("ERR_INVALID_INPUT:paylater_provider");
    expect(await why(pay(inv, [later(1_000_000, "Kredivo", "ab")]))).toBe("ERR_INVALID_INPUT:paylater_reference");
    expect(await why(pay(inv, [{ method: "paylater", amount: 1_000_000, details: { provider: "Kredivo", reference: ref(), bank: "BCA" } }]))).toBe("ERR_INVALID_INPUT:paylater_reference");
    expect(await why(pay(inv, [{ method: "transfer", amount: 1_000_000, details: { provider: "Kredivo" } }]))).toBe("ERR_INVALID_INPUT:paylater_provider");
    const code = ref(), k = key();
    const first = await pay(inv, [later(400_000, "Kredivo", code)], w.FO, k);
    expect((await pay(inv, [later(400_000, "Kredivo", code)], w.FO, k)).receipt_id).toBe(first.receipt_id);
    expect(await why(pay(inv, [later(600_000, "Kredivo", code.toLowerCase())]))).toBe("ERR_INVALID_INPUT:paylater_reference_used");
    const twice = ref();
    expect(await why(pay(inv, [later(300_000, "Atome", twice), later(300_000, "Atome", twice)]))).toBe("ERR_INVALID_INPUT:paylater_reference_used");
    expect(await why(pay(inv, [later(600_000, "Atome", code)]))).toBe("ok"); // another provider's numbers are its own
    expect(Number((await q(`select count(*) c from payments where invoice_id = $1`, [inv]))[0].c)).toBe(2);
    expect((await w.as(w.FO, (db) => getReceipt(db, first.receipt_id))).body).toContain(`Paylater Kredivo (Ref ${code})`);
  });
  it("another branch, another clinic and a role without the cashier are refused", async () => {
    const { inv } = await bill();
    expect(await why(pay(inv, [later(1_000_000)], w.FO2))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(pay(inv, [later(1_000_000)], BFO))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(pay(inv, [later(1_000_000)], w.BC))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("not for Isi Saldo", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    expect(await why(w.as(w.FO, (db) => topUpBalance(db, key(), pid, w.A.b1, { method: "paylater" as never, amount: 100_000 })))).toMatch(/^ERR_INVALID_INPUT/);
  });
});

describe("paylater money: waits at the provider, is settled, goes back through the provider", () => {
  it("clearing, payout and refund agree in the journal and in the sub-ledger; never cash, transfer or Saldo", async () => {
    await drain();
    const before = (await clearing()).paylater ?? 0;
    expect(await ledger("gateway_clearing")).toBe(Object.values(await clearing()).reduce((s, x) => s + x, 0));
    const { inv, pid } = await bill([serum, toner]);
    await pay(inv, [later(1_000_000), cash(500_000)]);
    await drain();
    expect((await clearing()).paylater).toBe(before + 1_000_000);

    const l = await line(inv);
    expect(l).toMatchObject({ paylater: l.paylater });
    const [a, b] = (await w.as(w.FO, (db) => refundOptions(db, inv))).lines;
    const mixed = [a, b].sort((x, y) => (y.paylater ?? 0) - (x.paylater ?? 0))[0];
    const part = mixed.paylater!;
    expect(part).toBeGreaterThan(0);
    expect(await why(w.as(w.FO, (db) => requestRefund(db, key(), mixed.id, { amount: part, destination: "balance", cause: "patient", reason: "Pasien batal" })))).toBe("ERR_VERSION_CONFLICT:paylater_not_to_balance");
    if (mixed.room > part) {
      expect(await why(w.as(w.FO, (db) => requestRefund(db, key(), mixed.id, { amount: mixed.room, destination: "cash", cause: "patient", reason: "Pasien batal" })))).toBe("ERR_VERSION_CONFLICT:paylater_first");
    }
    const r = await approved(mixed.id, part);
    expect(await w.as(w.FO, (db) => refundDetail(db, r.refund_id))).toMatchObject({ by_paylater: true, money: part, cash: 0 });
    for (const m of ["cash", "transfer"] as const) {
      expect(await why(w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, m, m === "cash" ? undefined : { bank: "BCA", reference: "TRF1" })))).toBe("ERR_VERSION_CONFLICT:paylater_back");
    }
    expect(await why(w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "paylater")))).toBe("ERR_INVALID_INPUT:paylater_reference");
    // the method may be off by then: what was taken through the provider still goes back through it
    await methods(ALL.slice(0, 5));
    const k = key();
    await w.as(w.FO, (db) => payRefund(db, k, r.refund_id, "paylater", { reference: "KRD-BACK-1" }));
    expect((await w.as(w.FO, (db) => payRefund(db, k, r.refund_id, "paylater", { reference: "KRD-BACK-1" }))).state).toBe("paid");
    await methods(ALL);
    await drain();
    expect((await clearing()).paylater).toBe(before + 1_000_000 - part);
    expect(await ledger("gateway_clearing")).toBe(Object.values(await clearing()).reduce((s, x) => s + x, 0));
    expect((await w.as(w.FO, (db) => patientBalance(db, pid)))?.balance ?? 0).toBe(0);
    expect((await q(`select cash from balance_origin($1, $2)`, [w.A.tenantId, pid]))[0].cash).toBe("0");

    // what is left of a part paid in cash is cash again
    const rest = (await w.as(w.FO, (db) => refundOptions(db, inv))).lines.find((x) => x.id === mixed.id)!;
    expect(rest.paylater).toBe(0);
    if (rest.room > 0) {
      const c = await approved(rest.id, rest.room);
      expect(await w.as(w.FO, (db) => refundDetail(db, c.refund_id))).toMatchObject({ by_paylater: false, money: rest.room, cash: rest.room });
      expect(await why(w.as(w.FO, (db) => payRefund(db, key(), c.refund_id, "paylater", { reference: "KRD-BACK-2" })))).toBe("ERR_VERSION_CONFLICT:not_paid_by_paylater");
      expect(await why(w.as(w.FO, (db) => payRefund(db, key(), c.refund_id, "cash")))).toBe("ok");
    }

    // the payout: at most what is open after the refund, once per reference, finance of this clinic only
    const open = (await w.as(w.FIN, (db) => settlementDesk(db, { from: dayAt(), to: dayAt(), branchId: w.A.b1 }))).open.find((x) => x.method === "paylater")!.amount;
    expect(open).toBe(before + 1_000_000 - part);
    const settle = (p: P, gross: number, reference = `PLY-${++n}00000`) => w.as(p, (db) => recordGatewaySettlement(db, key(), { branchId: w.A.b1, method: "paylater", settledOn: dayAt(), gross, received: gross - 1_000, reference }));
    expect(await why(settle(w.FIN, open + 1))).not.toBe("ok");
    expect(await why(settle(BFIN, open))).not.toBe("ok");
    expect(await why(settle(w.FIN, open))).toBe("ok");
    await drain();
    expect((await clearing()).paylater ?? 0).toBe(0);
    expect(await ledger("gateway_clearing")).toBe(Object.values(await clearing()).reduce((s, x) => s + x, 0));
  });
  it("a cancelled package: the paylater part of the balance goes back through the provider first, the rest by its own way", async () => {
    await drain();
    const before = (await clearing()).paylater ?? 0;
    const item = await w.packageItem("TND-PKG", 3_000_000, [{ serviceItemId: w.facial, count: 5 }]);
    const pid = await w.patient(w.A, w.A.b1);
    const { invoiceId, pkg } = await w.sell(w.FO, pid, item);
    await pay(invoiceId, [later(2_000_000), cash(1_000_000)]);
    const paylater = () => w.as(w.FO, (db) => payoutOptions(db, pid)).then((o) => o.paylater);
    expect(await paylater()).toBe(0); // still in the package
    expect((await w.as(w.OWN, (db) => cancelPackage(db, key(), pkg, "Pasien pindah kota"))).to_balance).toBe(3_000_000);
    expect(await paylater()).toBe(2_000_000);

    const ask = (amount: number, k = key()) => w.as(w.FO, (db) => requestPayout(db, k, pid, w.A.b1, { amount, cause: "patient", reason: "Minta uang kembali" }));
    expect(await why(ask(3_000_000))).toBe("ERR_VERSION_CONFLICT:paylater_saldo_first");
    const k = key();
    const r = await ask(2_000_000, k);
    expect((await ask(2_000_000, k)).refund_id).toBe(r.refund_id);
    expect(await paylater()).toBe(0); // asked for once
    const rest = await ask(1_000_000); // the cash part waits beside it
    for (const x of [r, rest]) await w.as(w.OWN, (db) => decideApproval(db, x.approval_id, true));
    expect(await w.as(w.FO, (db) => refundDetail(db, r.refund_id))).toMatchObject({ by_paylater: true, money: 2_000_000, cash: 0 });
    expect(await w.as(w.FO, (db) => refundDetail(db, rest.refund_id))).toMatchObject({ by_paylater: false });
    expect(await why(w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "transfer", { bank: "BCA", reference: "TRF9" })))).toBe("ERR_VERSION_CONFLICT:paylater_back");
    await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "paylater", { reference: "KRD-PKG-1" }));
    await drain();
    expect((await clearing()).paylater ?? 0).toBe(before);
    expect(await ledger("gateway_clearing")).toBe(Object.values(await clearing()).reduce((s, x) => s + x, 0));
    expect((await w.as(w.FO, (db) => patientBalance(db, pid)))?.balance).toBe(1_000_000);
    expect(await paylater()).toBe(0);
  });
  it("a balance that was used up and filled again in cash is not paylater money", async () => {
    const item = await w.packageItem("TND-PK2", 1_500_000, [{ serviceItemId: w.facial, count: 3 }]);
    const pid = await w.patient(w.A, w.A.b1);
    const { invoiceId, pkg } = await w.sell(w.FO, pid, item);
    await pay(invoiceId, [later(1_500_000)]);
    await w.as(w.OWN, (db) => cancelPackage(db, key(), pkg, "Ganti perawatan"));
    const { inv } = await bill([serum, toner], pid);
    await pay(inv, [{ method: "balance", amount: 1_500_000 }]);
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, w.A.b1, { method: "cash", amount: 400_000, cashTendered: 400_000 }));
    expect(await w.as(w.FO, (db) => payoutOptions(db, pid))).toMatchObject({ balance: 400_000, paylater: 0, cash: 400_000 });
  });
  describe("a package that ended", () => {
    const paylater = (pid: string) => w.as(w.FO, (db) => payoutOptions(db, pid)).then((o) => [o.balance, o.paylater]);
    const scan = async (pkg: string) => { await w.setEnd(pkg, `${dayAt(-1)} 12:00:00`); await runPackageExpiryScan(w.worker); };
    const sold = async (code: string, tenders: Tender[]) => {
      const pid = await w.patient(w.A, w.A.b1);
      const item = await w.packageItem(code, 5_000_000, [{ serviceItemId: w.facial, count: 5 }]);
      const s = await w.sell(w.FO, pid, item);
      await pay(s.invoiceId, tenders);
      return { pid, ...s };
    };
    const restore = async (pkg: string) => {
      const d = (await w.as(w.MGR, (db) => packageExtension(db, pkg))).restore!;
      return w.as(w.MGR, (db) => restorePackage(db, key(), pkg, { from: dayAt(-20), until: dayAt(-11), reason: "Cabang tutup karena renovasi", sessions: d.sessions, value: d.value }));
    };
    it("brought back by the clinic and ended again: still paylater money; while it is a package, other balance is not", async () => {
      const s = await sold("TND-RST", [later(5_000_000)]);
      await w.backdate(s.pkg, 60);
      await scan(s.pkg);
      expect(await paylater(s.pid)).toEqual([5_000_000, 5_000_000]);
      await w.as(w.FO, (db) => topUpBalance(db, key(), s.pid, w.A.b1, { method: "cash", amount: 700_000, cashTendered: 700_000 }));
      const r = await restore(s.pkg);
      expect(await paylater(s.pid)).toEqual([700_000, 0]); // the cash of the top-up
      await scan(r.package_id);
      expect(await paylater(s.pid)).toEqual([5_700_000, 5_000_000]);
      expect(await why(w.as(w.FO, (db) => requestPayout(db, key(), s.pid, w.A.b1, { amount: 5_700_000, cause: "patient", reason: "Minta uang kembali" })))).toBe("ERR_VERSION_CONFLICT:paylater_saldo_first");
    });
    it("of a package paid in two ways, only the cash that is left counts as cash", async () => {
      const s = await sold("TND-MIX", [later(2_500_000), cash(2_500_000)]);
      await w.perform(s.pid, s.pkg);
      await w.h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where patient_id = $1 and closed_at is null`, [s.pid]);
      await scan(s.pkg);
      expect(await w.as(w.FO, (db) => payoutOptions(db, s.pid))).toMatchObject({ balance: 4_000_000, paylater: 2_500_000, cash: 1_500_000 });
    });
    it("a session given back after the end keeps the way it was paid", async () => {
      const s = await sold("TND-REV", [later(5_000_000)]);
      const e = await w.perform(s.pid, s.pkg);
      await w.h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where patient_id = $1 and closed_at is null`, [s.pid]);
      await scan(s.pkg);
      expect(await paylater(s.pid)).toEqual([4_000_000, 4_000_000]);
      const { reversalId } = await w.as(w.FO, (db) => requestReversal(db, key(), e.sessionId, "Sesi tercatat pada pasien yang salah")) as never as { reversalId: string };
      await w.as(w.DOC, (db) => answerReversal(db, key(), reversalId, true, "Saya tidak merawat pasien ini", []));
      await w.as(w.OWN, (db) => decideReversal(db, key(), reversalId, true, null));
      expect(await paylater(s.pid)).toEqual([5_000_000, 5_000_000]);
    });
    it("a session swapped for a cheaper one: the difference is paylater money only as far as the package was", async () => {
      const pid = await w.patient(w.A, w.A.b1);
      const { invoiceId, pkg } = await w.sell(w.FO, pid, await w.packageItem("TND-SWP", 2_400_000, [{ serviceItemId: w.laser, count: 2 }]));
      await pay(invoiceId, [later(400_000), cash(2_000_000)]);
      const [one] = await w.sessions(pkg);
      const { substitutionId } = await w.as(w.FO, (db) => requestSubstitution(db, key(), one.id, w.facial, "Kulit sensitif"));
      await w.as(w.DOC, (db) => decideSubstitution(db, key(), substitutionId, true, null));
      expect(await paylater(pid)).toEqual([600_000, 400_000]);
      await w.as(w.OWN, (db) => cancelPackage(db, key(), pkg, "Pasien pindah kota"));
      expect(await paylater(pid)).toEqual([2_400_000, 400_000]); // never twice
    });
  });
  it("a stopped treatment: what went to the balance is not asked back a second time from the bill", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 2 }]));
    await pay(invoiceId, [later(600_000), cash(600_000)]);
    const { executionId } = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    await w.as(w.DOC, (db) => finishTreatment(db, key(), executionId, { outcome: "medical_stop", reason: "Kulit memerah" }));
    await w.as(w.FO, (db) => interruptedToBalance(db, key(), executionId));
    expect(await w.as(w.FO, (db) => payoutOptions(db, pid))).toMatchObject({ balance: 600_000, paylater: 600_000 });
    const l = await line(invoiceId);
    expect(l.paylater).toBe(0);
    const back = await w.as(w.FO, (db) => requestPayout(db, key(), pid, w.A.b1, { amount: 600_000, cause: "clinic", reason: "Tindakan dihentikan" }));
    await w.as(w.OWN, (db) => decideApproval(db, back.approval_id, true));
    await w.as(w.FO, (db) => payRefund(db, key(), back.refund_id, "paylater", { reference: "KRD-STOP-1" }));
    const rest = await approved(l.id, 600_000); // the other facial, never done: paid in cash
    expect(await w.as(w.FO, (db) => refundDetail(db, rest.refund_id))).toMatchObject({ by_paylater: false, money: 600_000, cash: 600_000 });
    expect(await why(w.as(w.FO, (db) => payRefund(db, key(), rest.refund_id, "cash")))).toBe("ok");
  });
  it("two stopped treatments of one service on two lines: both parts go back through the provider", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [1, 2].map(() => ({ itemId: w.facial, quantity: 1 }))));
    await pay(invoiceId, [later(1_200_000)]);
    for (const planItemId of items) {
      const { executionId } = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId, performerId: w.DOC.staffId, identityConfirmed: true }));
      await w.as(w.DOC, (db) => finishTreatment(db, key(), executionId, { outcome: "medical_stop", reason: "Kulit memerah" }));
      await w.as(w.FO, (db) => interruptedToBalance(db, key(), executionId));
    }
    expect(await w.as(w.FO, (db) => payoutOptions(db, pid))).toMatchObject({ balance: 1_200_000, paylater: 1_200_000 });
  });
  it("the key of Batalkan Item is no way around the provider", async () => {
    const { inv } = await bill();
    await pay(inv, [later(1_000_000)]);
    const l = await line(inv);
    const ask = (destination: "balance" | "cash") => w.as(w.FO, (db) => requestRefund(db, `take_off:${key()}`, l.id, { amount: 1_000_000, destination, cause: "patient", reason: "Pasien batal" }));
    for (const d of ["balance", "cash"] as const) expect(await why(ask(d))).toMatch(/^ERR_INVALID_INPUT/);
  });
  it("the other money of a bill keeps its own way while the paylater part is asked for and refused", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, w.A.b1, { method: "cash", amount: 300_000, cashTendered: 300_000 }));
    const { inv } = await bill([serum], pid);
    await pay(inv, [later(400_000), cash(300_000), { method: "balance", amount: 300_000 }]);
    const l = await line(inv);
    const ask = (amount: number) => w.as(w.FO, (db) => requestRefund(db, key(), l.id, { amount, destination: "cash", cause: "patient", reason: "Pasien batal" }));
    const one = await ask(400_000);
    expect(await why(ask(600_000))).toBe("ERR_VERSION_CONFLICT:refund_first");
    const two = await before0634(w.h.admin, () => ask(600_000));
    await w.as(w.OWN, (db) => decideApproval(db, one.approval_id!, false, "Belum disetujui"));
    await w.as(w.OWN, (db) => decideApproval(db, two.approval_id!, true));
    expect(await w.as(w.FO, (db) => refundDetail(db, two.refund_id))).toMatchObject({ money: 300_000, cash: 300_000 }); // the balance part returns to the balance
  });
  it("a payout dated before a refund cannot take the money that went back", async () => {
    const pid = await w.patient(w.A, w.A.b2); // a branch without other paylater money
    const { invoiceId } = await w.as(w.FO2, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    await w.as(w.FO2, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1 }]));
    await pay(invoiceId, [later(1_000_000)], w.FO2);
    const guards = (await q(`select tgname from pg_trigger where tgrelid = 'payments'::regclass and not tgisinternal and tgenabled = 'A'`, [])).map((t) => t.tgname as string);
    await w.h.admin.query(`alter table payments disable trigger user`);
    await w.h.admin.query(`update payments set received_at = received_at - interval '2 days' where invoice_id = $1`, [invoiceId]);
    await w.h.admin.query(`alter table payments enable trigger user`);
    for (const g of guards) await w.h.admin.query(`alter table payments enable always trigger ${g}`);
    const l = (await w.as(w.FO2, (db) => refundOptions(db, invoiceId))).lines[0];
    const r = await w.as(w.FO2, (db) => requestRefund(db, key(), l.id, { amount: 400_000, destination: "cash", cause: "patient", reason: "Pasien batal" }));
    await w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, true));
    await w.as(w.FO2, (db) => payRefund(db, key(), r.refund_id, "paylater", { reference: "KRD-LATE-1" }));
    const settle = (gross: number) => w.as(w.FIN, (db) => recordGatewaySettlement(db, key(), { branchId: w.A.b2, method: "paylater", settledOn: dayAt(-2, "Asia/Makassar"), gross, received: gross, reference: `PLY-${++n}00000` }));
    expect(await why(settle(1_000_000))).toBe("ERR_INVALID_INPUT:above_open_clearing");
    expect(await why(settle(600_000))).toBe("ok");
  });
  it("the approver sees money that goes back whole and no cash", async () => {
    const { inv } = await bill();
    await pay(inv, [later(1_000_000)]);
    const l = await line(inv);
    const r = await w.as(w.FO, (db) => requestRefund(db, key(), l.id, { amount: 1_000_000, destination: "cash", cause: "clinic", reason: "Alat rusak" }));
    expect(await w.as(w.OWN, (db) => approvalSubject(db, r.approval_id!))).toMatchObject({ money: 1_000_000, cash: 0 });
    const seen = (await w.as(w.OWN, (db) => approvalSubject(db, r.approval_id!)))!;
    const way = (by_paylater?: boolean) => subjectView({ ...seen, by_paylater } as typeof seen, { role: "owner", state: "pending", amount: 1_000_000, branchId: w.A.b1 })!.impact!.at(-1);
    expect(way((await w.as(w.OWN, (db) => refundDetail(db, r.refund_id))).by_paylater)).toBe("Kembali lewat penyedia paylater, bukan tunai atau transfer.");
    expect(way()).toContain("lewat transfer"); // any other money without cash
    expect((await line(inv)).paylater).toBe(0); // asked for once
  });
  it("Batalkan Item: paylater money may pay the rest of the same bill, but not become balance", async () => {
    const one = await bill([serum, toner]);
    await pay(one.inv, [later(1_300_000)]);
    const lines = (await w.as(w.FO, (db) => refundOptions(db, one.inv))).lines;
    const off = (id: string, dest: "balance" | "cash") => w.as(w.FO, (db) => takeOffLine(db, key(), id, { quantity: 1, cause: "patient", reason: "Batal satu", destination: dest }));
    const open = lines.find((x) => x.take_off === null)!;
    for (const d of ["balance", "cash"] as const) expect(await why(off(open.id, d))).toBe("ERR_VERSION_CONFLICT:paylater_take_off");
    expect((await w.as(w.FO, (db) => patientBalance(db, one.pid)))?.balance ?? 0).toBe(0);
    expect(await why(w.as(w.FO, (db) => requestPayout(db, key(), one.pid, w.A.b1, { amount: 1, cause: "patient", reason: "Coba cairkan" } as never)))).not.toBe("ok");
  });
});
