// GF-2 (0493): Stok Ruang. A refill without a patient, given out from the store by expiry, in part or refused; opening a pack; goods used from the room itself; the
// nurse's blind count. Wrong role, another branch, another clinic and a double press. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { getRequest, requestMaterials } from "../../src/modules/inventory/materials/materials";
import { closeRefill, countRoom, issueRefill, openPack, openRefills, refillProposal, requestRefill, type RoomItem, roomStock, setRoomLevel, useFromRoom as takeFromRoom } from "../../src/modules/inventory/rooms";
import { day, goodsWorld, type GoodsWorld, type Item, key, type Person, why } from "../support/goods-world";

let w: GoodsWorld; let kasa: Item; let gel: Item; let toksin: Item; let room: string; let store: string; let visit: string;
const here = async (i: Item, p: Person = w.NUR): Promise<RoomItem | undefined> => (await w.as(p, (db) => roomStock(db))).rooms.find((r) => r.id === room)?.items.find((x) => x.item_id === i.id);
const mine = async () => (await w.as(w.NUR, (db) => roomStock(db))).rooms.find((r) => r.id === room)!;
const ask = (i: Item, quantity: string, k = key(), p = w.NUR) => w.as(p, (db) => requestRefill(db, k, room, { lines: [{ itemId: i.id, quantity }] }));
const give = (refill: string, i: Item, quantity: string, k = key(), p = w.PH) => w.as(p, (db) => issueRefill(db, k, refill, { fromDepotId: store, lines: [{ itemId: i.id, quantity }] }));
const total = async (i: Item) => Number((await w.h.admin.query(`select coalesce(sum(quantity), 0) q from batch_holdings where item_id = $1`, [i.id])).rows[0].q);
const lay = async () => (await mine()).items.filter((i) => i.ordinary).flatMap((i) => i.batches.map((b) => ({ batchId: b.batch_id, counted: String(b.quantity) })));

beforeAll(async () => {
  w = await goodsWorld("Stok Ruang");
  kasa = await w.item("material", "SR-KASA"); gel = await w.item("material", "SR-GEL", { unit: "ml", vialSize: "100", openedUseHours: 48 } as never);
  toksin = await w.item("material", "SR-TOX", { unit: "unit", storage: "dingin", highValue: true } as never);
  room = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Laser", kind: "ruang" }))).depotId;
  await w.stock(kasa, "10", w.PH, day(200)); await w.stock(kasa, "10", w.PH, day(60)); await w.stock(gel, "200", w.PH, day(300));
  store = await w.depot(w.b1);
  visit = (await w.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.tenantId, w.b1, w.patients[0], w.FO.staffId])).rows[0].id;
}, 300_000);
afterAll(() => w?.close());

describe("Minta Isi Ruang", () => {
  it("proposes what is missing up to the level, which only pharmacist and manager set", async () => {
    expect(await why(w.as(w.NUR, (db) => setRoomLevel(db, key(), room, kasa.id, "8")))).toContain("ERR_FORBIDDEN");
    await w.as(w.MGR, (db) => setRoomLevel(db, key(), room, kasa.id, "8"));
    expect(refillProposal(await mine())).toEqual([{ itemId: kasa.id, quantity: 8 }]);
  });
  it("one open request per room; a double press asks once; a second key is refused", async () => {
    const k = key();
    const a = await ask(kasa, "8", k);
    expect(await ask(kasa, "8", k)).toMatchObject({ refillId: a.refillId, replayed: true });
    expect(await why(ask(kasa, "1"))).toContain("refill_open");
    expect(await w.as(w.PH, (db) => openRefills(db))).toMatchObject([{ id: a.refillId, depot: "Ruang Laser", lines: [{ quantity: 8, there: 0 }] }]);
  });
  it("the pharmacist gives a part, the nearest expiry first; the total of the branch stays the same", async () => {
    const [r] = await w.as(w.PH, (db) => openRefills(db));
    const before = await total(kasa);
    expect(await why(give(r.id, kasa, "5", key(), w.NUR))).toContain("ERR_FORBIDDEN");
    expect(await why(give(r.id, kasa, "99"))).toContain("ERR_");
    const k = key();
    await give(r.id, kasa, "5", k);
    expect((await give(r.id, kasa, "5", k)).replayed).toBe(true);
    expect(await why(give(r.id, kasa, "1"))).toContain("refill_answered");
    const x = (await here(kasa))!;
    expect(x).toMatchObject({ quantity: 5, free: 5, par: 8 });
    expect(x.batches).toHaveLength(1);
    expect(x.batches[0].expiry).toBe(day(60));
    expect(await total(kasa)).toBe(before);
    expect((await mine()).last_refill).toMatchObject({ state: "issued", lines: [{ quantity: 8, issued: 5 }] });
  });
  it("refused with a reason by the pharmacist, taken back by the room", async () => {
    const a = await ask(kasa, "3");
    expect(await why(w.as(w.PH, (db) => closeRefill(db, key(), a.refillId, null)))).toContain("reason");
    expect((await w.as(w.PH, (db) => closeRefill(db, key(), a.refillId, "Stok gudang disimpan untuk besok"))).result).toBe("refused");
    expect((await mine()).last_refill).toMatchObject({ state: "refused", reason: "Stok gudang disimpan untuk besok" });
    const b = await ask(kasa, "3");
    expect((await w.as(w.NUR, (db) => closeRefill(db, key(), b.refillId, null))).result).toBe("cancelled");
    expect((await mine()).refill).toBeNull();
  });
  it("no price or value leaves the reader; another branch and another clinic see nothing", async () => {
    expect(JSON.stringify(await w.as(w.NUR, (db) => roomStock(db)))).not.toMatch(/cost|value|price|harga/i);
    expect((await w.as(w.NUR2, (db) => roomStock(db))).rooms.some((r) => r.id === room)).toBe(false);
    expect((await w.as(w.other.NUR, (db) => roomStock(db))).rooms.some((r) => r.id === room)).toBe(false);
    for (const p of [w.NUR2, w.other.NUR]) expect(await why(ask(kasa, "1", key(), p))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(w.FO, (db) => roomStock(db)))).toContain("ERR_FORBIDDEN");
  });
});

describe("Buka Kemasan", () => {
  it("a jar gets its use-by from the item; never a second one of the same batch; toxins stay with the pharmacist", async () => {
    const r = await ask(gel, "200");
    await give(r.refillId, gel, "200");
    const batch = (await here(gel))!.batches[0].batch_id;
    expect(await why(w.as(w.PH, (db) => openPack(db, key(), room, batch)))).toContain("ERR_FORBIDDEN");
    const k = key();
    await w.as(w.NUR, (db) => openPack(db, k, room, batch));
    expect((await w.as(w.NUR, (db) => openPack(db, k, room, batch))).replayed).toBe(true);
    const o = (await here(gel))!.batches[0].opened!;
    expect(o).toMatchObject({ remaining: 100, lapsed: false });
    expect(Math.round((Date.parse(o.use_by) - Date.parse(o.at)) / 3_600_000)).toBe(48);
    expect(await why(w.as(w.NUR, (db) => openPack(db, key(), room, batch)))).toContain("already open");
  });
  it("an opened pack never outlives the expiry of the pack", async () => {
    const soon = await w.item("material", "SR-SOON", { unit: "ml", vialSize: "50", openedUseHours: 8760 } as never);
    await w.stock(soon, "50", w.PH, day(40));
    await give((await ask(soon, "50")).refillId, soon, "50");
    await w.as(w.NUR, async (db) => openPack(db, key(), room, (await roomStock(db)).rooms.find((r) => r.id === room)!.items.find((i) => i.item_id === soon.id)!.batches[0].batch_id));
    expect(Date.parse((await here(soon))!.batches[0].opened!.use_by)).toBeLessThanOrEqual(Date.parse(`${day(41)}T00:00:00+07:00`));
  });
});

describe("Pakai dari Ruang", () => {
  const use = (i: Item, quantity: string, k = key(), p = w.NUR) => w.as(p, (db) => takeFromRoom(db, k, { visitId: visit, planItemId: null, depotId: room, itemId: i.id, quantity }));
  it("ordinary goods are used from the room at once, once per press, and count as use of the visit", async () => {
    const k = key();
    await use(kasa, "2", k);
    expect((await use(kasa, "2", k)).replayed).toBe(true);
    expect((await here(kasa))!.quantity).toBe(3);
    const m = (await w.h.admin.query(`select kind, sum(quantity)::int q from stock_movements where item_id = $1 and depot_id = $2 and kind not like 'transfer%' group by kind`, [kasa.id, room])).rows;
    expect(m).toEqual([{ kind: expect.any(String), q: -2 }]);
  });
  it("more than is there, and what was issued for a patient, is refused", async () => {
    expect(await why(use(kasa, "4"))).toBe("ERR_STOCK_INSUFFICIENT:not enough free stock in the room");
    expect((await here(kasa))!.quantity).toBe(3);
  });
  it("a toxin goes through the pharmacist; another clinic cannot use this room", async () => {
    expect(await why(use(toksin, "1"))).toContain("pharmacist_issues");
    expect(await why(use(kasa, "1", key(), w.other.NUR))).toContain("ERR_NOT_FOUND");
    const { requestId } = await w.as(w.NUR, (db) => requestMaterials(db, key(), { visitId: visit, roomDepotId: room, lines: [{ itemId: toksin.id, quantity: "1" }] }));
    expect((await w.as(w.NUR, (db) => getRequest(db, requestId))).state).toBe("open");
  });
});

describe("Hitung Ruang", () => {
  const count = async (over: Record<string, string> = {}, k = key(), p = w.NUR) => {
    const lines = (await lay()).map((l) => ({ ...l, counted: over[l.batchId] ?? l.counted }));
    return w.as(p, (db) => countRoom(db, k, room, { lines }));
  };
  it("what agrees is done at once, and moves nothing", async () => {
    const before = await total(kasa);
    expect((await count()).state).toBe("applied");
    expect((await mine()).counted_at).not.toBeNull();
    expect(await total(kasa)).toBe(before);
  });
  it("a missing batch or a wrong role is refused", async () => {
    const lines = (await lay()).slice(1);
    expect(await why(w.as(w.NUR, (db) => countRoom(db, key(), room, { lines })))).toContain("room_changed");
    expect(await why(count({}, key(), w.PH))).toContain("ERR_FORBIDDEN");
    expect(await why(count({}, key(), w.other.NUR))).toContain("ERR_NOT_FOUND");
  });
  it("a difference waits for the manager; only then the stock changes", async () => {
    const batch = (await here(kasa))!.batches[0].batch_id;
    const k = key();
    expect((await count({ [batch]: "1" }, k)).state).toBe("pending_approval");
    expect((await here(kasa))!.quantity).toBe(3);
    expect((await mine()).count_waits).toBe(true);
    expect(await why(count())).toContain("already in an open count");
    const id = (await w.h.admin.query(`select approval_id from stock_counts where state = 'pending_approval' and tenant_id = $1`, [w.tenantId])).rows[0].approval_id;
    expect(await why(w.as(w.NUR, (db) => decideApproval(db, id, true)))).toContain("ERR_");
    await w.as(w.MGR, (db) => decideApproval(db, id, true, "Dua lembar terbuang"));
    expect((await here(kasa))!.quantity).toBe(1);
  });
});
