// Racik Persediaan (GF-10, 0548): off until the owner says so, a formula only the pharmacist releases, value in equals value out to the rupiah, never at the counter, a prescription and a room
// filled from it, and the recall of an ingredient that finds the patient. Wrong role, other clinic, double press. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { setProfile } from "../../src/modules/inventory/groups";
import { decideFormula, type FormulaInput, formulaOptions, formulaPage, madeNames, makePlan, makeStock, makingHome, makingPage, overWeek, saveFormula, switchMaking, fillFromMaking } from "../../src/modules/inventory/making";
import { compoundingOptions } from "../../src/modules/pharmacy/compounding";
import { addPrescriptionItem, createPrescription, getDispensing, prepareDispensing, printLabel, recallTrace, signPrescription } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { runOutboxBatch } from "../../src/workers/outbox";
import { stepUpForTests } from "../support/step-up";
import { day, type GoodsWorld, goodsWorld, holdBatch, type Item, key, type Person, why } from "../support/goods-world";

let w: GoodsWorld;
let cream: Item; let base: Item; let active: Item; let G: string;
let baseBatch: string; let near: string; let far: string; let formula: string;
beforeAll(async () => {
  w = await goodsWorld("Racik Persediaan");
  cream = await w.item("product", "RACIK", { registrationNo: undefined });
  base = await w.item("material", "DASAR"); active = await w.item("material", "AKTIF");
  await w.as(w.PH, (db) => setProfile(db, key(), cream.id, { group: "compounded" }));
  baseBatch = await w.buy(base, "1000", 333, { expiry: day(400) });
  near = await w.buy(active, "3", 1_001, { expiry: day(20) }); far = await w.buy(active, "50", 1_001, { expiry: day(200) });
  G = await w.depot(w.b1);
}, 300_000);
afterAll(async () => { await w?.close(); });

const input = (o: Partial<FormulaInput> = {}): FormulaInput => ({ itemId: cream.id, form: "setengah_padat", yield: "10", steps: "Campur sampai rata, isi ke pot.", useByDays: 30, reason: null, storage: "ruang",
  ingredients: [{ itemId: base.id, quantity: "300" }, { itemId: active.id, quantity: "5" }, { name: "Air suling", unit: "ml", quantity: "10" }], ...o });
const save = (o: Partial<FormulaInput> = {}, p: Person = w.PH, id: string | null = null, k = key()) => w.as(p, (db) => saveFormula(db, k, id, input(o)));
const make = (o: { quantity?: string; made?: string; overWeek?: boolean; p?: Person; k?: string; depotId?: string; f?: string } = {}) =>
  w.as(o.p ?? w.PH, (db) => makeStock(db, o.k ?? key(), o.f ?? formula, { quantity: o.quantity ?? "10", made: o.made, depotId: o.depotId ?? G, overWeek: o.overWeek }));
const q = async <T>(sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows as T[];
const total = async () => Number((await q<{ v: string }>(`select coalesce(sum(value), 0) v from stock_costs where tenant_id = $1`, [w.tenantId]))[0].v);
const held = async (batch: string) => Number((await q<{ q: string }>(`select quantity q from stock_batches where id = $1`, [batch]))[0].q);
const page = (id: string, p: Person = w.PH) => w.as(p, (db) => makingPage(db, id));

describe("the formula", () => {
  it("is refused with the reason: form, days, fridge, item, ingredients, role", async () => {
    expect(await why(save({ useByDays: 36, reason: "Data stabilitas" }))).toBe("ERR_INVALID_INPUT:use_by_over_form");
    expect(await why(save({ useByDays: 33 }))).toBe("ERR_INVALID_INPUT:use_by_reason");
    expect(await why(save({ form: "cair", useByDays: 7 }))).toBe("ERR_INVALID_INPUT:fridge_needed");
    expect(await why(save({ itemId: base.id }))).toBe("ERR_INVALID_INPUT:not_a_compounded_product");
    expect(await why(save({ ingredients: [{ itemId: cream.id, quantity: "1" }] }))).toBe("ERR_INVALID_INPUT:ingredient");
    expect(await why(save({ ingredients: [{ name: "Air suling", unit: "ml", quantity: "1" }] }))).toBe("ERR_INVALID_INPUT:ingredient_from_stock");
    expect(await why(save({ ingredients: [{ itemId: base.id, quantity: "1" }, { itemId: base.id, quantity: "2" }] }))).toBe("ERR_INVALID_INPUT:ingredient_repeated");
    for (const p of [w.MGR, w.PUR, w.FO, w.NUR]) expect(await why(save({}, p))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(save({}, w.other.PH))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("is written once with a double press, changed as a draft, released, and then never changed", async () => {
    const k = key(), a = await save({ yield: "20" }, w.PH, null, k), b = await save({ yield: "20" }, w.PH, null, k);
    expect([b.formulaId, b.replayed]).toEqual([a.formulaId, true]);
    expect(await why(save())).toBe("ERR_VERSION_CONFLICT:draft_exists");
    await save({}, w.PH, a.formulaId);
    formula = a.formulaId;
    expect((await w.as(w.PH, (db) => formulaPage(db, formula))).formula).toMatchObject({ state: "draft", version: 1, yield: 10, item: { name: cream.name } });
    expect(await why(make())).toBe("ERR_VERSION_CONFLICT:making_off");
    expect(await why(w.as(w.OWN, (db) => decideFormula(db, key(), formula, "release")))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.other.PH, (db) => decideFormula(db, key(), formula, "release")))).toMatch(/^ERR_NOT_FOUND/);
    await w.as(w.PH, (db) => decideFormula(db, key(), formula, "release"));
    expect(await why(save({}, w.PH, formula))).toBe("ERR_VERSION_CONFLICT:formula_state");
    expect(await why(w.h.admin.query(`update stock_formulas set steps = 'Lain sama sekali' where id = $1`, [formula]))).toMatch(/^raw:42501/);
    expect(await why(w.h.admin.query(`delete from stock_formulas where id = $1`, [formula]))).toMatch(/^raw:42501/);
    const o = await w.as(w.PH, (db) => formulaOptions(db));
    expect(o.items.some((i) => i.stock_item_id === cream.id)).toBe(false); expect(o.results.map((i) => i.stock_item_id)).toEqual([cream.id]);
  });
});
describe("the switch", () => {
  it("only the owner, off at the start, each change kept", async () => {
    expect((await w.as(w.PH, (db) => makingHome(db, null))).on).toBe(false);
    for (const p of [w.PH, w.MGR, w.FIN]) expect(await why(w.as(p, (db) => switchMaking(db, key(), true, null)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.OWN, (db) => switchMaking(db, key(), false, null)))).toBe("ERR_VERSION_CONFLICT:making_switched");
    await w.as(w.OWN, (db) => switchMaking(db, key(), true, "Izin apotek ada"));
    expect(await w.as(w.PH, (db) => makingHome(db, null))).toMatchObject({ on: true, switched: { note: "Izin apotek ada" } });
    expect((await w.as(w.other.PH, (db) => makingHome(db, null)))).toMatchObject({ on: false, formulas: [], makings: [] });
  });
});
describe("making", () => {
  let first: string;
  it("shows per depot what is there and what is short", async () => {
    const p = await w.as(w.PH, (db) => makePlan(db, formula, "20"));
    const d = p.depots.find((x) => x.id === G)!;
    expect(d.lines.map((l) => [l.name, Number(l.quantity), Number(l.free)])).toEqual([[base.name, 600, 1000], [active.name, 10, 53]]);
    expect(p.need).toMatchObject({ weekly: null, stock: 0 }); expect(overWeek(p.need, 20)).toBe(false);
  });
  it("takes the first to expire, is worth what went in to the rupiah with a loss in the pot, and keeps no longer than its ingredients; double press once", async () => {
    const before = await total(), k = key();
    const a = await make({ made: "7", k }), b = await make({ made: "7", k });
    first = a.makingId;
    expect([b.makingId, b.replayed]).toEqual([first, true]);
    expect([await held(baseBatch), await held(near), await held(far)]).toEqual([700, 0, 48]);
    expect(await total()).toBe(before);
    const p = await page(first, w.OWN);
    expect(p.value).toBe(300 * 333 + 5 * 1_001);
    expect(p.making).toMatchObject({ planned: 10, quantity: 7, left: 7, use_by: day(20), unfit: null }); expect(p.making.batch_no).toMatch(/^RP\d{6}-[0-9A-F]{6}$/);
    expect(p.lines.map((l) => Number(l.quantity)).sort()).toEqual([2, 3, 300]); expect(p.extras).toMatchObject([{ name: "Air suling", quantity: 10 }]);
    expect((await page(first)).value).toBeNull();
    await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "racik", limit: 500, leaseSeconds: 5 });
    expect(await q(`select * from ledger_opening_differences($1)`, [w.tenantId])).toEqual([]);
  });
  it("is refused whole: more than planned, short stock, a room as source, wrong role, branch or clinic", async () => {
    const before = await total();
    expect(await why(make({ made: "11" }))).toBe("ERR_INVALID_INPUT:made_over_plan");
    expect(await why(make({ quantity: "1000" }))).toMatch(/^ERR_STOCK_INSUFFICIENT/);
    expect(await why(make({ depotId: await w.depot(w.b2) }))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [w.OWN, w.MGR, w.PUR, w.NUR]) expect(await why(make({ p }))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(make({ p: w.PH2 }))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(make({ p: w.other.PH }))).toMatch(/^ERR_(NOT_FOUND|VERSION_CONFLICT)/);
    expect(await why(page(first, w.PH2))).toMatch(/^ERR_NOT_FOUND/); expect(await why(page(first, w.other.OWN))).toMatch(/^ERR_NOT_FOUND/);
    expect(await total()).toBe(before);
    for (const t of ["stock_makings", "stock_making_lines", "stock_making_switches"]) expect(await why(w.h.admin.query(`delete from ${t}`))).toMatch(/^raw:/);
  });
  it("is not sellable at the counter", async () => {
    expect(await why(w.sell(cream, 1, w.patients[0]))).toMatch(/^ERR_/);
    expect(await why(w.sell(cream, 1, null))).toMatch(/^ERR_/);
  });
  it("fills a prescription, and the recall of an ingredient finds the patient and stops the rest", async () => {
    const batch = (await page(first)).making.batch_id;
    const doc = await doctor(), d = await prescribe(doc);
    const o = await w.as(w.PH, (db) => compoundingOptions(db, d));
    expect(o.made).toMatchObject([{ batch_id: batch, use_by: day(20) }]); expect(o.made[0].ingredients.sort()).toEqual([active.name, "Air suling", base.name].sort());
    expect(await why(w.as(w.other.PH, (db) => fillFromMaking(db, key(), d, batch)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.PH, (db) => fillFromMaking(db, key(), d, baseBatch)))).toMatch(/^ERR_NOT_FOUND/);
    const k = key(), before = await held(batch);
    const a = await w.as(w.PH, (db) => fillFromMaking(db, k, d, batch));
    expect(await w.as(w.PH, (db) => fillFromMaking(db, k, d, batch))).toEqual({ ...a, replayed: true });
    expect(await held(batch)).toBe(before);
    expect((await w.as(w.PH, (db) => getDispensing(db, d))).compounding).toMatchObject({ batch_no: (await page(first)).making.batch_no });
    await hand(d);
    expect(await held(batch)).toBe(before - 1);
    // a second patient from the same batch
    const d2 = await prescribe(doc);
    await w.as(w.PH, (db) => fillFromMaking(db, key(), d2, batch)); await hand(d2);
    const t = await w.as(w.PH, (db) => recallTrace(db, baseBatch));
    expect(t.made).toMatchObject([{ name: cream.name, here: true, left: before - 2 }]);
    expect(t.dispensed.map((x) => [x.dispensing_id, x.through]).sort()).toEqual([[d, cream.name], [d2, cream.name]].sort());
    expect(await w.as(w.PH, (db) => madeNames(db, [cream.id, base.id]))).toMatchObject([{ item_id: cream.id }]);
    // over a week of use now that there is use; then the ingredient is recalled
    expect(await why(make())).toBe("ERR_VERSION_CONFLICT:over_week");
    const second = await make({ overWeek: true });
    await w.as(w.PH, (db) => holdBatch(db, key(), baseBatch, "recalled", "Ditarik pabrik"));
    expect((await page(first)).making.unfit).toBe("recalled"); expect((await page(second.makingId)).making.unfit).toBe("recalled");
    // recalled itself later: still "recalled" from the hour its ingredient was, so a treatment begun in between does not use it (outside review 031 of 25 December)
    const since = async (b: string) => (await q<{ t: Date }>(`select stock_recalled_at(b) t from stock_batches b where id = $1`, [b]))[0].t, ingredient = await since(baseBatch);
    expect(await since(batch)).toEqual(ingredient);
    await w.as(w.PH, (db) => holdBatch(db, key(), batch, "recalled", "Ditarik klinik"));
    expect(await since(batch)).toEqual(ingredient);
    const d3 = await prescribe(doc);
    expect((await w.as(w.PH, (db) => compoundingOptions(db, d3))).made).toEqual([]);
    expect(await why(w.as(w.PH, (db) => fillFromMaking(db, key(), d3, batch)))).toMatch(/^ERR_STOCK_UNFIT/);
  });
  it("switched off: nothing new is made; a withdrawn formula stays readable", async () => {
    await w.as(w.OWN, (db) => switchMaking(db, key(), false, null));
    expect(await why(make({ overWeek: true }))).toBe("ERR_VERSION_CONFLICT:making_off");
    expect(await why(w.as(w.PH, (db) => decideFormula(db, key(), formula, "withdraw")))).toBe("ERR_INVALID_INPUT:reason");
    await w.as(w.PH, (db) => decideFormula(db, key(), formula, "withdraw", "Bahan dasar ditarik"));
    expect((await w.as(w.OWN, (db) => formulaPage(db, formula))).formula.state).toBe("withdrawn");
    expect((await w.as(w.MGR, (db) => makingHome(db, null))).makings.length).toBe(2);
  });
});
async function doctor(): Promise<Person> {
  const doc = await w.person(w, "doctor"), head = await w.person(w, "facility_head");
  for (const [kind, branch, expires] of [["str", null, null], ["sip", w.b1, "2099-12-31"]]) {
    const [{ id }] = await q<{ id: string }>(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
      values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`, [w.tenantId, doc.staffId, kind, `NO-${kind}-1`, branch, expires, w.OWN.staffId]);
    await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, head.staffId]);
  }
  return doc;
}
async function prescribe(doc: Person): Promise<string> {
  const pid = await w.patient(w, "Pasien Racikan");
  const visit = (await q<{ id: string }>(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.tenantId, w.b1, pid, w.FO.staffId]))[0].id;
  await w.as(doc, (db) => openExam(db, key(), visit));
  const { prescriptionId: rx } = await w.as(doc, (db) => createPrescription(db, key(), visit));
  await w.as(doc, (db) => addPrescriptionItem(db, key(), rx, { catalogVersionId: cream.version, quantity: "1", signa: "Oles malam", externalUse: true, supplyDays: 7 }));
  await w.as(doc, (db) => signPrescription(db, key(), rx, stepUpForTests()));
  const d = (await q<{ id: string }>(`select id from dispensings where visit_id = $1`, [visit]))[0].id;
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: visit }));
  const b = await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: cream.cat, quantity: 1, dispensingId: d }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), b.invoice_id, [{ method: "cash", amount: 100_000, cashTendered: 100_000 }]));
  return d;
}
async function hand(d: string) {
  await w.as(w.PH, (db) => prepareDispensing(db, key(), d));
  await w.as(w.PH, (db) => printLabel(db, key(), d));
  const need = (await w.as(w.PH, (db) => getDispensing(db, d))).checks_needed;
  await w.as(w.PH, (db) => handOver(db, key(), d, { checks: Object.fromEntries(need.map((c) => [c, true])) }));
}
