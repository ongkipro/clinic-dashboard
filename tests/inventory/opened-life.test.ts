// Tahan setelah dibuka and testers (GF-7, 0519): the months of an item stand on the label and limit a tester, never past the date of the pack; an empty field changes nothing; Ganti Tester closes
// the old one and takes one from stock. Synthetic data.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { labelBlocks, labelText } from "../../src/app/(app)/apotek/label-text";
import { closeTester, hoursOf, keepOpen, openTester, sampleList, setKeepOpen, testers } from "../../src/modules/inventory/samples";
import { getItem } from "../../src/modules/inventory/stock";
import { day, type GoodsWorld, goodsWorld, type Item, key, type Person, why } from "../support/goods-world";

let w: GoodsWorld;
beforeAll(async () => { w = await goodsWorld("Tahan Dibuka"); }, 300_000);
afterAll(async () => { await w?.close(); });
const months = (it: Item, m: number | null, p: Person = w.PH) => w.as(p, (db) => setKeepOpen(db, key(), it.id, m));
const opened = async (it: Item, batch: string, o: { p?: Person; k?: string; replaces?: string } = {}) => {
  const depotId = (await w.h.admin.query(`select depot_id as id from batch_holdings where batch_id = $1 and quantity > 0 limit 1`, [batch])).rows[0].id as string;
  return w.as(o.p ?? w.PH, (db) => openTester(db, o.k ?? key(), { batchId: batch, depotId, usedBy: w.PH.staffId, note: "meja depan", replaces: o.replaces }));
};
const open = async (it: Item, p: Person = w.PH) => (await w.as(p, (db) => testers(db, null))).filter((t) => t.item_id === it.id);
const left = async (it: Item) => (await w.as(w.PH, (db) => getItem(db, it.id, null))).batches.reduce((n, b) => n + b.quantity, 0);
const addMonths = (m: number) => w.h.admin.query(`select ($1::date + make_interval(months => $2))::date::text as d`, [day(0), m]).then((r) => r.rows[0].d as string);

describe("how long it keeps once opened", () => {
  it("months from 1 to 36 by who keeps the items; empty takes it away; refused for others and another clinic", async () => {
    const it1 = await w.item("product", "TH1");
    await months(it1, 6);
    expect((await w.as(w.PH, (db) => keepOpen(db, [it1.id]))).get(it1.id)).toBe(6);
    expect(await why(months(it1, 37))).toBe("ERR_INVALID_INPUT:keep_open");
    expect(await why(months(it1, 3, w.NUR))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(months(it1, 3, w.other.PH))).toMatch(/^ERR_NOT_FOUND/);
    await months(it1, null);
    expect((await w.as(w.PH, (db) => keepOpen(db, [it1.id]))).size).toBe(0);
  });
  it("the label says it only when it is filled, and a compounded medicine keeps its own date", () => {
    const d = { id: crypto.randomUUID(), state: "queued", suggestion: [{ expiry: "2027-06-30" }], compounding: null, patient: { name: "Rina" }, birth_date: null, item: { name: "Krim", unit: "pcs" }, quantity: 1, prescription: null, external_use: true, queued_at: new Date().toISOString() } as never;
    const head = { clinic: "K", branch: "C", address: null, timezone: "Asia/Jakarta", pharmacist: "A" };
    const text = (m: number | null) => labelBlocks(labelText(d, head, null, m), "50x30").body.map((b) => b.text);
    expect(text(6)).toContain("Setelah dibuka, pakai paling lama 6 bulan");
    expect(text(null).join()).not.toContain("Setelah dibuka");
    expect([hoursOf(6), hoursOf(36)]).toEqual([4380, 8760]);
  });
});
describe("testers", () => {
  it("use before is the months from today, never past the pack; without months it is the date of the pack", async () => {
    const it1 = await w.item("product", "TS1"), far = await w.buy(it1, "5", 10_000, { expiry: day(700) }), near = await w.buy(it1, "5", 10_000, { expiry: day(40) });
    await opened(it1, far); expect((await open(it1))[0].use_before).toBe(day(700));
    await months(it1, 6);
    await opened(it1, far); await opened(it1, near);
    expect((await open(it1)).map((t) => t.use_before)).toEqual([day(40), await addMonths(6), day(700)]);
    expect(await left(it1)).toBe(7);
    expect((await w.as(w.PH, (db) => sampleList(db, null))).rows.filter((r) => r.item.stock_item_id === it1.id)).toHaveLength(3);
  });
  it("Ganti Tester closes the old one once and takes one from stock; double press once", async () => {
    const it1 = await w.item("product", "TS2"), batch = await w.buy(it1, "5", 10_000), k = key();
    const { testerId } = await opened(it1, batch);
    const a = await opened(it1, batch, { k, replaces: testerId }), b = await opened(it1, batch, { k, replaces: testerId });
    expect([b.testerId, b.replayed, await left(it1)]).toEqual([a.testerId, true, 3]);
    expect((await open(it1)).map((t) => t.id)).toEqual([a.testerId]);
    expect(await why(opened(it1, batch, { replaces: testerId }))).toBe("ERR_VERSION_CONFLICT:tester_closed");
    expect(await left(it1)).toBe(3);
    const other = await w.item("product", "TS3"), foreign = await w.buy(other, "2", 10_000);
    expect(await why(opened(other, foreign, { replaces: a.testerId }))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("only the pharmacist of the branch; other clinic sees nothing; taking away needs a reason; history stays", async () => {
    const it1 = await w.item("product", "TS4"), batch = await w.buy(it1, "5", 10_000), { testerId } = await opened(it1, batch);
    const close = (p: Person, reason = "kotor") => w.as(p, (db) => closeTester(db, key(), testerId, reason));
    expect(await why(opened(it1, batch, { p: w.MGR }))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(close(w.PH2))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(close(w.other.PH))).toMatch(/^ERR_NOT_FOUND/);
    expect(await open(it1, w.other.PH)).toEqual([]);
    expect(await open(it1, w.PH2)).toEqual([]);
    expect(await why(close(w.PH, " "))).toBe("ERR_INVALID_INPUT:tester_reason");
    await close(w.PH);
    expect(await open(it1)).toEqual([]);
    expect(await why(w.h.admin.query(`delete from stock_testers where id = $1`, [testerId]))).toMatch(/^raw:42501/);
  });
});
