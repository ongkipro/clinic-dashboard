// GF-3 (0496): Permintaan Barang. Answered in part by a transfer or a PO, refused, taken back; a cancelled transfer opens it again. Two requests for one stock, another
// branch, another clinic, a double press. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cancelTransfer, createDepot, sendToBranch, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { askGoods, closeRequest, fromStore, goodsElsewhere, goodsRequest, goodsRequests, linkRequest, missing } from "../../src/modules/inventory/requests";
import { savePurchaseOrder, sendPurchaseOrder } from "../../src/modules/purchasing/payables/payables";
import { day, goodsWorld, type GoodsWorld, type Item, key, type Person, why } from "../support/goods-world";

let w: GoodsWorld; let serum: Item; let kapas: Item; let store: string; let batch: string;
const ask = (lines: [Item, string][], to: string | null, k = key(), p: Person = w.PH2, neededBy: string | null = day(3)) =>
  w.as(p, (db) => askGoods(db, k, { toBranchId: to, neededBy, note: null, lines: lines.map(([i, quantity]) => ({ itemId: i.id, quantity })) }));
const send = (request: string | null, quantity: string, k = key(), p: Person = w.PH) => w.as(p, async (db) => {
  const t = await sendToBranch(db, k, { fromDepotId: store, toBranchId: w.b2, lines: [{ batchId: batch, quantity }] });
  if (request && !t.replayed) await linkRequest(db, k, request, { transferId: t.transferId! });
  return t.transferId!;
});
const at = (id: string, p: Person = w.PH2) => w.as(p, (db) => goodsRequest(db, id));

beforeAll(async () => {
  w = await goodsWorld("Minta Barang");
  serum = await w.item("product", "MB-SER"); kapas = await w.item("material", "MB-KAP");
  await w.stock(serum, "10");
  store = await w.depot(w.b1);
  batch = (await w.h.admin.query(`select id from stock_batches where item_id = $1`, [serum.id])).rows[0].id;
}, 300_000);
afterAll(() => w?.close());

describe("Minta Barang", () => {
  it("shows what lies free at the other branches: a figure and a date, no price and no patient", async () => {
    const x = await w.as(w.PH2, (db) => goodsElsewhere(db));
    expect(x.branches).toEqual([{ id: w.b1, name: "Cabang Satu" }]);
    expect(x.stock).toEqual([{ item_id: serum.id, branch_id: w.b1, free: 10, expiry: day(300) }]);
    expect(JSON.stringify(x)).not.toMatch(/price|cost|patient|Rina/);
    expect((await w.as(w.other.PH, (db) => goodsElsewhere(db))).stock).toEqual([]);
    expect(await why(w.as(w.PUR, (db) => goodsElsewhere(db)))).toContain("ERR_FORBIDDEN");
    expect(await why(w.as(w.NUR, (db) => goodsElsewhere(db)))).toContain("ERR_FORBIDDEN");
  });
  it("asked once per press; the same goods at the same place wait for their answer", async () => {
    const k = key();
    const a = await ask([[serum, "8"]], w.b1, k);
    expect(await ask([[serum, "8"]], w.b1, k)).toEqual({ requestId: a.requestId, replayed: true });
    expect(await why(ask([[serum, "1"]], w.b1))).toContain("asked_already");
    expect(await why(ask([[serum, "1"]], w.b2))).toContain("same branch");
    expect(await why(ask([[serum, "1"]], w.other.b1))).toContain("ERR_NOT_FOUND");
    expect(await why(ask([[serum, "1"]], null, key(), w.PH2, day(-2)))).toContain("needed_by");
    expect(await at(a.requestId)).toMatchObject({ state: "asked", own: true, answers: false });
    expect(await at(a.requestId, w.PH)).toMatchObject({ state: "asked", own: false, answers: true });
    expect(await at(a.requestId, w.other.PH)).toBeNull();
    expect((await w.h.admin.query(`select recipient_role, branch_id from notifications where type = 'goods_request' and subject_id = $1`, [a.requestId])).rows).toEqual([{ recipient_role: "pharmacist", branch_id: w.b1 }]);
  });
  it("a part is a part; a cancelled transfer opens it again; the rest is refused with a reason", async () => {
    const [r] = await w.as(w.PH, (db) => goodsRequests(db));
    const t = await send(r.id, "5");
    expect(await at(r.id)).toMatchObject({ state: "part", lines: [{ quantity: 8, given: 5 }], links: [{ transfer_id: t, state: "sent" }] });
    expect(missing((await at(r.id))!)).toMatchObject([{ quantity: 3 }]);
    await w.as(w.PH, (db) => cancelTransfer(db, key(), t));
    expect(await at(r.id)).toMatchObject({ state: "asked", lines: [{ given: 0 }] });
    await send(r.id, "5");
    expect(await why(w.as(w.PH, (db) => closeRequest(db, key(), r.id, "refused", null)))).toContain("reason");
    expect(await why(w.as(w.other.PH, (db) => closeRequest(db, key(), r.id, "refused", "Coba lintas")))).toContain("ERR_NOT_FOUND");
    await w.as(w.PH, (db) => closeRequest(db, key(), r.id, "refused", "Sisanya untuk pasien besok"));
    expect(await at(r.id)).toMatchObject({ state: "refused", reason: "Sisanya untuk pasien besok", answers: false, lines: [{ given: 5 }] });
    expect(await why(send(r.id, "1"))).toContain("request_answered");
    expect((await w.h.admin.query(`select count(*)::int n from notifications where type = 'goods_request_answered' and subject_id = $1 and recipient_role = 'pharmacist' and branch_id = $2`, [r.id, w.b2])).rows[0].n).toBe(3);
  });
  it("two requests for one stock: the first one gets it, the second transfer is refused and its request stays open", async () => {
    const a = await ask([[serum, "5"]], w.b1);
    const c = await w.as(w.MGR2, (db) => askGoods(db, key(), { toBranchId: null, neededBy: null, note: "Bila cabang lain habis", lines: [{ itemId: serum.id, quantity: "5" }] }));
    const both = await Promise.all([why(send(a.requestId, "5")), why(send(a.requestId, "5"))]);
    expect(both.filter((x) => x === "ok")).toHaveLength(1);
    expect(both.find((x) => x !== "ok")).toMatch(/ERR_STOCK_INSUFFICIENT|request_answered/);
    expect(await at(a.requestId)).toMatchObject({ state: "done", lines: [{ given: 5 }] });
    expect(await at(c.requestId)).toMatchObject({ state: "asked" });
    expect(Number((await w.h.admin.query(`select quantity from stock_batches where id = $1`, [batch])).rows[0].quantity)).toBe(0);
  });
  it("a transfer that brings nothing of it, or goes elsewhere, answers nothing", async () => {
    const r = await ask([[kapas, "4"]], w.b1);
    await w.stock(serum, "2");
    batch = (await w.h.admin.query(`select id from stock_batches where item_id = $1 and quantity = 2`, [serum.id])).rows[0].id;
    expect(await why(send(r.requestId, "1"))).toContain("request_mismatch");
    await w.as(w.PH2, (db) => closeRequest(db, key(), r.requestId, "cancelled", null));
    expect(await at(r.requestId)).toMatchObject({ state: "cancelled" });
  });
});

describe("to Pembelian", () => {
  it("a draft PO fills nothing yet; the PO that is sent does", async () => {
    const r = await ask([[kapas, "20"]], null);
    expect(await why(w.as(w.PH, (db) => closeRequest(db, key(), r.requestId, "refused", "Bukan untuk saya")))).toContain("ERR_NOT_FOUND");
    const { poId } = await w.as(w.PUR, async (db) => {
      const k = key();
      const po = await savePurchaseOrder(db, k, null, { supplierId: w.supplier, branchId: w.b2, version: null, expectedDate: null, note: null, lines: [{ itemId: kapas.id, quantity: "20", unitPrice: 1_000 }] } as never);
      await linkRequest(db, k, r.requestId, { poId: po.poId });
      return po;
    });
    expect(await at(r.requestId)).toMatchObject({ state: "asked", links: [{ po_id: poId, state: "draft" }] });
    await w.as(w.PUR, (db) => sendPurchaseOrder(db, key(), poId));
    expect(await at(r.requestId)).toMatchObject({ state: "done", lines: [{ given: 20 }] });
    expect(JSON.stringify(await at(r.requestId))).not.toMatch(/price|:"?1000\b/); // the price as a value: an id may hold the same digits
  });
});

describe("fromStore", () => {
  it("takes the depot that covers most, the nearest expiry first, and never more than is there", () => {
    const h = [{ depot_id: "a", item_id: "x", batch_id: "late", quantity: 9, expiry: "2027-09-01" }, { depot_id: "a", item_id: "x", batch_id: "soon", quantity: 2, expiry: "2027-01-01" }, { depot_id: "b", item_id: "x", batch_id: "b", quantity: 1, expiry: "2026-12-30" }];
    expect(fromStore([{ itemId: "x", quantity: 5 }], h)).toMatchObject({ depot: "a", rows: [{ batch: "soon", quantity: 2 }, { batch: "late", quantity: 3 }] });
    expect(fromStore([{ itemId: "y", quantity: 5 }], h)).toBeNull();
  });
});

describe("Stok cabang lain", () => {
  it("the date is that of goods which can be sent: not of a closed depot (outside review 028 of 25 December)", async () => {
    const it1 = await w.item("product", "MB-DEP");
    await w.stock(it1, "2", w.PH, day(20)); await w.stock(it1, "4", w.PH, day(300));
    const soon = (await w.h.admin.query(`select id from stock_batches where item_id = $1 order by expiry limit 1`, [it1.id])).rows[0].id as string;
    const old = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Gudang lama", kind: "gudang" }))).depotId;
    await w.as(w.PH, async (db) => transferBetweenDepots(db, key(), { fromDepotId: await w.depot(w.b1), toDepotId: old, lines: [{ batchId: soon, quantity: "2" }] }));
    const there = async () => (await w.as(w.PH2, (db) => goodsElsewhere(db))).stock.find((s) => s.item_id === it1.id);
    expect(await there()).toMatchObject({ free: 6, expiry: day(20) });
    await w.raw(`update depots set active = false where id = $1`, [old]);
    expect(await there()).toMatchObject({ free: 4, expiry: day(300) });
  });
});
