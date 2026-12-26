// 0558 (AU-goods-1): a recall holds the batch in every branch of the clinic at once, tells the people there, and closes every way the units could still leave: sale, transfer, room, taking out,
// receiving again, counting in, releasing a copy a patient brought back. Destruction and the return to the supplier stay possible, also for units that came from another branch. Wrong role,
// other clinic, double press. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDepot, receiveTransfer, sendToBranch, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { consumeMaterials, issueMaterials, requestMaterials, returnLeftovers, setItemClass } from "../../src/modules/inventory/materials/materials";
import { recallList, recallReach, saveRecallLetter } from "../../src/modules/inventory/recall";
import { issueRefill, requestRefill, useFromRoom } from "../../src/modules/inventory/rooms";
import { addFoundBatch } from "../../src/modules/inventory/counts/counts";
import { disposeBatch, startCount } from "../../src/modules/inventory/stock";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { returnableBatches, returnToSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { day, goodsWorld, type GoodsWorld, holdBatch, type Item, key, type Person, receiveStock, releaseHeld, why } from "../support/goods-world";

let w: GoodsWorld;
beforeAll(async () => { w = await goodsWorld("Penarikan"); }, 300_000);
afterAll(() => w?.close());
const E = day(400);
const recall = (batch: string, p: Person = w.PH, k = key()) => w.as(p, (db) => holdBatch(db, k, batch, "recalled", "Surat penarikan pabrik"));
const state = async (batch: string) => (await w.h.admin.query(`select state from stock_batches where id = $1`, [batch])).rows[0].state as string;
const atB2 = async (it: Item) => (await w.h.admin.query(`select id from stock_batches where item_id = $1 and branch_id = $2`, [it.id, w.b2])).rows[0]?.id as string;
const send = async (it: Item, batch: string, quantity: string) => (await w.as(w.PH, async (db) => sendToBranch(db, key(), { fromDepotId: await w.depot(w.b1), toBranchId: w.b2, lines: [{ batchId: batch, quantity }] }))).transferId;
/** the same batch in both branches: bought at the first, part of it sent on */
async function both(code: string, over = {}) {
  const it1 = await w.item("product", code, over), one = await w.buy(it1, "12", 5_000, { expiry: E, batchNo: `${code}-A` });
  const t = await send(it1, one, "5");
  await w.as(w.PH2, (db) => receiveTransfer(db, key(), t, null));
  return { it1, one, two: await atB2(it1) };
}
const told = async (p: Person, item: string) => (await w.as(p, (db) => notifications(db))).filter((n) => (n.type as string) === "stock_recalled" && n.subjectId === item).length;

describe("one recall, every branch", () => {
  it("is held in both, with the reason and the branch it came from; the other branch is told once, this one and another clinic are not", async () => {
    const { it1, one, two } = await both("RC1"), k = key();
    const theirs = (await w.as(w.other.PH, async (db) => db.query(`select count(*)::int n from stock_batches where state = 'recalled'`))).rows[0].n;
    expect((await w.as(w.PH, (db) => recallReach(db, it1.id)))[one]).toEqual({ branches: [{ branch: "Cabang Dua", quantity: 5, state: "active" }], near: [] });
    await recall(one, w.PH, k); await recall(one, w.PH, k);
    expect([await state(one), await state(two)]).toEqual(["recalled", "recalled"]);
    expect((await w.h.admin.query(`select count(*)::int n from stock_batch_holds where batch_id = any($1) and recall_branch_id = $2`, [[one, two], w.b1])).rows[0].n).toBe(2);
    expect([await told(w.PH2, it1.id), await told(w.MGR2, it1.id), await told(w.PH, it1.id), await told(w.MGR, it1.id), await told(w.other.PH, it1.id)]).toEqual([1, 1, 0, 0, 0]);
    expect((await w.as(w.PH2, (db) => recallList(db, ""))).rows.find((r) => r.id === two)).toMatchObject({ here: true, state: "recalled", hold: { from: "Cabang Satu" }, elsewhere: [{ branch: "Cabang Satu", quantity: 7, state: "recalled" }] });
    expect(await why(recall(two, w.PH2))).toContain("ERR_VERSION_CONFLICT");
    expect((await w.as(w.other.PH, async (db) => db.query(`select count(*)::int n from stock_batches where state = 'recalled'`))).rows[0].n).toBe(theirs);
  });
  it("only a pharmacist of this clinic; a reason is needed; a held batch is recalled too", async () => {
    const { one, two } = await both("RC2");
    for (const p of [w.MGR, w.PUR, w.OWN, w.NUR]) expect(await why(recall(one, p)), p.role).toContain("ERR_FORBIDDEN");
    expect(await why(recall(one, w.other.PH))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(w.PH, (db) => holdBatch(db, key(), one, "recalled", " ")))).toContain("ERR_INVALID_INPUT");
    await w.as(w.PH2, (db) => holdBatch(db, key(), two, "quarantined", "Kemasan penyok"));
    expect(await state(one)).toBe("active"); // a quarantine stays with its own branch
    await recall(one);
    expect(await state(two)).toBe("recalled");
  });
  it("a batch that only the other branch has: found by its number and recalled from here; the number in small letters is the same batch, another expiry is not", async () => {
    const it1 = await w.item("product", "RC3"), far = await w.buy(it1, "4", 5_000, { branch: w.b2, expiry: E, batchNo: "RC3-X" });
    const small = await w.buy(it1, "2", 5_000, { expiry: E, batchNo: "rc3-x" }), later = await w.buy(it1, "3", 5_000, { expiry: day(500), batchNo: "RC3-X" });
    const only = await w.item("product", "RC3B"), there = await w.buy(only, "4", 5_000, { branch: w.b2, expiry: E, batchNo: "RC3B-X" });
    const row = (await w.as(w.PH, (db) => recallList(db, "rc3b-x"))).rows;
    expect(row).toMatchObject([{ id: there, here: false, branch: "Cabang Dua", quantity: 4 }]);
    expect(JSON.stringify(row)).not.toMatch(/patient|price|cost/);
    expect((await w.as(w.other.PH, (db) => recallList(db, "rc3b-x"))).rows).toEqual([]);
    await recall(there); expect(await state(there)).toBe("recalled");
    expect((await w.as(w.PH, (db) => recallReach(db, it1.id)))[small].near).toMatchObject([{ branch: "Cabang Satu", quantity: 3 }]);
    await recall(small);
    expect([await state(far), await state(small), await state(later)]).toEqual(["recalled", "recalled", "active"]);
  });
  it("one letter for the clinic; when it went back stays with each branch", async () => {
    const { one, two } = await both("RC4");
    await recall(one);
    await w.as(w.PH, (db) => saveRecallLetter(db, key(), one, { class: "II", letterNo: "SP-4", letterDate: day(-1), returnedOn: day(0) }));
    const there = (await w.as(w.PH2, (db) => recallList(db, ""))).rows.find((r) => r.id === two)!.letter;
    expect(there).toMatchObject({ class: "II", letter_no: "SP-4", returned_on: null });
    expect(there!.contact_by).toBeTruthy();
    expect(await why(w.as(w.PH2, (db) => saveRecallLetter(db, key(), one, { letterNo: "X-1" })))).toContain("ERR_NOT_FOUND");
  });
});

describe("no way out", () => {
  it("sale, moving, sending, taking in again and counting in are refused in the branch that did not press", async () => {
    const { it1, one, two } = await both("RC5");
    const bill = await w.sell(it1, 1, w.patients[0]); await w.pay(bill);
    const under = await send(it1, one, "2");
    await recall(two, w.PH2); // pressed at the second branch, the first is stopped
    expect(await why(w.handOver(bill))).toContain("ERR_STOCK");
    expect(await why(send(it1, one, "1"))).toContain("ERR_STOCK_UNFIT:recalled");
    const shelf = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Rak RC5", kind: "ruang" }))).depotId;
    expect(await why(w.as(w.PH, async (db) => transferBetweenDepots(db, key(), { fromDepotId: await w.depot(w.b1), toDepotId: shelf, lines: [{ batchId: one, quantity: "1" }] })))).toContain("ERR_STOCK_UNFIT:recalled");
    expect(await why(w.as(w.PH2, (db) => receiveTransfer(db, key(), under, null)))).toContain("source_held"); // on the way when it was recalled
    const only = await w.item("product", "RC5B"), first = await w.buy(only, "4", 5_000, { expiry: E, batchNo: "RC5B-X" });
    await recall(first);
    for (const batchNo of ["RC5B-X", "rc5b-x"]) expect(await why(w.as(w.PH2, (db) => receiveStock(db, key(), null, { itemId: only.id, batchNo, expiry: E, quantity: "1", reason: "stok_awal" })))).toContain("ERR_STOCK_UNFIT:recalled");
    expect(await why(w.buy(only, "1", 5_000, { branch: w.b2, expiry: E, batchNo: "RC5B-X" }))).toContain("recalled");
    const plain = await w.item("product", "RC5C"); await w.buy(plain, "1", 5_000, { branch: w.b2 });
    const { countId } = await w.as(w.PH2, (db) => startCount(db, key(), true, [plain.id]));
    expect(await why(w.as(w.PH2, async (db) => addFoundBatch(db, key(), countId, { itemId: only.id, batchNo: "RC5B-X", expiry: E, counted: "1", note: "Di laci", sourceKnown: true, depotId: await w.depot(w.b2) })))).toContain("ERR_STOCK_UNFIT:recalled");
  });
  it("the copy a patient brought back is recalled with it, and one that comes later is never released", async () => {
    const { it1, one } = await both("RC6");
    const copy = async (no: string) => (await w.raw<{ id: string }>(`insert into stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity, returned_from, returned_left, state, hold_reason, held_by, held_at)
      values ($1, $2, $3, $4, $5, 0, $6, false, 'quarantined', 'Dikembalikan pasien', $7, now()) returning id`, [w.tenantId, w.b1, it1.id, no, E, one, w.PH.staffId]))[0].id;
    const before = await copy("RC6-A-R1");
    await recall(one);
    expect(await state(before)).toBe("recalled");
    const after = await copy("RC6-A-R2");
    expect(await why(w.as(w.PH, (db) => releaseHeld(db, key(), after)))).toBe("ERR_VERSION_CONFLICT:recalled_elsewhere");
    await recall(after); // pressed once more, for what came later
    expect(await state(after)).toBe("recalled");
  });
  it("goods that already lie in a treatment room of the other branch: not used, not refilled, given back", async () => {
    const it1 = await w.item("material", "RC7"), here = await w.buy(it1, "20", 1_000, { expiry: E, batchNo: "RC7-X" }), there = await w.buy(it1, "5", 1_000, { branch: w.b2, expiry: E, batchNo: "RC7-X" });
    const store = await w.depot(w.b1), room = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang RC7", kind: "ruang" }))).depotId;
    const visit = (await w.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.tenantId, w.b1, w.patients[1], w.FO.staffId])).rows[0].id as string;
    const fill = async () => { const { refillId } = await w.as(w.NUR, (db) => requestRefill(db, key(), room, { lines: [{ itemId: it1.id, quantity: "4" }] })); return () => w.as(w.PH, (db) => issueRefill(db, key(), refillId, { fromDepotId: store, lines: [{ itemId: it1.id, quantity: "4" }] })); };
    await (await fill())();
    const { requestId } = await w.as(w.NUR, (db) => requestMaterials(db, key(), { visitId: visit, roomDepotId: room, lines: [{ itemId: it1.id, quantity: "3" }] }));
    await w.as(w.PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: store }));
    const next = await fill();
    await recall(there, w.PH2);
    expect(await state(here)).toBe("recalled");
    expect(await why(w.as(w.NUR, (db) => useFromRoom(db, key(), { visitId: visit, planItemId: null, depotId: room, itemId: it1.id, quantity: "1" })))).toMatch(/^ERR_/);
    expect(await why(next())).toMatch(/^ERR_/);
    expect(await why(w.as(w.NUR, (db) => consumeMaterials(db, key(), requestId)))).toBe("ERR_STOCK_UNFIT:recalled_in_room");
    expect(Number((await w.h.admin.query(`select quantity q from stock_batches where id = $1`, [here])).rows[0].q)).toBe(20);
    expect(await why(w.as(w.NUR, (db) => returnLeftovers(db, key(), requestId, { condition: "unopened", lines: [{ itemId: it1.id, quantity: "3" }] })))).toBe("ok");
  });
  it("goods used by estimate (bulk) that were recalled before the treatment are refused too, and can go back (outside review 031 of 25 December)", async () => {
    const it1 = await w.item("material", "RC7B"), batch = await w.buy(it1, "10", 1_000, { expiry: E, batchNo: "RC7B-X" });
    await w.as(w.PH, (db) => setItemClass(db, key(), it1.id, "bulk"));
    const room = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang RC7B", kind: "ruang" }))).depotId, store = await w.depot(w.b1);
    const visit = (await w.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.tenantId, w.b1, w.patients[2], w.FO.staffId])).rows[0].id as string;
    const { requestId } = await w.as(w.NUR, (db) => requestMaterials(db, key(), { visitId: visit, roomDepotId: room, lines: [{ itemId: it1.id, quantity: "3" }] }));
    await w.as(w.PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: store }));
    await recall(batch);
    expect(await why(w.as(w.NUR, (db) => consumeMaterials(db, key(), requestId)))).toBe("ERR_STOCK_UNFIT:recalled_in_room");
    expect(await why(w.as(w.NUR, (db) => returnLeftovers(db, key(), requestId, { condition: "unopened", lines: [{ itemId: it1.id, quantity: "3" }] })))).toBe("ok");
  });
});

describe("back to the supplier, or destroyed", () => {
  it("each branch returns what lies there, also what came by transfer, never more than was delivered in all", async () => {
    const { it1, one, two } = await both("RC8");
    const back = (batch: string, branch: string, quantity: string, p: Person = w.PUR) => w.as(p, (db) => returnToSupplier(db, key(), branch, { supplierId: w.supplier, batchId: batch, quantity, reason: "recalled", note: "Penarikan pabrik" }));
    const open = async () => (await w.as(w.PUR, (db) => returnableBatches(db, w.supplier, w.b2))).find((b) => b.batch_id === two);
    expect(await open()).toBeUndefined();
    expect(await why(back(two, w.b2, "1"))).toContain("not_delivered"); // not recalled: only the branch that bought it
    await recall(one);
    expect(await open()).toMatchObject({ state: "recalled", depots: [{ sealed: 5 }] });
    expect(await why(back(two, w.b2, "6"))).toMatch(/ERR_/);
    expect(await why(back(two, w.b2, "5", w.MGR2))).toBe("ok");
    expect(await why(back(one, w.b1, "7"))).toBe("ok");
    expect((await w.h.admin.query(`select sum(quantity)::int q from stock_batches where item_id = $1`, [it1.id])).rows[0].q).toBe(0);
    // the money of a return stands in the branch whose stock left
    expect((await w.h.admin.query(`select r.branch_id b, e.amount::int a from supplier_returns r join supplier_credit_expectations e on e.return_id = r.id where r.batch_id = any($1) order by a`, [[one, two]])).rows)
      .toEqual([{ b: w.b2, a: 25_000 }, { b: w.b1, a: 35_000 }]);
  });
  it("a second supplier who never delivered it gets nothing back; the other branch may destroy it", async () => {
    const { one, two } = await both("RC9");
    await recall(one);
    const other = (await w.as(w.PUR, (db) => saveSupplier(db, key(), null, { name: "PT Lain" }))).supplierId;
    expect(await why(w.as(w.PUR, (db) => returnToSupplier(db, key(), w.b2, { supplierId: other, batchId: two, quantity: "1", reason: "recalled", note: "Penarikan pabrik" })))).toContain("not_delivered");
    expect(await why(w.as(w.PH2, (db) => disposeBatch(db, key(), { batchId: two, quantity: "5", witnessId: w.NUR2.staffId, reason: "Ditarik pabrik" })))).toBe("ok");
  });
});
