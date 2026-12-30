// GF-4 (0502): Pemakaian Bahan. Used and thrown away are the sums of the stock movements; goods brought back to stock are not use; the proposal is the middle of at least five
// treatments; the pharmacist reads no value and the nurse nothing. Another branch, another clinic. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { consumeMaterials, decideReturn, getRequest, issueMaterials, proposeReturn, requestMaterials, setItemClass, wasteMaterials } from "../../src/modules/inventory/materials/materials";
import { difference, recipeOff, usageCases, usageReport } from "../../src/modules/inventory/usage";
import { usageCsv } from "../../src/app/(app)/laporan/stok/pemakaian/csv";
import { oldBody } from "../db/old-body";
import { day, goodsWorld, type GoodsWorld, type Item, key, type Person, why } from "../support/goods-world";

let w: GoodsWorld; let kasa: Item; let gel: Item; let laser: Item; let polos: Item; let room: string; let store: string;
const report = (p: Person = w.OWN, branch: string | null = w.b1) => w.as(p, (db) => usageReport(db, branch, day(-1), day(0)));
const row = async (i: Item, p: Person = w.OWN) => (await report(p)).rows.find((r) => r.item_id === i.id)!;
const moved = async (i: Item, kind: string) => -Number((await w.h.admin.query(`select coalesce(sum(quantity), 0) q from stock_movements where item_id = $1 and kind = $2`, [i.id, kind])).rows[0].q);
/** one treatment of `service`, its goods asked, given and used; nothing used: the request stays given */
async function treated(service: Item, goods: { i: Item; give: string; use?: string }[]): Promise<string> {
  const { visit, planItem } = await w.performed(service.version);
  if (goods.length === 0) return visit;
  const { requestId } = await w.as(w.NUR, (db) => requestMaterials(db, key(), { visitId: visit, roomDepotId: room, lines: goods.map((g) => ({ itemId: g.i.id, quantity: g.give })) })) as { requestId: string };
  await w.raw(`update material_requests set plan_item_id = $2 where id = $1`, [requestId, planItem]);
  await w.as(w.PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: store }));
  const used = goods.filter((g) => g.use);
  if (used.length > 0) await w.as(w.NUR, (db) => consumeMaterials(db, key(), requestId, used.map((g) => ({ itemId: g.i.id, quantity: g.use! }))));
  return requestId;
}

beforeAll(async () => {
  w = await goodsWorld("Pemakaian");
  kasa = await w.item("material", "PB-KASA"); gel = await w.item("material", "PB-GEL", { unit: "ml" });
  laser = await w.item("material", "PB-LASER"); polos = await w.item("material", "PB-POLOS");
  await w.buy(kasa, "200", 1_000); await w.buy(gel, "500", 200);
  await w.as(w.PH, (db) => setItemClass(db, key(), kasa.id, "standard")); await w.as(w.PH, (db) => setItemClass(db, key(), gel.id, "bulk"));
  room = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Laser", kind: "ruang" }))).depotId;
  store = await w.depot(w.b1);
  // the recipe of the service: two pieces of gauze, linked to the stock item
  await w.raw(`update catalog_versions set material_formula = '[{"material":"Kasa","qty":2,"unit":"lembar"}]' where id = $1`, [laser.version]);
  await w.raw(`insert into pharmacy_recipe_items (tenant_id, catalog_version_id, row_index, stock_item_id, quantity, set_by) values ($1, $2, 0, $3, 2, $4)`, [w.tenantId, laser.version, kasa.id, w.PH.staffId]);
}, 300_000);
afterAll(() => w?.close());

describe("Pemakaian Bahan", () => {
  it("nothing done yet: an empty report", async () => {
    expect(await report()).toMatchObject({ money: true, rows: [], bare: [] });
  });
  it("used, thrown away and brought back: the sums are the stock movements, goods back in stock are no use", async () => {
    for (let i = 0; i < 4; i += 1) await treated(laser, [{ i: kasa, give: "3", use: "3" }]);
    const last = await treated(laser, [{ i: kasa, give: "8", use: "3" }]);
    await w.as(w.NUR, (db) => wasteMaterials(db, key(), last, { reason: "Jatuh ke lantai", lines: [{ itemId: kasa.id, quantity: "1" }] }));
    const back = await w.as(w.NUR, (db) => proposeReturn(db, key(), last, { condition: "unopened", lines: [{ itemId: kasa.id, quantity: "4" }] })) as { returnId?: string };
    const returnId = back.returnId ?? (await w.h.admin.query(`select id from material_returns where request_id = $1`, [last])).rows[0].id;
    await w.as(w.PH, (db) => decideReturn(db, key(), returnId, "usable", store));
    const r = await row(kasa);
    expect(r).toMatchObject({ cases: 5, times: 5, standard: 10, used: 15, wasted: 1, estimated: 0, uncosted: false, bulk: false });
    expect(r.used).toBe(await moved(kasa, "consume")); expect(r.wasted).toBe(await moved(kasa, "waste"));
    expect(r.value).toBe(16_000);
    expect(difference(r)).toBe(5);
    expect((await w.as(w.NUR, (db) => getRequest(db, last)))).toBeTruthy();
  });
  it("from five treatments on the middle is proposed in the unit of the recipe", async () => {
    const r = await row(kasa);
    expect(r.median).toBe(3);
    expect(r.recipe).toEqual({ row: 0, now: 2, unit: "lembar", proposed: 3 });
    expect(recipeOff(r)).not.toBeNull();
    expect(recipeOff({ ...r, recipe: { ...r.recipe!, proposed: 2.1 } })).toBeNull();
  });
  it("bulk goods are an estimate without a value; a service without a recipe is named", async () => {
    await treated(polos, [{ i: gel, give: "20", use: "15" }]);
    await treated(polos, []);
    const r = await report(), g = r.rows.find((x) => x.item_id === gel.id)!;
    expect(g).toMatchObject({ bulk: true, standard: null, used: 0, estimated: 15, value: 0, recipe: null });
    expect(difference(g)).toBeNull();
    expect(r.bare).toMatchObject([{ service: polos.name, times: 2 }]);
  });
  it("one row opens to its treatments with the performer, never the patient", async () => {
    const r = await row(kasa);
    const c = (await w.as(w.OWN, (db) => usageCases(db, w.b1, day(-1), day(0), r.service_id, kasa.id)))!;
    expect(c.cases).toHaveLength(5);
    expect(c.cases.reduce((n, x) => n + x.used, 0)).toBe(r.used);
    expect(c.cases[0].performer).toContain("nurse");
    expect(JSON.stringify(c)).not.toContain("Pasien Tindakan");
  });
  it("0672: every row is the row of the body before it (0502), also when a treatment asked twice and when a request has no treatment", async () => {
    const db = w.h.admin;
    await db.query("begin");
    try {
      await db.query(oldBody("0502_material_usage.sql", "material_usage_rows", "$$;", "usage_other"));
      const same = async () => {
        let standard = 0;
        for (const b of [w.b1, w.b2]) for (const from of [-1, 0, 1]) {
          const q = (fn: string) => db.query(`select coalesce(jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text), '[]') r from ${fn}($1, $2, $3, $4) r`, [w.tenantId, b, day(from), day(1)]).then((x) => x.rows[0].r as { standard: number | null }[]);
          const now = await q("material_usage_rows");
          expect(now, `${b} ${from}`).toEqual(await q("usage_other"));
          standard += now.filter((r) => r.standard != null).length;
        }
        return standard;
      };
      expect(await same()).toBeGreaterThan(5);
      await db.query("alter table material_requests disable trigger all");
      await db.query(`with r as (select id, visit_id, plan_item_id, row_number() over (order by id) n from material_requests where tenant_id = $1)
        update material_requests m set visit_id = f.visit_id, plan_item_id = f.plan_item_id from r, r f where m.id = r.id and r.n = 2 and f.n = 1`, [w.tenantId]); // one treatment, two requests
      await db.query(`update material_requests set plan_item_id = null where id = (select id from material_requests where tenant_id = $1 order by id desc limit 1)`, [w.tenantId]);
      expect(await same()).toBeGreaterThan(5);
    } finally { await db.query("rollback"); }
  });
  it("the pharmacist reads quantities without a value; nurse and cashier nothing; the other branch and clinic stay apart", async () => {
    const p = await report(w.PH, null);
    expect(p.money).toBe(false);
    expect(p.rows.length).toBeGreaterThan(0);
    expect(p.rows.every((r) => r.value === null)).toBe(true);
    const r = p.rows.find((x) => x.item_id === kasa.id)!;
    expect((await w.as(w.PH, (db) => usageCases(db, null, day(-1), day(0), r.service_id, kasa.id)))!.cases.every((x) => x.value === null)).toBe(true);
    for (const who of [w.NUR, w.THE, w.FO]) expect(await why(report(who, null))).toContain("ERR_FORBIDDEN");
    expect(await why(report(w.PH2, w.b1))).toMatch(/ERR_(NOT_FOUND|FORBIDDEN)/);
    expect((await report(w.PH2, null)).rows).toEqual([]);
    expect(await why(report(w.other.OWN, w.b1))).toContain("ERR_NOT_FOUND");
    expect(await w.as(w.other.PH, (db) => usageCases(db, null, day(-1), day(0), null, kasa.id))).toBeNull();
    expect(await why(w.as(w.OWN, (db) => usageReport(db, w.b1, day(0), day(-1))))).toContain("ERR_INVALID_INPUT");
  });
  it("the CSV holds the rows of the page; without the right to values no value column", async () => {
    const own = usageCsv(await report(), day(-1), day(0)), ph = usageCsv(await report(w.PH, null), day(-1), day(0));
    expect(own).toContain("16000"); expect(own).toContain(kasa.name);
    expect(ph).not.toContain("Nilai (Rp)"); expect(ph).not.toContain("16000");
  });
});
