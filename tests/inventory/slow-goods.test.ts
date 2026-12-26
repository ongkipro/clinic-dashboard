// Lambat dan Hampir Kedaluwarsa (GF-8, 0522): what counts as slow, what will be left over at the rate of use with the earlier batch first, the value for its readers only, and one decision per
// batch that hides it until its date. Synthetic data.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideBatch, promoWishes, type SlowAction, slowGoods } from "../../src/modules/inventory/slow";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { setSupply } from "../../src/modules/inventory/run-out";
import { day, type GoodsWorld, goodsWorld, type Item, key, type Person, why } from "../support/goods-world";

let w: GoodsWorld;
beforeAll(async () => { w = await goodsWorld("Stok Lambat"); }, 300_000);
afterAll(async () => { await w?.close(); });
const list = async (p: Person = w.PH, branch: string | null = null) => (await w.as(p, (db) => slowGoods(db, branch))).rows;
const row = async (batch: string, p: Person = w.PH, branch: string | null = null) => (await list(p, branch)).find((r) => r.batch_id === batch);
const decide = (batchId: string, action: SlowAction, p: Person = w.PH, k = key(), until = day(30)) => w.as(p, (db) => decideBatch(db, k, { batchId, action, until, note: null }));
/** the item came `ago` days ago; `used` of it left in the last days */
async function age(it: Item, batch: string, ago: number, used = 0) {
  await w.raw(`update stock_batches set received_at = now() - make_interval(days => $2) where id = $1`, [batch, ago]);
  await w.raw(`update stock_movements set created_at = now() - make_interval(days => $2) where batch_id = $1`, [batch, ago]);
  if (used > 0) { const b = await w.sell(it, used, w.patients[0]); await w.pay(b); await w.handOver(b); }
}
describe("what is slow", () => {
  it("still for 90 days counts from the last use or the last delivery; the value is for its readers only", async () => {
    const it1 = await w.item("product", "SL1"), batch = await w.buy(it1, "10", 5_000, { expiry: day(900) });
    expect(await row(batch)).toBeUndefined();
    await age(it1, batch, 95);
    expect(await row(batch)).toMatchObject({ idle: 95, left_over: 0, value: null, quantity: 10 });
    expect((await row(batch, w.MGR))!.value).toBe(50_000);
    expect((await row(batch, w.PUR, w.b1))!.value).toBe(50_000);
    const again = await w.buy(it1, "1", 5_000, { expiry: day(900) });
    expect(await row(batch)).toBeUndefined(); expect(await row(again)).toBeUndefined();
  });
  it("what is left on the last day: the earlier batch is used first", async () => {
    const it1 = await w.item("product", "SL2"), near = await w.buy(it1, "19", 5_000, { expiry: day(30) }), far = await w.buy(it1, "100", 5_000, { expiry: day(90) });
    await age(it1, far, 90); await age(it1, near, 90, 9); // 9 in 90 days: a tenth a day, from the nearest batch
    const a = (await row(near))!, b = (await row(far))!;
    expect([a.quantity, Math.round(a.left_over), a.idle]).toEqual([10, 7, 0]);
    expect(Math.round(b.left_over)).toBe(100); // the first batch alone lasts longer than the 90 days of this one
  });
  it("an item that is used up in time is not on the list", async () => {
    const it1 = await w.item("product", "SL3"), batch = await w.buy(it1, "20", 5_000, { expiry: day(300) });
    await age(it1, batch, 30, 10);
    expect(await row(batch)).toBeUndefined();
  });
});
describe("the decision", () => {
  const slow = async (code: string, over = {}) => { const it1 = await w.item("product", code, over), batch = await w.buy(it1, "5", 5_000, { expiry: day(200) }); await age(it1, batch, 100); return { it1, batch }; };
  it("stands beside the batch until its date and comes back afterwards; the newest counts; double press once", async () => {
    const { batch } = await slow("SD1"), k = key();
    const a = await decide(batch, "leave", w.PH, k), b = await decide(batch, "leave", w.PH, k);
    expect([b.decisionId, b.replayed]).toEqual([a.decisionId, true]);
    expect((await row(batch))!.decision).toMatchObject({ action: "leave", until: day(30) });
    await decide(batch, "first", w.PUR);
    expect((await row(batch))!.decision!.action).toBe("first");
    expect((await w.as(w.MGR, (db) => notifications(db))).some((x) => (x.type as string) === "stock_use_first")).toBe(true);
    await w.raw(`update stock_batch_decisions set until = current_date - 1 where batch_id = $1`, [batch]);
    expect((await row(batch))!.decision).toBeNull();
    expect(await why(w.h.admin.query(`delete from stock_batch_decisions where batch_id = $1`, [batch]))).toMatch(/^raw:/);
  });
  it("Retur only while the supplier takes it back", async () => {
    const { batch } = await slow("SD2");
    expect(await why(decide(batch, "return"))).toBe("ERR_INVALID_INPUT:no_return");
    await w.as(w.PUR, (db) => setSupply(db, w.supplier, 2, 250));
    expect(await why(decide(batch, "return"))).toBe("ERR_INVALID_INPUT:no_return");
    await w.as(w.PUR, (db) => setSupply(db, w.supplier, 2, 90));
    expect((await row(batch))!.return_until).toBe(day(110));
    expect(await why(decide(batch, "return"))).toBe("ok");
  });
  it("Usulkan Promo: cosmetics only, and Marketing reads it", async () => {
    const mk = await w.person(w, "marketing"), a = await slow("SD3"), device = await slow("SD4", { registrationNo: "AKL20501234567" });
    expect((await row(a.batch))!.cosmetic).toBe(true); expect((await row(device.batch))!.cosmetic).toBe(false);
    await decide(a.batch, "promo");
    expect(await why(decide(device.batch, "promo"))).toBe("ERR_INVALID_INPUT:promo_cosmetic");
    expect((await w.as(mk, (db) => promoWishes(db))).map((x) => [x.name, x.quantity])).toEqual([[a.it1.name, 5]]);
    expect((await w.as(mk, (db) => notifications(db))).some((x) => (x.type as string) === "stock_promo_wish")).toBe(true);
    expect(await w.as(w.other.OWN, (db) => promoWishes(db))).toEqual([]);
    expect(await why(w.as(w.PH, (db) => promoWishes(db)))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("refused: nurse, other branch, other clinic, a date in the past, a batch that is gone", async () => {
    const { it1, batch } = await slow("SD5");
    expect(await why(decide(batch, "leave", w.NUR))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(decide(batch, "leave", w.FIN))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(decide(batch, "leave", w.PH2))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(decide(batch, "leave", w.other.PH))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(decide(batch, "leave", w.PH, key(), day(0)))).toBe("ERR_INVALID_INPUT:until");
    const b = await w.sell(it1, 5, w.patients[1]); await w.pay(b); await w.handOver(b);
    expect(await why(decide(batch, "leave"))).toBe("ERR_VERSION_CONFLICT:batch_gone");
  });
});
