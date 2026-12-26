// GF-1 (0485): what may still be sold at a branch, and "Kabari Saat Ada". Expired, held, room and paid stock is not free; goods that come in make one task, first who paid,
// then who asked first. Wrong role, another branch, another clinic and a double press. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addWaits, closeWait, freeStock, shortOf, stockWaits } from "../../src/modules/inventory/free";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { holdBatch, receiveStock, releaseHeld } from "../support/goods-world";
import { day, goodsWorld, type GoodsWorld, type Item, key, why } from "../support/goods-world";

let w: GoodsWorld; let serum: Item; let cream: Item;
const free = async (i: Item, p = w.FO) => (await w.as(p, (db) => freeStock(db, null, [i.cat])))[i.cat]?.free;
const receive = (i: Item, q: string, expiry = day(300), p = w.PH) => w.as(p, (db) => receiveStock(db, key(), null, { itemId: i.id, batchNo: `B-${key().slice(0, 6)}`, expiry, quantity: q, reason: "stok_awal" }));

beforeAll(async () => {
  w = await goodsWorld("Stok Jual");
  serum = await w.item("product", "SJ-SER"); cream = await w.item("product", "SJ-KRM");
}, 300_000);
afterAll(() => w?.close());

describe("free stock", () => {
  it("counts what is fit and outside the rooms; expired and held are not there", async () => {
    expect(await free(serum)).toBe(0);
    const { batchId } = await receive(serum, "3");
    expect(await free(serum)).toBe(3);
    await w.h.admin.query(`alter table stock_batches disable trigger all`);
    await w.h.admin.query(`update stock_batches set expiry = current_date - 1 where id = $1`, [batchId]);
    await w.h.admin.query(`alter table stock_batches enable always trigger all`).catch(() => w.h.admin.query(`alter table stock_batches enable trigger all`));
    expect(await free(serum)).toBe(0);
    const held = await receive(serum, "2");
    const before = await free(serum);
    await w.as(w.PH, (db) => holdBatch(db, key(), held.batchId, "quarantined", "Kemasan penyok"));
    expect(await free(serum)).toBe(before! - 2);
    await w.as(w.PH, (db) => releaseHeld(db, key(), held.batchId));
    expect(await free(serum)).toBe(before);
  });
  it("what is paid and not handed over is not free for the next buyer; an unpaid bill keeps nothing", async () => {
    await receive(cream, "1");
    const a = await w.sell(cream, 1, null);
    expect(await free(cream)).toBe(1);
    await w.pay(a);
    expect(await free(cream)).toBe(0);
    const b = await w.sell(cream, 1, w.patients[0]); // the second paid order for the last piece: the seller was warned
    expect(shortOf([{ itemId: cream.cat, quantity: 1 }], await w.as(w.FO, (db) => freeStock(db, null, [cream.cat])))).toMatchObject([{ free: 0, asked: 1 }]);
    await w.pay(b);
    expect(await free(cream)).toBe(0);
  });
  it("the same item on two lines counts together; an item without stock is not asked about", () => {
    expect(shortOf([{ itemId: "a", quantity: 2 }, { itemId: "a", quantity: 2 }, { itemId: "b", quantity: 9 }], { a: { free: 3, unit: "pot" } })).toEqual([{ itemId: "a", asked: 4, free: 3, unit: "pot" }]);
  });
  it("another branch and another clinic see nothing of it; purchasing has its own pages", async () => {
    expect(await free(cream, w.FO2)).toBe(0);
    expect(await why(w.as(w.FO, (db) => freeStock(db, w.b2, [cream.cat])))).toContain("ERR_NOT_FOUND");
    expect(await w.as(w.other.FO, (db) => freeStock(db, null, [cream.cat]))).toEqual({});
    expect(await why(w.as(w.PUR, (db) => freeStock(db, w.b1, [cream.cat])))).toContain("ERR_FORBIDDEN");
  });
});

describe("Kabari Saat Ada", () => {
  const told = async () => (await w.h.admin.query(`select subject_id, settled_at is not null s from notifications where type = 'stock_arrived' and tenant_id = $1 order by created_at`, [w.tenantId])).rows;
  const waits = () => w.as(w.FO, (db) => stockWaits(db));
  it("notes a patient once, also after a double press and at a second asking", async () => {
    const k = key();
    const ask = () => w.as(w.FO, (db) => addWaits(db, k, w.patients[0], [{ itemId: cream.cat, quantity: 1 }]));
    expect(await ask()).toEqual({ added: 1, replayed: false });
    expect(await ask()).toEqual({ added: 1, replayed: true });
    expect((await w.as(w.FO, (db) => addWaits(db, key(), w.patients[0], [{ itemId: cream.cat, quantity: 2 }]))).added).toBe(0);
    expect((await w.as(w.FO, (db) => addWaits(db, key(), w.patients[1], [{ itemId: cream.cat, quantity: 2 }]))).added).toBe(1);
    expect(await waits()).toMatchObject([{ state: "waiting", paid: true, quantity: 1 }, { state: "waiting", paid: false, quantity: 2 }]);
  });
  it("goods that come in make one task each, for who paid first; the rest waits on", async () => {
    await receive(cream, "1");
    expect(await waits()).toMatchObject([{ state: "arrived", patient_id: w.patients[0] }, { state: "waiting", patient_id: w.patients[1] }]);
    expect(await told()).toHaveLength(1);
    await receive(cream, "1"); // one is not enough for the two asked
    expect(await told()).toHaveLength(1);
    await receive(cream, "1");
    expect(await told()).toHaveLength(2);
    await receive(cream, "5");
    expect(await told()).toHaveLength(2);
  });
  it("told, then done with: the notice goes; a second person is refused, and nobody is told before it is there", async () => {
    const [a, b] = await waits();
    await w.as(w.FO, (db) => closeWait(db, key(), a.id, "told"));
    expect((await told()).map((x) => x.s)).toEqual([true, false]);
    expect(await why(w.as(w.MGR, (db) => closeWait(db, key(), a.id, "dropped")))).toBe("ERR_VERSION_CONFLICT:wait_closed");
    expect(await why(w.as(w.FO2, (db) => closeWait(db, key(), b.id, "told")))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(w.other.FO, (db) => closeWait(db, key(), b.id, "told")))).toContain("ERR_NOT_FOUND");
    expect(await w.as(w.other.FO, (db) => stockWaits(db))).toEqual([]);
    for (const p of [w.PH, w.NUR, w.OWN]) expect(await why(w.as(p, (db) => stockWaits(db)))).toContain("ERR_FORBIDDEN");
    await w.as(w.FO, (db) => addWaits(db, key(), w.patients[0], [{ itemId: serum.cat, quantity: 500 }]));
    const far = (await waits()).find((x) => x.catalog_item_id === serum.cat)!;
    expect(await why(w.as(w.FO, (db) => closeWait(db, key(), far.id, "told")))).toBe("ERR_VERSION_CONFLICT:wait_not_there");
    expect(await why(w.as(w.other.FO, (db) => addWaits(db, key(), w.patients[0], [{ itemId: cream.cat, quantity: 1 }])))).toContain("ERR_NOT_FOUND");
    expect(await why(w.h.admin.query(`delete from stock_waits`))).toContain("42501");
  });
  it("who has it in hand waits no longer", async () => {
    const b = (await waits()).find((x) => x.patient_id === w.patients[1])!;
    const bill = await w.sell(cream, 1, w.patients[1]);
    await w.pay(bill);
    await w.handOver(bill);
    expect((await waits()).some((x) => x.id === b.id)).toBe(false);
    expect((await w.h.admin.query(`select outcome from stock_waits where id = $1`, [b.id])).rows[0].outcome).toBe("bought");
  });
});

describe("goods that are already owed (outside review 028 of 25 December)", () => {
  const open = async (i: Item) => (await w.as(w.FO, (db) => stockWaits(db))).filter((x) => x.catalog_item_id === i.cat).map((x) => [x.patient_id, x.state]);
  const wish = (i: Item, patient: string, quantity: number) => w.as(w.FO, (db) => addWaits(db, key(), patient, [{ itemId: i.cat, quantity }]));
  it("what a paid patient waits for is not offered to one who has not paid, also when it is not yet enough; another paid one may have it", async () => {
    const it1 = await w.item("product", "SJ-OW1"); const [a, b, c] = w.patients;
    await w.pay(await w.sell(it1, 5, a)); await wish(it1, a, 5); await wish(it1, b, 2);
    await receive(it1, "2");
    expect(await free(it1)).toBe(0);
    expect(await open(it1)).toEqual(expect.arrayContaining([[a, "waiting"], [b, "waiting"]]));
    await w.pay(await w.sell(it1, 1, c)); await wish(it1, c, 1);
    await receive(it1, "1");
    expect(await open(it1)).toEqual(expect.arrayContaining([[a, "waiting"], [b, "waiting"], [c, "arrived"]]));
    await receive(it1, "5"); // 8 there, 6 owed, 2 asked
    expect((await open(it1)).map((x) => x[1])).toEqual(["arrived", "arrived", "arrived"]);
  });
  it("two wishes of one merged patient count what was paid once", async () => {
    const it1 = await w.item("product", "SJ-OW2"); const [, , other] = w.patients;
    const [one, two] = [await w.patient(w, "Pasien Ganda"), await w.patient(w, "Pasien Ganda")];
    await w.pay(await w.sell(it1, 5, one)); await wish(it1, one, 5); await wish(it1, two, 1); await wish(it1, other, 3);
    const RO = await w.person(w, "records_officer");
    await w.as(RO, (db) => mergePatients(db, key(), one, two, "Orang yang sama"));
    await receive(it1, "3");
    expect((await open(it1)).filter((x) => x[1] === "arrived")).toEqual([]);
  });
});
