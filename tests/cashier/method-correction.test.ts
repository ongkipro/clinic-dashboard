// Koreksi Metode (0356): the right method on a payment recorded with a wrong one. Same shift, still open; asked by its cashier, decided by another person; the
// payment and its receipt stay. The drawer, the payout list, the refund origin, the journal and the sub-ledger then say the same. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals";
import { correctionSheet, correctMethod } from "../../src/modules/cashier/corrections/corrections";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { recordGatewaySettlement, rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { getReceipt, issueKasirInvoice, kasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { getShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { topUpBalance } from "../../src/modules/packages/packages";
import { runOutboxBatch } from "../../src/workers/outbox";
import { dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";
import { shownSubject } from "../support/approval-subject";

let w: PackageWorld;
let FO2: P; let AUD: P;
let n = 0;
const ref = () => `RRN${String(100000 + ++n)}`;
const cash = (amount: number) => ({ method: "cash", amount, cashTendered: amount });
const qris = (amount: number, reference = ref()) => ({ method: "qris_manual", amount, details: { reference } });
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
type Paid = { id: string; receipt_id: string; shift_id: string; invoice: string; line: string };

async function pay(by: P, tenders: object[], total: number): Promise<Paid[]> {
  const pid = await w.patient(w.A, w.A.b1);
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  const itemId = await item(total);
  await w.as(by, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId, quantity: 1 }]));
  await w.as(by, (db) => receivePayment(db, key(), invoiceId, tenders as never));
  return sql(`select y.id, y.receipt_id, y.shift_id, y.invoice_id invoice, (select l.id from invoice_lines l where l.invoice_id = y.invoice_id limit 1) line from payments y where y.invoice_id = $1 order by y.seq`, [invoiceId]) as Promise<Paid[]>;
}
const ask = (by: P, payment: string, method: "cash" | "qris_manual" | "edc" | "transfer", details?: Record<string, string>, k = key()) =>
  w.as(by, (db) => correctMethod(db, k, payment, { method, details, reason: "Salah tekan metode" }));
const approvalOf = async (correction: string) => (await sql(`select approval_id from payment_method_corrections where id = $1`, [correction]))[0].approval_id as string;
const approve = async (by: P, correction: string, yes = true) => { const a = await approvalOf(correction); return w.as(by, (db) => decideApproval(db, a, yes, yes ? undefined : "Tidak benar")); };
const shiftLine = async (shift: string, method: string) => Number((await sql(`select expected from cash_shift_expected($1, $2) where method = $3`, [w.A.tenantId, shift, method]))[0]?.expected ?? 0);
const account = async (k: string) => Number((await sql(`select coalesce(sum(l.debit - l.credit), 0) s from journal_lines l join ledger_accounts a on a.id = l.account_id where a.tenant_id = $1 and a.key = $2`, [w.A.tenantId, k]))[0].s);
async function drain() {
  for (let i = 0; i < 40; i++) {
    const [r] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "koreksi", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped === 0) return;
  }
}
/** Drawer, payout and bank: the sub-ledger as the journal has it. */
async function agree() {
  await drain();
  const r = await w.as(w.FIN, (db) => rollforward(db, { from: dayAt(-1), to: dayAt() } as never)) as unknown as { ledgers: Record<string, { by_dim: Record<string, number>; closing: number }>; checks: { receipts: { ledger_mismatch: boolean } } };
  expect(r.checks.receipts.ledger_mismatch).toBe(false);
  expect(r.ledgers.cash_bank.by_dim.cash ?? 0).toBe(await account("cash_shift"));
  expect(r.ledgers.cash_bank.by_dim.bank ?? 0).toBe(await account("bank"));
  expect(r.ledgers.gateway_clearing.closing).toBe(await account("gateway_clearing"));
  return r.ledgers;
}

const items = new Map<number, string>();
async function item(price: number) {
  if (!items.has(price)) {
    const { publish } = await import("../../src/modules/catalog/catalog");
    items.set(price, (await w.as(w.OWN, (db) => publish(db, { kind: "service", code: `KM-${price}` }, { name: `Facial ${price}`, tax_category: "non_object", tax_basis: "Uji", normal_price: price } as never, "Layanan"))).itemId);
  }
  return items.get(price)!;
}

beforeAll(async () => {
  w = await packageWorld();
  FO2 = await w.person(w.A, "fo_cashier", w.A.b1); AUD = await w.person(w.A, "auditor");
}, 300_000);
afterAll(() => w?.close());

describe("QRIS recorded for cash", () => {
  it("counts as cash everywhere after another person approved; the payment and the receipt text stay", async () => {
    const [p] = await pay(w.FO, [qris(300_000)], 300_000);
    await agree();
    const before = { cash: await shiftLine(p.shift_id, "cash"), qris: await shiftLine(p.shift_id, "qris_manual"), drawer: await account("cash_shift"), clearing: await account("gateway_clearing") };
    const body = (await w.as(w.FO, (db) => getReceipt(db, p.receipt_id))).body;
    const k = key();
    const { correctionId } = await ask(w.FO, p.id, "cash", undefined, k);
    expect((await ask(w.FO, p.id, "cash", undefined, k)).correctionId).toBe(correctionId); // double submit
    expect(await why(ask(w.FO, p.id, "cash"))).toBe("ERR_VERSION_CONFLICT:correction_pending");
    expect(await shiftLine(p.shift_id, "cash")).toBe(before.cash); // nothing moves before the decision
    // the count waits for the decision
    expect((await w.as(w.FO, (db) => getShift(db, p.shift_id))).correction_pending).toBe(1);
    expect(await why(w.as(w.FO, (db) => submitShiftCount(db, key(), p.shift_id, { countedCash: 1 })))).toBe("ERR_VERSION_CONFLICT:correction_pending");
    // who decides: never the one who asked, never the front office
    expect(await why(approve(w.FO, correctionId))).toMatch(/^ERR_APPROVER_IS_REQUESTER/);
    expect(await why(approve(FO2, correctionId))).toMatch(/^ERR_/);
    const a = await approvalOf(correctionId);
    expect(await w.as(w.MGR, (db) => shownSubject(db, "manager", a))).toMatchObject({ changes: [{ before: "QRIS", after: "Tunai" }], link: { href: `/kasir/struk/${p.receipt_id}` } });
    await approve(w.MGR, correctionId);
    expect(await shiftLine(p.shift_id, "cash")).toBe(before.cash + 300_000);
    expect(await shiftLine(p.shift_id, "qris_manual")).toBe(before.qris - 300_000);
    const r = await w.as(w.FO, (db) => getReceipt(db, p.receipt_id));
    expect(r.body).toBe(body);
    expect(r.payments[0]).toMatchObject({ method: "cash", first_method: "qris_manual", amount: 300_000 });
    expect((await w.as(w.FO, (db) => kasirInvoice(db, p.invoice))).receipts[0].payments[0].method).toBe("cash");
    expect((await sql(`select method from payments where id = $1`, [p.id]))[0].method).toBe("qris_manual");
    expect((await sql(`select total::int t, cash::int c from line_paid_parts($1, $2, '{}')`, [w.A.tenantId, p.line]))[0]).toEqual({ t: 300_000, c: 300_000 }); // a refund may now leave in cash
    await agree();
    expect(await account("cash_shift")).toBe(before.drawer + 300_000);
    expect(await account("gateway_clearing")).toBe(before.clearing - 300_000);
  });

  it("a rejected or withdrawn request changes nothing, and it may be asked again", async () => {
    const [p] = await pay(w.FO, [cash(120_000)], 120_000);
    const cashBefore = await shiftLine(p.shift_id, "cash");
    const one = await ask(w.FO, p.id, "transfer", { reference: "TRF-1" });
    await approve(w.OWN, one.correctionId, false);
    const two = await ask(w.FO, p.id, "edc", { card_type: "Debit" });
    await w.as(w.FO, async (db) => cancelApproval(db, await approvalOf(two.correctionId)));
    expect(await shiftLine(p.shift_id, "cash")).toBe(cashBefore);
    const s = await w.as(w.FO, (db) => correctionSheet(db, p.receipt_id));
    expect(s.payments[0].corrections.map((c) => c.state)).toEqual(["cancelled", "rejected"]);
    expect(s.payments[0]).toMatchObject({ method: "cash", mine: true, blocked: null });
    // corrected, then corrected back: the last approved one counts, both stay
    await approve(w.MGR, (await ask(w.FO, p.id, "transfer")).correctionId);
    await approve(w.MGR, (await ask(w.FO, p.id, "cash")).correctionId);
    expect(await shiftLine(p.shift_id, "cash")).toBe(cashBefore);
    expect((await sql(`select state from payment_method_corrections where payment_id = $1 order by requested_at desc limit 2`, [p.id])).map((x) => x.state)).toEqual(["approved", "replaced"]);
    await agree();
  });

  it("one part of a split payment, and a balance top-up", async () => {
    const [a, b] = await pay(w.FO, [cash(100_000), { method: "edc", amount: 50_000, details: { card_type: "Debit" } }], 150_000);
    const edc = await shiftLine(a.shift_id, "edc");
    await approve(w.MGR, (await ask(w.FO, b.id, "qris_manual", { reference: ref() })).correctionId);
    expect(await shiftLine(a.shift_id, "edc")).toBe(edc - 50_000);
    const pid = await w.patient(w.A, w.A.b1);
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, w.A.b1, { method: "transfer", amount: 80_000 } as never));
    const [t] = await sql(`select y.id from payments y where y.patient_id = $1`, [pid]);
    // Paket & Saldo leads from the balance entry to its receipt, where the correction starts
    const slip = await w.as(w.FO, async (db) => (await db.query(`select t.receipt_id from balance_top_ups t join balance_entries e on e.source_id = t.id and e.source_kind = 'balance_top_up' join balance_accounts a on a.id = e.account_id where a.patient_id = $1`, [pid])).rows);
    expect(slip).toEqual([{ receipt_id: expect.any(String) }]);
    const origin = async () => Number((await sql(`select cash from balance_origin($1, $2)`, [w.A.tenantId, pid]))[0].cash);
    expect(await origin()).toBe(0);
    await approve(w.MGR, (await ask(w.FO, t.id, "cash")).correctionId);
    expect(await origin()).toBe(80_000);
    await agree();
  });
});

describe("what is refused", () => {
  it("method, reference and reason", async () => {
    const used = ref();
    await pay(w.FO, [qris(90_000, used)], 90_000);
    const [p] = await pay(w.FO, [cash(90_000)], 90_000);
    expect(await why(ask(w.FO, p.id, "cash"))).toBe("ERR_INVALID_INPUT:method");
    expect(await why(ask(w.FO, p.id, "balance" as never))).toBe("ERR_INVALID_INPUT:method");
    expect(await why(ask(w.FO, p.id, "qris_manual", { reference: "12" }))).toBe("ERR_INVALID_INPUT:qris_reference");
    expect(await why(ask(w.FO, p.id, "qris_manual", { reference: used.toLowerCase() }))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    expect(await why(w.as(w.FO, (db) => correctMethod(db, key(), p.id, { method: "edc", reason: "x" })))).toBe("ERR_INVALID_INPUT:correction_reason");
    // a reference that a waiting correction holds cannot pay another bill
    const held = ref();
    await ask(w.FO, p.id, "qris_manual", { reference: held });
    expect(await why(pay(w.FO, [qris(90_000, held)], 90_000))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    await w.as(w.FO, async (db) => cancelApproval(db, (await sql(`select approval_id from payment_method_corrections where payment_id = $1`, [p.id]))[0].approval_id));
  });

  it("a method the clinic switched off after the page was opened", async () => {
    const { changeSetting } = await import("../../src/modules/settings/settings");
    const methods = (metode: string[]) => w.as(w.OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode, provider: "mock", link_jam: 24 }, reason: "Uji koreksi metode" }));
    const [p] = await pay(w.FO, [cash(60_000)], 60_000);
    await methods(["tunai", "qris", "transfer", "saldo"]);
    try { expect(await why(ask(w.FO, p.id, "edc"))).toBe("ERR_NOT_AVAILABLE:method_disabled"); } finally { await methods(["tunai", "qris", "edc", "transfer", "saldo"]); }
  });

  it("a reference taken off a wrong payment serves the payment it belongs to", async () => {
    const r = ref();
    const [wrong] = await pay(w.FO, [qris(55_000, r)], 55_000), [right] = await pay(w.FO, [cash(55_000)], 55_000);
    expect(await why(ask(w.FO, right.id, "qris_manual", { reference: r }))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    await approve(w.MGR, (await ask(w.FO, wrong.id, "cash")).correctionId);
    await approve(w.MGR, (await ask(w.FO, right.id, "qris_manual", { reference: r })).correctionId);
    // it is held again, so the first one cannot go back to it
    expect(await why(ask(w.FO, wrong.id, "qris_manual", { reference: r }))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    await agree();
  });

  it("another cashier, a reader, another clinic", async () => {
    const [p] = await pay(w.FO, [cash(70_000)], 70_000);
    expect(await why(ask(FO2, p.id, "transfer"))).toMatch(/^ERR_FORBIDDEN:only the cashier/);
    expect(await why(ask(w.MGR, p.id, "transfer"))).toMatch(/^ERR_FORBIDDEN:only the cashier/);
    expect(await why(ask(AUD, p.id, "transfer"))).toMatch(/^ERR_FORBIDDEN/);
    const BOWN = await w.person(w.B, "owner");
    expect(await why(ask(BOWN, p.id, "transfer"))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(BOWN, (db) => correctionSheet(db, p.receipt_id)))).toMatch(/^ERR_NOT_FOUND/);
    const c = await ask(w.FO, p.id, "transfer");
    expect((await w.as(BOWN, (db) => db.query(`select 1 from payment_method_corrections`))).rowCount).toBe(0);
    expect(await why(approve(BOWN, c.correctionId))).toMatch(/^ERR_NOT_FOUND/);
    expect((await w.as(AUD, (db) => correctionSheet(db, p.receipt_id))).payments[0].corrections[0].reason).toBeNull();
    await approve(w.OWN, c.correctionId);
    await expect(w.as(w.FO, (db) => db.query(`select 1 from payments_now`))).rejects.toThrow(/permission denied/);
    await expect(sql(`update payment_method_corrections set method_to = 'edc' where id = $1`, [c.correctionId])).rejects.toThrow();
    await expect(sql(`delete from payment_method_corrections where id = $1`, [c.correctionId])).rejects.toThrow();
  });

  it("a refund asked, a payout recorded, a shift counted", async () => {
    const [r] = await pay(w.FO, [cash(60_000)], 60_000);
    const c = await ask(w.FO, r.id, "transfer");
    const back = () => w.as(w.FO, (db) => requestRefund(db, key(), r.line, { amount: 60_000, reason: "Pasien batal", destination: "cash", cause: "clinic" } as never));
    expect(await why(back())).toBe("ERR_VERSION_CONFLICT:correction_pending"); // 0471: how it was paid is decided first
    await approve(w.MGR, c.correctionId, false);
    await back();
    expect(await why(ask(w.FO, r.id, "edc"))).toBe("ERR_VERSION_CONFLICT:refunded");

    const [q] = await pay(w.FO, [qris(40_000)], 40_000);
    const open = Number((await sql(`select sum(x.amount) s from payments_now x where x.tenant_id = $1 and x.branch_id = $2 and x.method = 'qris_manual'`, [w.A.tenantId, w.A.b1]))[0].s);
    await w.as(w.FIN, (db) => recordGatewaySettlement(db, key(), { branchId: w.A.b1, method: "qris_manual", settledOn: dayAt(), gross: open, received: open, reference: "STL-KM-1" } as never));
    expect(await why(ask(w.FO, q.id, "cash"))).toBe("ERR_VERSION_CONFLICT:settled");

    const [s] = await pay(w.FO, [cash(30_000)], 30_000);
    const exp = await shiftLine(s.shift_id, "cash");
    await w.as(w.FO, (db) => submitShiftCount(db, key(), s.shift_id, { countedCash: exp }));
    expect(await why(ask(w.FO, s.id, "edc"))).toBe("ERR_VERSION_CONFLICT:shift_not_open");
    expect((await w.as(w.FO, (db) => correctionSheet(db, s.receipt_id))).payments[0].blocked).toBe("shift_not_open");
    await agree();
  });
});
