// Batalkan Pembayaran (0490, MF-1): a receipt taken back in its own shift. The cashier who took it asks, another person approves; the drawer, the payout list, the
// journal, the sub-ledger, VAT, commission and the promo say what they said before the payment, the bill is open and can be paid again. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { recordGatewaySettlement, rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals";
import { cancelPayment, correctMethod } from "../../src/modules/cashier/corrections/corrections";
import { getReceipt, issueKasirInvoice, kasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { getShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { publish } from "../../src/modules/catalog/catalog";
import { attributeSale, createRule, decideRuleVersion } from "../../src/modules/commission/commission";
import { topUpBalance } from "../../src/modules/packages/packages";
import { startTreatment } from "../../src/modules/treatment/treatment";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance";
import { runOutboxBatch } from "../../src/workers/outbox";
import { dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";
import { shownSubject } from "../support/approval-subject";

let w: PackageWorld;
let FO2: P; let AUD: P;
let n = 0;
const ref = () => `RRC${String(100000 + ++n)}`;
const cash = (amount: number) => ({ method: "cash", amount, cashTendered: amount });
const edc = (amount: number) => ({ method: "edc", amount, details: { card_type: "Debit" } });
const qris = (amount: number, reference = ref()) => ({ method: "qris_manual", amount, details: { reference } });
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const items = new Map<string, string>();
async function item(price: number, tax = "non_object") {
  const k = `${tax}${price}`;
  if (!items.has(k)) items.set(k, (await w.as(w.OWN, (db) => publish(db, { kind: "service", code: `BP-${items.size}` }, { name: `Facial ${k}`, tax_category: tax, tax_basis: "Uji", normal_price: price } as never, "Layanan"))).itemId);
  return items.get(k)!;
}
async function bill(price: number, tax?: string, by = w.FO) {
  const pid = await w.patient(w.A, w.A.b1);
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  const itemId = await item(price, tax);
  await w.as(by, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId, quantity: 1 }]));
  return { pid, invoiceId, line: (await sql(`select id from invoice_lines where invoice_id = $1`, [invoiceId]))[0].id as string };
}
const pay = async (invoice: string, tenders: object[], by = w.FO) => {
  await w.as(by, (db) => receivePayment(db, key(), invoice, tenders as never));
  return (await sql(`select r.id, (select y.shift_id from payments y where y.receipt_id = r.id order by y.seq limit 1) shift from receipts r where r.invoice_id = $1 order by r.issued_at desc limit 1`, [invoice]))[0] as { id: string; shift: string };
};
const ask = (by: P, receipt: string, k = key(), reason = "Masuk ke tagihan yang salah") => w.as(by, (db) => cancelPayment(db, k, receipt, reason));
const approvalOf = async (id: string) => (await sql(`select approval_id a from payment_cancellations where id = $1`, [id]))[0].a as string;
const decide = async (by: P, id: string, yes = true) => { const a = await approvalOf(id); return w.as(by, (db) => decideApproval(db, a, yes, yes ? undefined : "Tidak benar")); };
const cancel = async (receipt: string) => { const c = await ask(w.FO, receipt); await decide(w.MGR, c.cancellationId); return c.cancellationId; };
const shiftLine = async (shift: string, method: string) => { const r = (await sql(`select payments::int p, expected::bigint e from cash_shift_expected($1, $2) where method = $3`, [w.A.tenantId, shift, method]))[0]; return [Number(r?.p ?? 0), Number(r?.e ?? 0)]; };
const account = async (k: string) => Number((await sql(`select coalesce(sum(l.debit - l.credit), 0) s from journal_lines l join ledger_accounts a on a.id = l.account_id where a.tenant_id = $1 and a.key = $2`, [w.A.tenantId, k]))[0].s);
const ACCOUNTS = ["cash_shift", "bank", "gateway_clearing", "liability_paid_not_delivered", "liability_packages", "vat_payable"];
const books = async () => Object.fromEntries(await Array.fromAsync(ACCOUNTS, async (k) => [k, await account(k)]));
/** Drain the journal, then the sub-ledger must say the same. */
async function agree() {
  for (let i = 0; i < 40; i++) {
    const [r] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "batal", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped === 0) break;
  }
  const r = await w.as(w.FIN, (db) => rollforward(db, { from: dayAt(-1), to: dayAt() } as never)) as unknown as { ledgers: Record<string, { by_dim?: Record<string, number>; closing: number }>; checks: { receipts: { ledger_mismatch: boolean; mismatches: number } } };
  expect(r.checks.receipts).toMatchObject({ ledger_mismatch: false, mismatches: 0 });
  expect(r.ledgers.cash_bank.by_dim?.cash ?? 0).toBe(await account("cash_shift"));
  expect(r.ledgers.cash_bank.by_dim?.bank ?? 0).toBe(await account("bank"));
  expect(r.ledgers.gateway_clearing.closing).toBe(await account("gateway_clearing"));
  expect(r.ledgers.paid_not_delivered.closing + (await account("liability_paid_not_delivered"))).toBe(0);
  expect(r.ledgers.package_liability.closing + (await account("liability_packages"))).toBe(0);
  expect(r.ledgers.vat.closing + (await account("vat_payable"))).toBe(0);
}
const net = async (line: string) => Number((await sql(`select coalesce(sum(e.amount + coalesce((select sum(a.amount) from commission_adjustments a where a.entitlement_id = e.id), 0)), 0) s
  from commission_entitlements e join commission_contributions c on c.id = e.contribution_id where c.invoice_line_id = $1`, [line]))[0].s);

beforeAll(async () => {
  w = await packageWorld();
  FO2 = await w.person(w.A, "fo_cashier", w.A.b1); AUD = await w.person(w.A, "auditor");
  const r = await w.as(w.FIN, (db) => createRule(db, key(), { kind: "percent", basisPoints: 500, contributionType: "closing_bc", name: "Closing" }));
  await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
}, 300_000);
afterAll(() => w?.close());

describe("a receipt taken back", () => {
  it("drawer, EDC, journal, commission and bill are as before the payment; then it is paid again", async () => {
    const b = await bill(500_000);
    await w.as(w.FO, (db) => attributeSale(db, key(), b.invoiceId, { closingBcId: w.BC.staffId }));
    const first = await pay((await bill(50_000)).invoiceId, [cash(50_000)]); // the shift is open before
    await agree();
    const before = { books: await books(), cash: await shiftLine(first.shift, "cash"), edc: await shiftLine(first.shift, "edc") };
    const r = await pay(b.invoiceId, [cash(300_000), edc(200_000)]);
    expect(await net(b.line)).toBe(25_000);
    const text = (await w.as(w.FO, (db) => getReceipt(db, r.id))).body;

    const k = key(), one = await ask(w.FO, r.id, k);
    expect(await ask(w.FO, r.id, k)).toMatchObject({ cancellationId: one.cancellationId, replayed: true }); // double press
    expect(await why(ask(w.FO, r.id))).toBe("ERR_VERSION_CONFLICT:cancel_pending");
    expect(await why(ask(w.FO, r.id, k, "Alasan lain"))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    expect((await shiftLine(r.shift, "cash"))[1]).toBe(before.cash[1] + 300_000); // nothing moves before the decision
    expect((await w.as(w.FO, (db) => getShift(db, r.shift))).correction_pending).toBe(1);
    expect(await why(w.as(w.FO, (db) => submitShiftCount(db, key(), r.shift, { countedCash: 1 })))).toBe("ERR_VERSION_CONFLICT:correction_pending");
    expect(await why(decide(w.FO, one.cancellationId))).toMatch(/^ERR_APPROVER_IS_REQUESTER/);
    expect(await why(decide(FO2, one.cancellationId))).toMatch(/^ERR_/);
    const a = await approvalOf(one.cancellationId);
    const seen = await w.as(w.MGR, (db) => shownSubject(db, "manager", a));
    expect(seen).toMatchObject({ link: { href: `/kasir/struk/${r.id}` } });
    expect(JSON.stringify(seen)).toMatch(/"label":"Tunai","before":"Rp300.000","after":"Rp0"/);

    await decide(w.MGR, one.cancellationId);
    expect(await why(decide(w.OWN, one.cancellationId))).toMatch(/^ERR_/); // decided once
    expect(await shiftLine(r.shift, "cash")).toEqual(before.cash);
    expect(await shiftLine(r.shift, "edc")).toEqual(before.edc);
    await agree();
    expect(await books()).toEqual(before.books);
    expect(await net(b.line)).toBe(0);
    expect(await sql(`select distinct cause from commission_adjustments a join commission_entitlements e on e.id = a.entitlement_id join commission_contributions c on c.id = e.contribution_id where c.invoice_line_id = $1`, [b.line])).toEqual([{ cause: "payment_cancelled" }]);
    const got = await w.as(w.FO, (db) => getReceipt(db, r.id));
    expect(got).toMatchObject({ body: text, total: 500_000, cancel: { state: "approved", mine: true }, cancel_blocked: "cancelled" });
    expect(got.payments.map((x) => x.amount)).toEqual([300_000, 200_000]); // the receipt says what it said
    expect(await w.as(w.FO, (db) => kasirInvoice(db, b.invoiceId))).toMatchObject({ outstanding: 500_000, receipts: [{ cancelled: true }] });

    await pay(b.invoiceId, [cash(500_000)]);
    expect(await net(b.line)).toBe(25_000);
    expect((await w.as(w.FO, (db) => kasirInvoice(db, b.invoiceId))).outstanding).toBe(0);
    await agree();
  });

  it("a QRIS paid on the wrong bill: its reference pays the right bill once, and the wrong bill can be voided", async () => {
    const wrong = await bill(80_000), right = await bill(80_000), reference = ref();
    const r = await pay(wrong.invoiceId, [qris(80_000, reference)]);
    expect(await why(pay(right.invoiceId, [qris(80_000, reference)]))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    expect(await why(w.as(w.FO, (db) => requestVoid(db, key(), wrong.invoiceId, "Salah pasien")))).toBe("ERR_VERSION_CONFLICT:invoice_paid");
    await cancel(r.id);
    await pay(right.invoiceId, [qris(80_000, reference.toLowerCase())]);
    expect(await why(pay((await bill(80_000)).invoiceId, [qris(80_000, reference)]))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    const books0 = await (async () => { await agree(); return books(); })();
    await w.as(w.FO, (db) => requestVoid(db, key(), wrong.invoiceId, "Salah pasien"));
    const v = (await sql(`select id from approvals where type = 'invoice_void' and subject_id = $1 and state = 'pending'`, [wrong.invoiceId]))[0].id;
    await w.as(w.OWN, (db) => decideApproval(db, v, true));
    await agree();
    expect(await books()).toEqual(books0);
  });

  it("a method corrected before is taken back by the method that counts; a corrected-away one is not touched", async () => {
    const b = await bill(70_000), r = await pay(b.invoiceId, [qris(70_000)]);
    const [cash0, qris0] = [await shiftLine(r.shift, "cash"), await shiftLine(r.shift, "qris_manual")];
    const y = (await sql(`select id from payments where receipt_id = $1`, [r.id]))[0].id;
    const { correctionId } = await w.as(w.FO, (db) => correctMethod(db, key(), y, { method: "cash", reason: "Salah tekan" }));
    expect(await why(ask(w.FO, r.id))).toBe("ERR_VERSION_CONFLICT:correction_pending");
    const a = (await sql(`select approval_id a from payment_method_corrections where id = $1`, [correctionId]))[0].a;
    await w.as(w.MGR, (db) => decideApproval(db, a, true));
    await cancel(r.id);
    expect((await shiftLine(r.shift, "cash"))[1]).toBe(cash0[1]);
    expect((await shiftLine(r.shift, "qris_manual"))[1]).toBe(qris0[1] - 70_000);
    expect(await why(w.as(w.FO, (db) => correctMethod(db, key(), y, { method: "transfer", reason: "Lagi" })))).toBe("ERR_VERSION_CONFLICT:cancelled");
    await agree();
  });

  it("the second instalment of a package only: the first stays paid", async () => {
    const pid = await w.patient(w.A, w.A.b1), it2 = await w.packageItem("BP-PKG", 3_000_000, [{ serviceItemId: w.facial, count: 5 }]);
    const s = await w.sell(w.FO, pid, it2, 1_000_000);
    const r = await pay(s.invoiceId, [cash(2_000_000)]);
    await cancel(r.id);
    expect((await w.as(w.FO, (db) => kasirInvoice(db, s.invoiceId))).outstanding).toBe(2_000_000);
    await agree();
    await pay(s.invoiceId, [cash(2_000_000)]);
    await agree();
  });

  it("VAT of the payment goes back with it and comes again with the next one", async () => {
    const pkp = async (is: boolean) => sql(`insert into tax_profile_changes (tenant_id, npwp, is_pkp, pkp_effective_from, reason, command_key, changed_by, changed_as)
      values ($1, case when $2 then '0123456789012345' end, $2, case when $2 then current_date - 2 end, 'Uji PPN', 'pkp-' || uuid_generate_v7(), $3, 'owner')`, [w.A.tenantId, is, w.OWN.staffId]);
    await sql(`alter table tax_profile_changes disable trigger user`);
    const { fileId } = await w.as(w.FIN, (db) => uploadEvidence(db, { obligationKey: "tax_advice", fileName: "saran.pdf", content: Buffer.from("%PDF-1.7\nsaran\n%%EOF\n"), expertName: "Konsultan Pajak Sintetis", documentDate: "2026-10-01" }));
    const gate = (await sql(`select item_id i from evidence_files where id = $1`, [fileId]))[0].i;
    await w.as(w.OWN, (db) => decideEvidence(db, gate, fileId, "approved"));
    await pkp(true);
    const b = await bill(1_110_000, "taxable_service");
    await pkp(false);
    await sql(`alter table tax_profile_changes enable trigger user`);
    const vat = async () => { const l = (await sql(`select vat_amount::int a, vat_recognised_amount::int r, vat_recognised_at at from invoice_lines where id = $1`, [b.line]))[0]; return [l.a, l.r, l.at !== null]; };
    await pay(b.invoiceId, [cash(555_000)]);
    const half = (await vat())[1];
    expect(half).toBeGreaterThan(0);
    const r = await pay(b.invoiceId, [cash(555_000)]);
    expect((await vat())[1]).toBe((await vat())[0]);
    await cancel(r.id);
    expect((await vat())[1]).toBe(half);
    await agree();
    await pay(b.invoiceId, [cash(555_000)]);
    expect((await vat())[1]).toBe((await vat())[0]);
    await agree();
    await expect(sql(`update invoice_lines set vat_recognised_amount = 1 where id = $1`, [b.line])).rejects.toThrow(/frozen/);
  });
});

describe("what is refused", () => {
  it("rejected or withdrawn changes nothing and it may be asked again; the reason is asked for", async () => {
    const b = await bill(60_000), r = await pay(b.invoiceId, [cash(60_000)]), c0 = await shiftLine(r.shift, "cash");
    expect(await why(ask(w.FO, r.id, key(), " x "))).toBe("ERR_INVALID_INPUT:cancel_reason");
    await decide(w.OWN, (await ask(w.FO, r.id)).cancellationId, false);
    const two = await ask(w.FO, r.id), a = await approvalOf(two.cancellationId);
    await w.as(w.FO, (db) => cancelApproval(db, a));
    expect(await shiftLine(r.shift, "cash")).toEqual(c0);
    expect((await w.as(w.FO, (db) => getReceipt(db, r.id))).cancel_blocked).toBeNull();
  });

  it("another cashier, the manager, a reader, another clinic; the rows are never changed by hand", async () => {
    const r = await pay((await bill(60_000)).invoiceId, [cash(60_000)]);
    for (const p of [FO2, w.MGR, w.OWN]) expect(await why(ask(p, r.id)), p.role).toMatch(/^ERR_FORBIDDEN:only the cashier/);
    for (const p of [AUD, w.DOC, w.BC]) expect(await why(ask(p, r.id)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(ask(w.FO2, r.id))).toMatch(/^ERR_NOT_FOUND/); // another branch
    expect(await why(ask(w.BOWN, r.id))).toMatch(/^ERR_NOT_FOUND/);
    const c = await ask(w.FO, r.id);
    expect((await w.as(w.BOWN, (db) => db.query(`select 1 from payment_cancellations`))).rowCount).toBe(0);
    expect(await why(decide(w.BOWN, c.cancellationId))).toMatch(/^ERR_NOT_FOUND/);
    expect((await w.as(AUD, (db) => getReceipt(db, r.id))).cancel).toMatchObject({ reason: null, mine: false });
    await expect(sql(`update payment_cancellations set amount = 1 where id = $1`, [c.cancellationId])).rejects.toThrow();
    await expect(sql(`delete from payment_cancellations where id = $1`, [c.cancellationId])).rejects.toThrow();
    await expect(sql(`insert into payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, environment, is_simulated, reverses_payment_id, received_by, received_as)
      select tenant_id, branch_id, receipt_id, 7, invoice_id, patient_id, method, -amount, environment, false, id, received_by, received_as from payments where receipt_id = $1`, [r.id])).rejects.toThrow(/approved cancellation/);
    await decide(w.MGR, c.cancellationId, false);
  });

  it("Isi Saldo, a payment from Saldo, a refund asked, a session prepared, a treatment started", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const t = await w.as(w.FO, (db) => topUpBalance(db, key(), pid, w.A.b1, { method: "cash", amount: 90_000, cashTendered: 90_000 } as never));
    expect(await why(ask(w.FO, t.receipt_id))).toBe("ERR_VERSION_CONFLICT:is_top_up");
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid })), itemId = await item(90_000);
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId, quantity: 1 }]));
    expect(await why(ask(w.FO, (await pay(invoiceId, [{ method: "balance", amount: 90_000 }])).id))).toBe("ERR_VERSION_CONFLICT:from_balance");

    const b = await bill(60_000), r = await pay(b.invoiceId, [cash(60_000)]);
    const pending = await ask(w.FO, r.id);
    await w.as(w.FO, (db) => requestRefund(db, key(), b.line, { amount: 60_000, reason: "Pasien batal", destination: "cash", cause: "clinic" } as never));
    expect(await why(decide(w.MGR, pending.cancellationId))).toMatch(/cancel_refunded/); // asked before the refund, decided after it
    expect(await why(ask(w.FO, r.id))).toBe("ERR_VERSION_CONFLICT:cancel_pending");

    const pk = await w.sell(w.FO, pid, await w.packageItem("BP-PK2", 3_000_000, [{ serviceItemId: w.facial, count: 5 }]), 3_000_000);
    await w.perform(pid, pk.pkg);
    const rp = (await sql(`select id from receipts where invoice_id = $1`, [pk.invoiceId]))[0].id;
    expect(await why(ask(w.FO, rp))).toBe("ERR_VERSION_CONFLICT:session_used");

    const { v, items: plan } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const inv = (await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }))).invoiceId;
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), inv, [{ itemId: w.facial, quantity: 1 }]));
    const rt = await pay(inv, [cash(600_000)]);
    expect((await w.as(w.FO, (db) => getReceipt(db, rt.id))).cancel_blocked).toBeNull();
    await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: plan[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    expect(await why(ask(w.FO, rt.id))).toBe("ERR_VERSION_CONFLICT:treatment_started");
  });

  it("a payout already took it, the drawer no longer holds it, the shift was counted", async () => {
    const q = await pay((await bill(40_000)).invoiceId, [edc(40_000)]);
    const open = Number((await sql(`select sum(amount) s from payments_now where tenant_id = $1 and branch_id = $2 and method = 'edc'`, [w.A.tenantId, w.A.b1]))[0].s);
    await w.as(w.FIN, (db) => recordGatewaySettlement(db, key(), { branchId: w.A.b1, method: "edc", settledOn: dayAt(), gross: open, received: open, reference: "STL-BP-1" } as never));
    expect(await why(ask(w.FO, q.id))).toBe("ERR_VERSION_CONFLICT:settled");
    const s = await pay((await bill(30_000)).invoiceId, [cash(30_000)]);
    // the drawer count waits for every open request: the refund case above left one
    for (const x of await sql(`select approval_id a from payment_cancellations where state = 'pending'`)) await w.as(w.FO, (db) => cancelApproval(db, x.a));
    await w.as(w.FO, async (db) => submitShiftCount(db, key(), s.shift, { countedCash: (await shiftLine(s.shift, "cash"))[1] }));
    expect(await why(ask(w.FO, s.id))).toBe("ERR_VERSION_CONFLICT:shift_not_open");
    await agree();
  });
});
