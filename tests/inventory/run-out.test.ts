// GF-5 (0503): Akan Habis. The rate counts what was handed out, used in treatments and taken for the clinic, not what was thrown away or moved; four weeks of data before a proposal;
// appointments that will lack material; accepted limits fill the PO. Roles, the other branch and clinic, a double press. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { direction, proposal, runOut, setLevels, setSupply, supplyOf, toAsk, urgent } from "../../src/modules/inventory/run-out";
import { saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { type OutReason, takeOut } from "../../src/modules/inventory/outs";
import { listItems } from "../../src/modules/inventory/stock";
import { goodsWorld, type GoodsWorld, type Item, key, type Person, why } from "../support/goods-world";

let w: GoodsWorld; let serum: Item; let kasa: Item; let baru: Item; let laser: Item;
const list = (p: Person = w.PH, b: string | null = null) => w.as(p, (db) => runOut(db, b));
const row = async (i: Item, p: Person = w.PH) => (await list(p)).items.find((x) => x.item_id === i.id);
/** the item came `days` ago */
const since = (i: Item, days: number) => w.raw(`update stock_movements set created_at = created_at - make_interval(days => $2) where item_id = $1 and kind = 'receive'`, [i.id, days]);

beforeAll(async () => {
  w = await goodsWorld("Akan Habis");
  serum = await w.item("product", "AH-SERUM"); kasa = await w.item("material", "AH-KASA"); baru = await w.item("product", "AH-BARU"); laser = await w.item("material", "AH-LASER");
  await w.buy(serum, "20", 40_000); await w.buy(kasa, "5", 1_000); await w.buy(baru, "20", 10_000);
  await since(serum, 70); await since(kasa, 70); await since(baru, 10);
  for (const i of [serum, baru]) { const b = await w.sell(i, 10, w.patients[0]); await w.pay(b); await w.handOver(b); }
  await w.raw(`update catalog_versions set material_formula = '[{"material":"Kasa","qty":3,"unit":"lembar"}]' where id = $1`, [laser.version]);
  await w.raw(`insert into pharmacy_recipe_items (tenant_id, catalog_version_id, row_index, stock_item_id, quantity, set_by) values ($1, $2, 0, $3, 3, $4)`, [w.tenantId, laser.version, kasa.id, w.PH.staffId]);
  for (const n of [1, 2, 20]) await w.raw(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    values ($1, $2, $3, $4, $5, now() + make_interval(days => $6), now() + make_interval(days => $6, mins => 30), 'booked', 'walk_in', $7, 'fo_cashier')`, [w.tenantId, w.b1, w.patients[0], laser.version, w.NUR.staffId, n, w.FO.staffId]);
}, 300_000);
afterAll(() => w?.close());

describe("Akan Habis", () => {
  it("ten in ten weeks is one a week and ten left last about seventy days", async () => {
    const r = (await row(serum))!;
    expect(r).toMatchObject({ free: 10, min: null, need: null, supplier: "PT Pemasok Uji", delivery_weeks: null });
    expect(r.days).toBeGreaterThanOrEqual(70); expect(r.days).toBeLessThanOrEqual(71);
    expect(r.weekly!).toBeGreaterThan(0.95); expect(r.weekly!).toBeLessThanOrEqual(1);
    expect(r.lasts!).toBeGreaterThanOrEqual(70);
    expect(urgent(r)).toBe(false);
  });
  it("Minta Barang asks up to the target, else five weeks of use, and never less than the appointments need", () => {
    const i = { free: 4, weekly: 2, target: null, target_new: null, need: null } as never as Parameters<typeof toAsk>[0];
    expect([toAsk(i), toAsk({ ...i, target: 20 }), toAsk({ ...i, target: 5, need: 30 }), toAsk({ ...i, free: 90 })]).toEqual([6, 16, 26, 0]);
  });
  it("a proposal lowers the limits as soon as one of the two falls; without a limit it is new", () => {
    const p = (min: number | null, target: number | null) => direction({ min, target, minNew: 4, targetNew: 8 });
    expect([p(null, null), p(null, 20), p(2, 6), p(4, 8), p(3, null), p(10, 30), p(2, 30), p(5, 8)]).toEqual(["new", "new", "up", "up", "up", "down", "down", "down"]);
  });
  it("without delivery weeks one week is counted; the supplier's own weeks move the proposal", async () => {
    expect(await row(serum)).toMatchObject({ min_new: 2, target_new: 6 });
    expect(await why(w.as(w.PH, (db) => setSupply(db, w.supplier, 3, 90)))).toContain("ERR_FORBIDDEN");
    expect(await why(w.as(w.PUR, (db) => setSupply(db, w.supplier, 0, 90)))).toContain("ERR_INVALID_INPUT");
    await w.as(w.PUR, (db) => setSupply(db, w.supplier, 3, 90));
    expect(await row(serum)).toMatchObject({ delivery_weeks: 3, min_new: 4, target_new: 8 });
    // the page that saves the contact does not touch the two fields
    await w.as(w.PUR, (db) => saveSupplier(db, key(), w.supplier, { name: "PT Pemasok Uji", paymentTermsDays: 14 }));
    expect(await w.as(w.PUR, (db) => supplyOf(db, w.supplier))).toEqual({ delivery_weeks: 3, return_days: 90 });
  });
  it("under four weeks of data there is a rate but no proposal", async () => {
    const r = (await row(baru))!;
    expect(r.weekly!).toBeGreaterThan(5);
    expect(r).toMatchObject({ min_new: null, target_new: null });
    expect(proposal(r)).toBeNull();
  });
  it("names the appointments of the next 14 days that will lack material, without the patient", async () => {
    const d = await list(), k = d.items.find((i) => i.item_id === kasa.id)!;
    expect(k).toMatchObject({ need: 6, free: 5, weekly: null });
    expect(urgent(k)).toBe(true);
    expect(d.appointments).toMatchObject([{ service: laser.name, lacks: [{ item_id: kasa.id, quantity: 1 }] }]);
    expect(JSON.stringify(d)).not.toContain("Rina");
  });
  it("thrown away and taken for the clinic: only the second is use", async () => {
    const batch = (await w.h.admin.query(`select id from stock_batches where item_id = $1`, [serum.id])).rows[0].id, depot = await w.depot(w.b1), before = (await row(serum))!.weekly!;
    const out = (reason: OutReason) => w.as(w.PH, (db) => takeOut(db, key(), { batchId: batch, depotId: depot, quantity: "1", reason }));
    await out("broken");
    expect((await row(serum))!.weekly).toBe(before);
    await out("clinic_use");
    expect((await row(serum))!.weekly!).toBeGreaterThan(before);
  });
  it("accepting sets the limits all or none, once; only pharmacist and purchasing", async () => {
    const r = (await row(serum))!, line = { itemId: serum.id, min: String(r.min_new), target: String(r.target_new) }, k = key();
    for (const p of [w.MGR, w.OWN, w.NUR]) expect(await why(w.as(p, (db) => setLevels(db, key(), w.b1, [line])))).toContain("ERR_FORBIDDEN");
    expect(await why(w.as(w.PH, (db) => setLevels(db, key(), null, [line, { itemId: crypto.randomUUID(), min: "1", target: "2" }])))).toContain("ERR_NOT_FOUND");
    expect((await row(serum))!.min).toBeNull();
    expect(await w.as(w.PH, (db) => setLevels(db, k, null, [line]))).toMatchObject({ count: 1, replayed: false });
    expect(await w.as(w.PH, (db) => setLevels(db, k, null, [line]))).toMatchObject({ count: 1, replayed: true });
    const now = (await row(serum))!;
    expect(now).toMatchObject({ min: r.min_new, target: r.target_new });
    expect(proposal(now)).toBeNull();
    expect((await w.as(w.PH, (db) => listItems(db, null))).find((i) => i.id === serum.id)).toMatchObject({ min_qty: r.min_new, target_qty: r.target_new });
  });
  it("nurse and cashier read nothing; the other branch has its own; another clinic none", async () => {
    for (const p of [w.NUR, w.FO]) expect(await why(list(p))).toContain("ERR_FORBIDDEN");
    expect((await list(w.PH2)).items).toEqual([]);
    expect(await why(list(w.PH2, w.b1))).toContain("ERR_NOT_FOUND");
    expect(await why(list(w.other.PUR, w.b1))).toContain("ERR_NOT_FOUND");
    expect((await list(w.other.PH)).items).toEqual([]);
    expect(await why(w.as(w.other.PUR, (db) => setSupply(db, w.supplier, 2, null)))).toContain("ERR_NOT_FOUND");
  });
});
