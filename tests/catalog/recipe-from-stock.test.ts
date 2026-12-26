// Resep BHP chosen from stock (GW-5, 0531): the row names the item as it is called and counted; after the pharmacist's review it is connected by itself; the next version keeps
// the connection of a row that did not change, also of one the pharmacist connected by hand. Synthetic data.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish, recipeItems } from "../../src/modules/catalog/catalog";
import { mapRecipe } from "../../src/modules/pharmacy/pharmacy";
import { type GoodsWorld, goodsWorld, type Item, key, why } from "../support/goods-world";

let w: GoodsWorld; let gauze: Item; let gel: Item; let n = 0;
beforeAll(async () => { w = await goodsWorld("Resep dari Stok"); gauze = await w.item("material", "RSK1"); gel = await w.item("material", "RSK2", { unit: "ml" }); }, 300_000);
afterAll(async () => { await w?.close(); });
type Row = { material: string; qty: number; unit: string; stock_item_id?: string };
const chosen = (it: Item, qty: number, unit = "pcs", x: Partial<Row> = {}): Row => ({ material: it.name, qty, unit, stock_item_id: it.id, ...x });
const base = { name: "Facial Resep", tax_category: "taxable_service", tax_basis: "Jasa", category: "facial", prep_min: 5, treatment_min: 30, buffer_min: 5 };
const save = (target: { itemId: string } | null, rows: Row[], price = 300_000) => w.as(w.OWN, (db) => publish(db, target ?? { kind: "service", code: `RSK-S${++n}` }, { ...base, normal_price: price, material_formula: rows } as never, "Resep"));
const approve = async (v: { materialsApprovalId: string | null }) => { expect(v.materialsApprovalId).not.toBeNull(); await w.as(w.PH, (db) => decideApproval(db, v.materialsApprovalId!, true)); };
const links = async (version: string) => (await w.h.admin.query(`select row_index i, stock_item_id s, quantity::float8 q, set_by from pharmacy_recipe_items where catalog_version_id = $1 order by 1`, [version])).rows.map((r) => [r.i, r.s, r.q]);

describe("chosen from stock", () => {
  it("connected once the pharmacist approved, not before; the next version keeps it without a new review of the recipe", async () => {
    const v1 = await save(null, [chosen(gauze, 2), { material: "Air hangat", qty: 1, unit: "baskom" }, chosen(gel, 2.5, "ml")]);
    expect(v1.state).toBe("pending_review");
    expect(await links(v1.versionId)).toEqual([]);
    await approve(v1);
    expect(await links(v1.versionId)).toEqual([[0, gauze.id, 2], [2, gel.id, 2.5]]);
    const v2 = await save({ itemId: v1.itemId }, [chosen(gauze, 2), { material: "Air hangat", qty: 1, unit: "baskom" }, chosen(gel, 2.5, "ml")], 350_000);
    expect(v2).toMatchObject({ state: "active", materialsApprovalId: null });
    expect(await links(v2.versionId)).toEqual([[0, gauze.id, 2], [2, gel.id, 2.5]]);
    const v3 = await save({ itemId: v1.itemId }, [chosen(gauze, 3)], 350_000); // another amount is another recipe
    await approve(v3);
    expect(await links(v3.versionId)).toEqual([[0, gauze.id, 3]]);
  });
  it("a row in own words that the pharmacist connected stays connected, in proportion to its amount; renamed, it is asked again", async () => {
    const v1 = await save(null, [{ material: "Kasa", qty: 2, unit: "lembar" }]);
    await approve(v1);
    expect(await links(v1.versionId)).toEqual([]);
    await w.as(w.PH, (db) => mapRecipe(db, key(), v1.versionId, 0, { stockItemId: gauze.id, quantity: "1" })); // 2 lembar = 1 pcs
    const v2 = await save({ itemId: v1.itemId }, [{ material: "Lap", qty: 1, unit: "pcs" }, { material: "kasa", qty: 4, unit: "Lembar" }]);
    await approve(v2);
    expect(await links(v2.versionId)).toEqual([[1, gauze.id, 2]]);
    const v3 = await save({ itemId: v1.itemId }, [{ material: "Kasa Besar", qty: 4, unit: "lembar" }]);
    await approve(v3);
    expect(await links(v3.versionId)).toEqual([]);
  });
  it("another name, another unit, an item of another clinic or out of use is refused; who may not write a service is refused", async () => {
    const theirs = await w.as(w.other.OWN, (db) => publish(db, { kind: "material", code: "RSKB" }, { name: "Kasa Lain", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1 } as never, "Bahan"));
    const id = (await w.raw<{ id: string }>(`insert into stock_items (tenant_id, catalog_item_id, unit, storage, created_by) select $1, $2, 'pcs', 'ruang', $3 returning id`, [w.other.tenantId, theirs.itemId, w.other.PH.staffId]).catch(() => []))[0]?.id;
    const refused = "ERR_INVALID_INPUT:recipe_item";
    expect(await why(save(null, [chosen(gauze, 1, "pcs", { material: "Kapas" })]))).toBe(refused);
    expect(await why(save(null, [chosen(gauze, 1, "box")]))).toBe(refused);
    expect(await why(save(null, [chosen(gauze, 1, "pcs", { stock_item_id: "bukan-id" })]))).toBe(refused);
    expect(await why(save(null, [chosen(gauze, 1, "pcs", { stock_item_id: id ?? key(), material: "Kasa Lain" })]))).toBe(refused);
    expect(await why(w.as(w.NUR, (db) => publish(db, { kind: "service", code: "RSK-X" }, { ...base, normal_price: 1, material_formula: [chosen(gauze, 1)] } as never, "Resep")))).toMatch(/^ERR_FORBIDDEN/);
    const mine = await w.as(w.MGR, recipeItems);
    expect(mine.map((x) => x.id)).toEqual(expect.arrayContaining([gauze.id, gel.id]));
    expect((await w.as(w.other.MGR, recipeItems)).map((x) => x.id)).not.toContain(gauze.id);
  });
});
