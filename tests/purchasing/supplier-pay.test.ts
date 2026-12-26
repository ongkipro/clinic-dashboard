// Paying suppliers (GF-9, 0536): several invoices in one transfer, an account that another person checked, money paid before the goods come, and the books equal to the lists.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { advanceOrders, decideAccount, proposeAccount, supplierAccountsOf } from "../../src/modules/purchasing/accounts";
import { allocatePayment, getPurchaseOrder, payableOverview, type PoDetail, recordInvoice, recordPayment, reversePayable, savePurchaseOrder, sendPurchaseOrder } from "../../src/modules/purchasing/payables/payables";
import { getPayable, submitReceipt } from "../../src/modules/purchasing/rules/rules";
import { runOutboxBatch } from "../../src/workers/outbox";
import { day, type GoodsWorld, goodsWorld, type Item, key, type Person, why } from "../support/goods-world";

let w: GoodsWorld, it1: Item, n = 0;
beforeAll(async () => { w = await goodsWorld("Bayar Pemasok"); it1 = await w.item("material", "BYR1"); }, 300_000);
afterAll(async () => { await w?.close(); });
/** goods of one receipt and their invoice */
async function bill(amount: number): Promise<string> {
  const batch = await w.buy(it1, "1", amount);
  const r = (await w.h.admin.query(`select id from supplier_receipts where batch_id = $1`, [batch])).rows[0].id as string;
  return (await w.as(w.PUR, (db) => recordInvoice(db, key(), w.b1, { supplierId: w.supplier, number: `BP-${++n}`, invoiceDate: day(0), lines: [{ receiptId: r }] }))).invoiceId;
}
type Pay = Partial<Parameters<typeof recordPayment>[3]> & { amount: number };
const pay = (x: Pay, k = key(), p: Person = w.FIN) => w.as(p, (db) => recordPayment(db, k, w.b1, { supplierId: w.supplier, method: "bank_transfer", paidOn: day(0), reference: `TRF-${++n}`, ...x }));
const left = async (id: string) => Number((await w.as(w.FIN, (db) => getPayable(db, id))).invoice.outstanding);
const payments = async () => (await w.h.admin.query(`select count(*)::int n from supplier_payments where tenant_id = $1`, [w.tenantId])).rows[0].n as number;
const book = async (account: string) => Number((await w.h.admin.query(`select coalesce(sum(l.debit - l.credit), 0) n from journal_lines l join ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id where l.tenant_id = $1 and a.key = $2`, [w.tenantId, account]).catch(() => ({ rows: [{ n: NaN }] }))).rows[0].n);
async function ledgerTies() {
  for (let i = 0; i < 30; i++) {
    const [r] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "bayar", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped === 0) break;
  }
  expect((await w.h.admin.query(`select * from ledger_opening_differences($1)`, [w.tenantId])).rows).toEqual([]);
}
const order = async (quantity: string, unitPrice: number) => {
  const { poId } = await w.as(w.PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: w.supplier, branchId: w.b1, lines: [{ itemId: it1.id, quantity, unitPrice }] }));
  await w.as(w.PUR, (db) => sendPurchaseOrder(db, key(), poId));
  return poId;
};

describe("Bayar Minggu Ini", () => {
  it("one transfer settles three invoices, each by its own amount; a double press pays once; the books agree", async () => {
    const [a, b, c] = [await bill(100_000), await bill(250_000), await bill(70_000)];
    const k = key(), x: Pay = { amount: 400_000, exact: true, reference: "TRF-MINGGU", allocations: [{ invoiceId: a, amount: 100_000 }, { invoiceId: b, amount: 250_000 }, { invoiceId: c, amount: 50_000 }] };
    const first = await pay(x, k);
    expect(await pay(x, k)).toEqual({ paymentId: first.paymentId, replayed: true });
    expect([await left(a), await left(b), await left(c)]).toEqual([0, 0, 20_000]);
    expect((await w.h.admin.query(`select amount::int, advance_amount::int from supplier_payments where id = $1`, [first.paymentId])).rows).toEqual([{ amount: 400_000, advance_amount: 0 }]);
    await ledgerTies();
  });
  it("an invoice paid meanwhile, or a sum that is not the payment, stops all of it", async () => {
    const [a, b] = [await bill(100_000), await bill(40_000)];
    await pay({ amount: 100_000, allocations: [{ invoiceId: a }] });
    const before = await payments(), both = [{ invoiceId: a, amount: 100_000 }, { invoiceId: b, amount: 40_000 }];
    expect(await why(pay({ amount: 140_000, exact: true, allocations: both }))).toMatch(/^ERR_VERSION_CONFLICT/);
    expect(await why(pay({ amount: 50_000, exact: true, allocations: [{ invoiceId: b, amount: 40_000 }] }))).toBe("ERR_VERSION_CONFLICT:invoice_changed");
    expect(await payments()).toBe(before);
    expect(await left(b)).toBe(40_000);
  });
  it("purchasing does not pay, and another clinic does not reach the invoice", async () => {
    const a = await bill(10_000);
    expect(await why(pay({ amount: 10_000, exact: true, allocations: [{ invoiceId: a, amount: 10_000 }] }, key(), w.PUR))).toMatch(/^ERR_FORBIDDEN/);
    const fin = await w.person(w.other, "finance");
    expect(await why(w.as(fin, (db) => recordPayment(db, key(), w.other.b1, { supplierId: w.supplier, amount: 10_000, method: "cash", paidOn: day(0), exact: true, allocations: [{ invoiceId: a, amount: 10_000 }] })))).toMatch(/^ERR_/);
    expect(await left(a)).toBe(10_000);
  });
});

describe("Rekening pemasok", () => {
  const acc = { bank: "BCA", number: "123-456 7890", holder: "PT Pemasok Uji" };
  const list = (p: Person = w.FIN) => w.as(p, (db) => supplierAccountsOf(db, w.supplier));
  const propose = (p: Person, a: typeof acc, k = key()) => w.as(p, (db) => proposeAccount(db, k, w.supplier, a));
  const decide = (p: Person, id: string, action: "approve" | "reject" | "withdraw", note: string | null = null) => w.as(p, (db) => decideAccount(db, key(), id, action, note));
  it("is used only after another person approved it; a transfer keeps the number it was sent to", async () => {
    const k = key(), one = await propose(w.FIN, acc, k);
    expect(await propose(w.FIN, acc, k)).toEqual({ accountId: one.accountId, replayed: true });
    expect(await why(propose(w.PUR, { ...acc, number: "99999999" }))).toBe("ERR_VERSION_CONFLICT:account_waiting");
    expect(await why(decide(w.FIN, one.accountId, "approve"))).toBe("ERR_FORBIDDEN:account_own");
    expect(await why(decide(w.PUR, one.accountId, "approve"))).toMatch(/^ERR_FORBIDDEN/);
    const usedBy = async (id: string) => (await w.h.admin.query(`select account_id from supplier_payments where id = $1`, [id])).rows[0].account_id;
    const early = await pay({ amount: 1_000, allocations: [{ invoiceId: await bill(1_000) }] });
    expect(await usedBy(early.paymentId)).toBeNull();
    await decide(w.OWN, one.accountId, "approve");
    expect(await why(decide(w.OWN, one.accountId, "reject", "Salah nomor"))).toBe("ERR_VERSION_CONFLICT:account_decided");
    const later = await pay({ amount: 1_000, allocations: [{ invoiceId: await bill(1_000) }] });
    expect(await usedBy(later.paymentId)).toBe(one.accountId);
    expect(await why(propose(w.PUR, { ...acc, number: "1234567890" }))).toBe("ERR_INVALID_INPUT:account_same");
    // a change: the old one stays in force until the new one is approved, and stays readable
    const two = await propose(w.PUR, { ...acc, number: "5550001112" });
    expect((await list()).find((x) => x.state === "active")!.number).toBe("1234567890");
    await decide(w.FIN, two.accountId, "approve");
    expect((await list()).map((x) => [x.number, x.state])).toEqual([["5550001112", "active"], ["1234567890", "replaced"]]);
    const three = await propose(w.PUR, { ...acc, number: "777000111" });
    expect(await why(decide(w.FIN, three.accountId, "reject"))).toBe("ERR_INVALID_INPUT:account_decision");
    expect(await why(decide(w.FIN, three.accountId, "withdraw"))).toBe("ERR_FORBIDDEN:account_not_yours");
    await decide(w.FIN, three.accountId, "reject", "Nama pemilik tidak sama");
    expect(await usedBy(later.paymentId)).toBe(one.accountId);
  });
  it("a person who left reads no account and no recipe any more, also in a request that was already open", async () => {
    const fin = await w.person({ tenantId: w.tenantId, b1: w.b1 } as never, "finance"), mgr = await w.person({ tenantId: w.tenantId, b1: w.b1 } as never, "manager");
    await w.h.admin.query(`insert into stock_making_switches (tenant_id, enabled, command_key, by) values ($1, true, $2, $3)`, [w.tenantId, key(), w.OWN.staffId]);
    const reads = (p: Person, table: string) => w.as(p, async (db) => {
      const n = async () => (await db.query(`select count(*)::int n from ${table}`)).rows[0].n as number;
      const now = await n();
      await w.h.admin.query(`update memberships m set effective_to = clock_timestamp() from staff s where s.tenant_id = m.tenant_id and s.membership_id = m.id and s.id = $1`, [p.staffId]);
      return [now > 0, await n()];
    });
    expect(await reads(fin, "supplier_accounts")).toEqual([true, 0]);
    expect(await reads(mgr, "stock_making_switches")).toEqual([true, 0]);
  });
  it("wrong numbers are refused, the counter and another clinic read none", async () => {
    for (const a of [{ ...acc, number: "12a45" }, { ...acc, number: "1" }, { ...acc, holder: "" }]) expect(await why(propose(w.PUR, a))).toBe("ERR_INVALID_INPUT:account");
    expect(await why(list(w.FO))).toMatch(/^ERR_FORBIDDEN/);
    expect(await list(w.other.PUR)).toEqual([]);
    expect(await why(propose(w.other.PUR, acc))).toMatch(/^ERR_NOT_FOUND/);
  });
});

describe("Bayar di Muka", () => {
  it("at most the goods still to come; in the books at once, used for the invoice once, and taken back with a reason", async () => {
    await ledgerTies();
    const bank = await book("bank"), po = await order("10", 50_000);
    const open = async () => (await w.as(w.FIN, (db) => advanceOrders(db, w.b1))).find((x) => x.id === po)?.left;
    expect(await open()).toBe(500_000);
    expect(await why(pay({ amount: 500_001, poId: po }))).toBe("ERR_INVALID_INPUT:advance_above_po");
    const k = key(), adv = await pay({ amount: 200_000, poId: po, reference: "DP-1" }, k);
    expect((await pay({ amount: 200_000, poId: po, reference: "DP-1" }, k)).replayed).toBe(true);
    expect(await open()).toBe(300_000);
    expect(await why(pay({ amount: 300_001, poId: po }))).toBe("ERR_INVALID_INPUT:advance_above_po");
    const seen = (await w.as(w.PUR, (db) => getPurchaseOrder(db, po))) as PoDetail;
    expect(seen.advance).toEqual({ paid: 200_000, left: 200_000 });
    await ledgerTies();
    expect([await book("supplier_advance"), (await book("bank")) - bank]).toEqual([200_000, -200_000]);
    // the goods and their invoice come; the money already paid is used, and the bank is not credited again
    const { receiptId } = await w.as(w.PH, (db) => submitReceipt(db, key(), w.b1, { supplierId: w.supplier, poId: po, lines: [{ itemId: it1.id, batchNo: `ADV${++n}`, expiry: day(300), quantity: "10" }] }));
    const rows = (await w.h.admin.query(`select id from supplier_receipts where source_id = $1`, [receiptId])).rows as { id: string }[];
    const { invoiceId } = await w.as(w.PUR, (db) => recordInvoice(db, key(), w.b1, { supplierId: w.supplier, number: `BP-${++n}`, invoiceDate: day(0), lines: rows.map((r) => ({ receiptId: r.id })) }));
    expect((await w.as(w.FIN, (db) => getPayable(db, invoiceId))).advances[0]).toMatchObject({ id: adv.paymentId, left: 200_000, own: true });
    expect(await why(pay({ amount: 1_000, poId: po }))).toMatch(/^ERR_/);
    await w.as(w.FIN, (db) => allocatePayment(db, key(), adv.paymentId, [{ invoiceId }]));
    expect(await left(invoiceId)).toBe(300_000);
    expect(await why(w.as(w.FIN, (db) => allocatePayment(db, key(), adv.paymentId, [{ invoiceId }])))).toMatch(/nothing_unallocated/);
    await ledgerTies();
    expect([await book("supplier_advance"), (await book("bank")) - bank]).toEqual([0, -200_000]);
    await w.as(w.FIN, (db) => reversePayable(db, key(), "payment", adv.paymentId, "Transfer ditolak bank"));
    expect(await left(invoiceId)).toBe(500_000);
    await ledgerTies();
    expect([await book("supplier_advance"), (await book("bank")) - bank]).toEqual([0, 0]);
  });
  it("more than an invoice asks is an advance too; a draft order takes none; nobody but finance pays", async () => {
    const a = await bill(30_000);
    const p = await pay({ amount: 45_000, allocations: [{ invoiceId: a }] });
    await ledgerTies();
    expect(await book("supplier_advance")).toBe(15_000);
    expect((await w.as(w.FIN, (db) => payableOverview(db, w.b1))).payments.find((x) => x.id === p.paymentId)!.unallocated).toBe(15_000);
    const { poId } = await w.as(w.PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: w.supplier, branchId: w.b1, lines: [{ itemId: it1.id, quantity: "1", unitPrice: 50_000 }] }));
    expect(await why(pay({ amount: 1_000, poId }))).toBe("ERR_VERSION_CONFLICT:po_not_waiting");
    await w.as(w.PUR, (db) => sendPurchaseOrder(db, key(), poId));
    for (const who of [w.PUR, w.OWN, w.FO]) expect(await why(pay({ amount: 1_000, poId }, key(), who))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("reversed before it was posted: both entries stand and the books agree", async () => {
    const po = await order("2", 10_000), adv = await pay({ amount: 5_000, poId: po }), before = 15_000;
    await w.as(w.FIN, (db) => reversePayable(db, key(), "payment", adv.paymentId, "Salah PO"));
    await ledgerTies();
    expect(await book("supplier_advance")).toBe(before);
  });
});
