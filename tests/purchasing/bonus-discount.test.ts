// Barang bonus on a receipt with a PO, and the discount of a PO line (GW-4, 0527). 10 + 1: eleven in stock at the price of ten, the debt is for ten, the order counts ten;
// partial deliveries, the receipt purchasing prepares, an item that was not ordered, a return, a correction, and the ledger equal to its lists. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { linesTotal, netPrice, percent } from "../../src/app/(app)/pembelian/po/[id]/ubah/model";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { getPurchaseOrder, lastPrices, type PoDetail, type PoInput, payableOverview, receiveGoods, type ReceiptLine, recordInvoice, savePurchaseOrder, sendPurchaseOrder } from "../../src/modules/purchasing/payables/payables";
import { getReceiptDraft, reverseReceipt, setPurchasingRules, submitReceipt } from "../../src/modules/purchasing/rules/rules";
import { returnToSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { runOutboxBatch } from "../../src/workers/outbox";
import { day, type GoodsWorld, goodsWorld, type Item, key, type Person, why } from "../support/goods-world";

let w: GoodsWorld;
beforeAll(async () => { w = await goodsWorld("Bonus Pembelian"); }, 300_000);
afterAll(async () => { await w?.close(); });
type Line = PoInput["lines"][number];
const save = (lines: Line[], po: string | null = null, k = key()) => w.as(w.PUR, (db) => savePurchaseOrder(db, k, po, { supplierId: w.supplier, branchId: w.b1, lines }));
const order = async (lines: Line[]) => { const { poId } = await save(lines); await w.as(w.PUR, (db) => sendPurchaseOrder(db, key(), poId)); return poId; };
const po = (id: string, p: Person = w.PUR) => w.as(p, (db) => getPurchaseOrder(db, id)) as Promise<PoDetail>;
let n = 0;
const line = (it: Item, quantity: string, x: Partial<ReceiptLine> = {}): ReceiptLine => ({ itemId: it.id, batchNo: `BN${++n}`, expiry: day(300), quantity, ...x });
const receive = (poId: string | null, lines: ReceiptLine[], p: Person = w.PH, k = key()) => w.as(p, (db) => submitReceipt(db, k, w.b1, { supplierId: w.supplier, poId, lines }));
const cost = async (it: Item) => (await w.h.admin.query(`select quantity::float8 q, value::int v from stock_costs where item_id = $1 and branch_id = $2`, [it.id, w.b1])).rows[0] as { q: number; v: number };
const rows = async (receipt: string) => (await w.h.admin.query(`select id, batch_id, bonus from supplier_receipts where source_id = $1 order by bonus`, [receipt])).rows as { id: string; batch_id: string; bonus: boolean }[];
const debt = async (receipt: string) => { const ids = (await rows(receipt)).map((r) => r.id); return (await w.as(w.PUR, (db) => payableOverview(db, w.b1))).uninvoiced.filter((u) => ids.includes(u.receipt_id)); };
async function ledgerTies() {
  for (let i = 0; i < 30; i++) {
    const [r] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "bonus", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped === 0) break;
  }
  expect((await w.h.admin.query(`select * from ledger_opening_differences($1)`, [w.tenantId])).rows).toEqual([]);
}

describe("Barang bonus", () => {
  it("10 + 1: eleven in stock at the value of ten, the debt and the order count ten; the bonus is not invoiced and is no last price", async () => {
    const it1 = await w.item("product", "BNS1"), id = await order([{ itemId: it1.id, quantity: "10", unitPrice: 11_000 }]);
    const k = key(), lines = [line(it1, "10"), line(it1, "1", { bonus: true, expiry: day(200) })];
    const { receiptId } = await receive(id, lines, w.PH, k);
    expect((await receive(id, lines, w.PH, k)).replayed).toBe(true); // a double press
    expect(await cost(it1)).toEqual({ q: 11, v: 110_000 }); // 10.000 each
    const seen = await po(id);
    expect(seen).toMatchObject({ state: "received", total: 110_000, lines: [{ ordered: 10, received: 10 }] });
    expect(seen.receipts[0].lines.map((l) => [l.quantity, l.bonus, l.grni]).sort()).toEqual([[1, true, 0], [10, false, 110_000]]);
    expect((await debt(receiptId!)).map((u) => [u.quantity, u.grni])).toEqual([[10, 110_000]]);
    const [paid, free] = await rows(receiptId!);
    const bill = (ids: string[]) => w.as(w.PUR, (db) => recordInvoice(db, key(), w.b1, { supplierId: w.supplier, number: `F-${++n}`, invoiceDate: day(0), lines: ids.map((x) => ({ receiptId: x })) }));
    expect(await why(bill([paid.id, free.id]))).toBe("ERR_INVALID_INPUT:bonus_not_invoiced");
    await bill([paid.id]);
    expect((await w.as(w.PUR, (db) => lastPrices(db, w.b1)))[it1.id].price).toBe(11_000);
    await ledgerTies();
  });
  it("in parts: a bonus that comes first leaves the order waiting; more than ordered is refused without the mark and nothing is written", async () => {
    const it1 = await w.item("product", "BNS2"), id = await order([{ itemId: it1.id, quantity: "10", unitPrice: 5_000 }]);
    const only = await receive(id, [line(it1, "1", { bonus: true })]);
    expect(await po(id)).toMatchObject({ state: "sent", lines: [{ received: 0 }] });
    await w.as(w.PH, (db) => reverseReceipt(db, key(), only.receiptId!, "Salah batch"));
    expect((await po(id)).state).toBe("sent");
    await receive(id, [line(it1, "1", { bonus: true })]);
    await receive(id, [line(it1, "4"), line(it1, "1", { bonus: true })]);
    expect(await po(id)).toMatchObject({ state: "partially_received", lines: [{ received: 4 }] });
    expect(await why(receive(id, [line(it1, "7")]))).toBe("ERR_INVALID_INPUT:more_than_ordered");
    await receive(id, [line(it1, "6")]);
    expect(await po(id)).toMatchObject({ state: "received", lines: [{ received: 10 }] });
    expect(await cost(it1)).toEqual({ q: 12, v: 50_000 });
  });
  it("an item that was not ordered may be a bonus and nothing else; without a PO or with a price it is refused", async () => {
    const it1 = await w.item("product", "BNS3"), gift = await w.item("material", "BNS3G"), id = await order([{ itemId: it1.id, quantity: "2", unitPrice: 5_000 }]);
    expect(await why(receive(id, [line(gift, "1")]))).toBe("ERR_INVALID_INPUT:item_not_ordered");
    expect(await why(receive(id, [line(it1, "2"), line(gift, "1", { bonus: true, unitCost: 500 })]))).toBe("ERR_INVALID_INPUT:bonus_without_po");
    expect(await why(receive(null, [line(gift, "1", { bonus: true })]))).toBe("ERR_INVALID_INPUT:bonus_without_po");
    expect(await why(w.as(w.PH, (db) => receiveGoods(db, key(), w.b1, { supplierId: w.supplier, lines: [line(gift, "1", { bonus: true })] })))).toBe("ERR_INVALID_INPUT:bonus_without_po");
    await receive(id, [line(it1, "2"), line(gift, "1", { bonus: true })]);
    expect(await cost(gift)).toEqual({ q: 1, v: 0 });
    expect((await po(id)).lines.map((l) => l.item_id)).toEqual([it1.id]);
    await ledgerTies();
  });
  it("prepared by purchasing, confirmed by the pharmacist: the mark stays, the paid line keeps the price of the order", async () => {
    await w.as(w.OWN, (db) => setPurchasingRules(db, key(), w.b1, day(0), true));
    const it1 = await w.item("product", "BNS4"), id = await order([{ itemId: it1.id, quantity: "10", unitPrice: 3_000 }]);
    expect(await why(receive(id, [line(it1, "11")], w.PUR))).toBe("ERR_INVALID_INPUT:more_than_ordered");
    const lines = [line(it1, "10"), line(it1, "1", { bonus: true })];
    const { draftId } = await receive(id, lines, w.PUR);
    expect((await w.as(w.PH, (db) => getReceiptDraft(db, draftId!))).lines.map((l) => [l.quantity, l.bonus]).sort()).toEqual([[1, true], [10, false]]);
    const { receiptId } = await w.as(w.PH, (db) => submitReceipt(db, key(), w.b1, { supplierId: w.supplier, poId: id, draftId, lines, check: { checked: true } }));
    expect(await cost(it1)).toEqual({ q: 11, v: 30_000 });
    expect((await debt(receiptId!)).map((u) => u.grni)).toEqual([30_000]);
  });
  it("back to the supplier and corrected: stock, order and ledger follow", async () => {
    const it1 = await w.item("product", "BNS5"), id = await order([{ itemId: it1.id, quantity: "10", unitPrice: 11_000 }]);
    const { receiptId } = await receive(id, [line(it1, "10"), line(it1, "1", { bonus: true })]);
    await w.as(w.PH, (db) => reverseReceipt(db, key(), receiptId!, "Salah hitung"));
    expect(await cost(it1)).toEqual({ q: 0, v: 0 });
    expect(await po(id)).toMatchObject({ state: "sent", lines: [{ received: 0 }] });
    const again = await receive(id, [line(it1, "10"), line(it1, "1", { bonus: true })]);
    const free = (await rows(again.receiptId!)).find((r) => r.bonus)!;
    const back = (quantity: string) => w.as(w.PH, (db) => returnToSupplier(db, key(), w.b1, { supplierId: w.supplier, batchId: free.batch_id, quantity, reason: "damaged", note: "Kemasan bonus rusak" } as never));
    expect(await why(back("2"))).toBe("ERR_INVALID_INPUT:not_delivered");
    await back("1");
    expect(await cost(it1)).toEqual({ q: 10, v: 100_000 });
    await ledgerTies();
  });
  it("another clinic and roles that do not receive are refused", async () => {
    const it1 = await w.item("product", "BNS6"), id = await order([{ itemId: it1.id, quantity: "1", unitPrice: 5_000 }]), l = [line(it1, "1", { bonus: true })];
    for (const p of [w.FO, w.MGR, w.FIN, w.OWN]) expect(await why(receive(id, l, p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.other.PH, (db) => submitReceipt(db, key(), w.other.b1, { supplierId: w.supplier, poId: id, lines: l })))).toMatch(/^ERR_NOT_FOUND/);
  });
});

describe("the discount of a PO line", () => {
  it("in percent or rupiah: the net price is the price of the order, the receipt and the stock", async () => {
    const [a, b] = [await w.item("product", "DSC1"), await w.item("product", "DSC2")];
    const { poId } = await save([{ itemId: a.id, quantity: "3", unitPrice: 9_999, discountPct: "12.5" }, { itemId: b.id, quantity: "2", unitPrice: 10_000, discountRp: 1_500 }]);
    const d = await po(poId), of = (it: Item) => d.lines.find((l) => l.item_id === it.id)!;
    expect(of(a)).toMatchObject({ unit_price: 8_749, list_price: 9_999, discount_pct: 12.5, discount_rp: null }); // 8.749,125
    expect(of(b)).toMatchObject({ unit_price: 8_500, list_price: 10_000, discount_pct: null, discount_rp: 1_500 });
    expect(d.total).toBe(3 * 8_749 + 2 * 8_500);
    expect((await po(poId, w.PH)).lines.map((l) => [l.unit_price, l.list_price, l.discount_pct, l.discount_rp])).toEqual([[null, null, null, null], [null, null, null, null]]); // the pharmacist sees no price
    // the draft is changed: the discount goes with the line that lost it
    await save([{ itemId: a.id, quantity: "3", unitPrice: 9_999 }, { itemId: b.id, quantity: "2", unitPrice: 10_000, discountRp: 1_500 }], poId);
    expect((await po(poId)).lines.find((l) => l.item_id === a.id)).toMatchObject({ unit_price: 9_999, list_price: null, discount_pct: null });
    await w.as(w.PUR, (db) => sendPurchaseOrder(db, key(), poId));
    await receive(poId, [line(b, "2")]);
    expect(await cost(b)).toEqual({ q: 2, v: 17_000 });
    expect(await why(w.h.admin.query(`update purchase_order_lines set discount_rp = 100, unit_price = 9900 where po_id = $1 and item_id = $2`, [poId, b.id]))).not.toBe("ok"); // frozen once sent
  });
  it("what is no discount is refused", async () => {
    const a = await w.item("product", "DSC3");
    for (const x of [{ discountPct: "0" }, { discountPct: "100.5" }, { discountPct: "1.234" }, { discountPct: "abc" }, { discountRp: 0 }, { discountRp: 10_001 }, { discountPct: "5", discountRp: 5 }])
      expect(await why(save([{ itemId: a.id, quantity: "1", unitPrice: 10_000, ...x }])), JSON.stringify(x)).toBe("ERR_INVALID_INPUT:line_discount");
  });
  it("the form works out the same net price as the database", () => {
    expect([percent("12,5"), percent("0"), percent("100"), percent("101"), percent("1,234")]).toEqual(["12.5", null, "100", null, null]);
    expect([netPrice(9_999, { kind: "pct", value: "12,5" }), netPrice(10_000, { kind: "rp", value: "1.500" }), netPrice(10_000, { kind: "rp", value: "10.001" }), netPrice(5, { kind: "pct", value: "50" }), netPrice(7, undefined)]).toEqual([8_749, 8_500, null, 3, 7]);
    expect(linesTotal([{ quantity: "3", price: "9.999", off: { kind: "pct", value: "12,5" } }, { quantity: "1", price: "100", off: { kind: "pct", value: "200" } }])).toBe(26_247);
  });
});
