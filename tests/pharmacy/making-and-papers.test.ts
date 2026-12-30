// P3, P8, P10, P11, P14, P15, P17, P18 (0329, 0330): what a compounded medicine may last, the hours of an opened toxin vial, a vial opened in the room, the letter behind a
// recall, the report of a destruction, the weight on a prescription and the doctor's own print. Wrong role, branch, clinic and a double click. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { cosmeticInjected, setProfile } from "../../src/modules/inventory/groups";
import { consumeMaterials, issueMaterials, requestMaterials, setItemClass } from "../../src/modules/inventory/materials/materials";
import { disposalReport, saveDisposalNotice } from "../../src/modules/inventory/papers/papers";
import { recallList, saveRecallLetter } from "../../src/modules/inventory/recall";
import { disposalView, disposeBatch, holdBatch, receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { compound, type CompoundForm, compoundingOptions } from "../../src/modules/pharmacy/compounding";
import { makeCopy, prescriptionCopy } from "../../src/modules/pharmacy/copy";
import { addPrescriptionItem, createPrescription, getPrescription, setPrescriptionWeight, signPrescription } from "../../src/modules/pharmacy/pharmacy";
import { setStaffName } from "../../src/modules/org/staff/staff";
import { stepUpForTests } from "../support/step-up";
import { clinic, type Clinic, day, key, type Person, type Product, why } from "./clinic";

let c: Clinic; let other: Clinic;
let mix: Product; let base: Product; let cream: Product;
let DOC2: Person; let PHB2: Person; let NUR: Person; let MGR: Person; let MGR2: Person;
let G1: string; let ROOM: string;

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  c = await clinic("PT Racik dan Berkas");
  other = await clinic("PT Klinik Lain", c);
  DOC2 = await c.person("doctor"); PHB2 = await c.person("pharmacist", c.t.b2); NUR = await c.person("nurse"); MGR = c.MGR; MGR2 = await c.person("manager");
  mix = await c.product("Krim Racikan", 120_000, undefined, true);
  base = await c.product("Vaselin Dasar", 10_000);
  cream = await c.product("Krim Tretinoin", 95_000, "DKL9812345678A1");
  await c.as(c.PH, (db) => setProfile(db, key(), mix.stock, { group: "compounded" }));
  G1 = (await c.q(`select depot_id d from batch_holdings where batch_id = $1`, [base.batch]))[0].d as string;
  ROOM = (await c.as(c.PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Tindakan", kind: "ruang" }))).depotId;
}, 300_000);
afterAll(async () => { setKekRingForTests(undefined); await c?.close(); });

async function prescribed(p: Product, days: number | null, o: { weight?: string; birth?: string; qty?: string } = {}) {
  const { pid, v } = await c.visit("Pasien Resep", o.birth);
  const { prescriptionId: rx } = await c.as(c.DOC, (db) => createPrescription(db, key(), v));
  if (o.weight) await c.as(c.DOC, (db) => setPrescriptionWeight(db, key(), rx, o.weight!));
  await c.as(c.DOC, (db) => addPrescriptionItem(db, key(), rx, { catalogVersionId: p.version, quantity: o.qty ?? "1", signa: "Oles malam", externalUse: true, ...(days ? { supplyDays: days } : {}) }));
  await c.as(c.DOC, (db) => signPrescription(db, key(), rx, stepUpForTests()));
  const d = (await c.q(`select id from dispensings where visit_id = $1`, [v]))[0].id as string;
  return { pid, v, rx, d };
}
const pay = async (x: { pid: string; v: string; d: string }, p: Product, amount: number) => {
  const { invoiceId } = await c.as(c.FO, (db) => openKasirInvoice(db, key(), { patientId: x.pid, visitId: x.v }));
  const b = await c.as(c.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: p.item, quantity: 1, dispensingId: x.d }]));
  await c.as(c.FO, (db) => receivePayment(db, key(), b.invoice_id, [{ method: "cash", amount, cashTendered: amount }]));
};
const paidMix = async (days: number) => { const x = await prescribed(mix, days); await pay(x, mix, 120_000); return x.d; };
const make = (d: string, form: CompoundForm, useBy: number, o: { storage?: "ruang" | "dingin"; reason?: string; who?: Person; k?: string } = {}) =>
  c.as(o.who ?? c.PH, (db) => compound(db, o.k ?? key(), d, { form, useBy: day(useBy), storage: o.storage ?? "ruang", reason: o.reason ?? null, ingredients: [{ batchId: base.batch, depotId: G1, quantity: "1" }] }));
const BAD = (x: string) => `ERR_INVALID_INPUT:${x}`;

describe("how long a compounded medicine keeps (P8)", () => {
  it("the page gets the days per form", async () => {
    const d = await paidMix(14);
    const o = await c.as(c.PH, (db) => compoundingOptions(db, d));
    expect(o.supply_days).toBe(14);
    expect(Object.fromEntries(o.forms.map((f) => [f.form, [f.proposal, f.maximum]]))).toEqual({ setengah_padat: [30, 35], salep_tanpa_air: [30, 90], kering: [90, 180], cair: [7, 14], cair_pengawet: [30, 35] });
  });
  it("above the usual days only with a reason, never past what the form keeps, a liquid without preservative in the fridge", async () => {
    const d = await paidMix(14);
    const stock = async () => Number((await c.q(`select quantity q from stock_batches where id = $1`, [base.batch]))[0].q);
    const before = await stock();
    expect(await why(make(d, "krim" as never, 20))).toBe(BAD("compounding_form"));
    expect(await why(make(d, "setengah_padat", 33))).toBe(BAD("use_by_reason"));
    expect(await why(make(d, "setengah_padat", 36, { reason: "Menurut data stabilitas" }))).toBe(BAD("use_by_over_form"));
    expect(await why(make(d, "setengah_padat", 13))).toBe(BAD("use_by"));
    expect(await why(make(d, "cair", 14, { reason: "Disimpan dingin" }))).toBe(BAD("fridge_needed"));
    expect(await stock()).toBe(before);
    const k = key();
    const a = await make(d, "setengah_padat", 33, { reason: "Menurut data stabilitas", k });
    expect(await make(d, "setengah_padat", 33, { reason: "Menurut data stabilitas", k })).toEqual({ ...a, replayed: true });
    expect(await stock()).toBe(before - 1);
    expect(await c.q(`select form, use_by_reason from medicine_compoundings where dispensing_id = $1`, [d])).toEqual([{ form: "setengah_padat", use_by_reason: "Menurut data stabilitas" }]);
  });
  it("a supply that lasts longer than the form keeps is made in parts", async () => {
    expect(await why(paidMix(40).then((d) => make(d, "setengah_padat", 35, { reason: "Pasien jauh" })))).toBe(BAD("days_over_form"));
  });
  it("only the pharmacist of this branch and clinic", async () => {
    const d = await paidMix(14);
    for (const who of [c.DOC, c.FO, c.MGR]) expect(await why(make(d, "kering", 60, { who }))).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [PHB2, other.PH]) expect(await why(make(d, "kering", 60, { who }))).toMatch(/^ERR_NOT_FOUND/);
  });
});

describe("an opened toxin vial (P10, P11)", () => {
  let vial: string; let toxin: { item: string }; let batch: string;
  const save = (who: Person, o: { hours?: number | null; source?: string | null; toxin?: boolean }, id: string | null = vial) => c.as(who, (db) => saveItem(db, key(), id, {
    ...(id ? {} : { catalogItemId: toxin.item }), unit: "U", vialSize: "100", openedUseHours: o.hours ?? null, ...(o.source !== undefined ? { openedUseSource: o.source } : {}), storage: "dingin", highValue: false, active: true, toxin: o.toxin ?? true }));
  it("four hours need no source; above it the leaflet, never past 24, and only the pharmacist", async () => {
    const { publish } = await import("../../src/modules/catalog/catalog");
    const v = await c.as(c.OWN, (db) => publish(db, { kind: "product", code: "TOKSIN" }, { name: "Toksin Uji", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang"));
    toxin = { item: v.itemId };
    vial = (await save(c.PH, { hours: 4 }, null)).itemId;
    expect(await why(save(c.PH, { hours: 24 }))).toBe(BAD("toxin_source"));
    expect(await why(save(c.PH, { hours: 25, source: "Leaflet uji halaman 2" }))).toBe(BAD("toxin_hours"));
    expect(await why(save(c.PUR, { hours: 24, source: "Leaflet uji halaman 2" }))).toBe("ERR_FORBIDDEN:toxin_pharmacist");
    await save(c.PH, { hours: 24, source: "Leaflet uji halaman 2" });
    expect(await why(save(c.PUR, { hours: 24 }))).toBe("ok"); // unchanged hours and source stay
    expect((await c.q(`select opened_use_hours::int h, opened_use_source s from stock_items where id = $1`, [vial]))[0]).toEqual({ h: 24, s: "Leaflet uji halaman 2" });
  });
  it("part of a sealed vial used in the room is an opened vial with its limit from then on; stock leaves once", async () => {
    await c.as(c.PUR, (db) => setItemClass(db, key(), vial, "precise"));
    batch = (await c.as(c.PH, (db) => receiveStock(db, key(), null, { itemId: vial, batchNo: "TOX-1", expiry: day(200), quantity: "300", reason: "stok_awal" }))).batchId;
    const from = (await c.q(`select depot_id d from batch_holdings where batch_id = $1`, [batch]))[0].d as string;
    const { v } = await c.visit("Pasien Toksin");
    const { requestId } = await c.as(NUR, (db) => requestMaterials(db, key(), { visitId: v, roomDepotId: ROOM, lines: [{ itemId: vial, quantity: "100" }] }));
    await c.as(c.PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: from }));
    const k = key();
    const use = () => c.as(NUR, (db) => consumeMaterials(db, k, requestId, [{ itemId: vial, quantity: "40", batchId: batch }]));
    await use(); await use(); // a double click
    const rows = await c.q(`select remaining::float r, state, opened_as, depot_id d, round(extract(epoch from use_by - opened_at) / 3600)::int h from opened_vials where batch_id = $1`, [batch]);
    expect(rows).toEqual([{ r: 60, state: "open", opened_as: "nurse", d: ROOM, h: 24 }]);
    expect(Number((await c.q(`select quantity q from batch_holdings where batch_id = $1 and depot_id = $2`, [batch, ROOM]))[0].q)).toBe(60);
  });
  it("warns for the next patient, also when no treatment was started for the first one", async () => {
    const one = await c.product("Vial Satu Pasien", 1_000, undefined, true);
    await c.as(c.PH, (db) => saveItem(db, key(), one.stock, { unit: "U", vialSize: "100", openedUseHours: 24, storage: "dingin", highValue: false, active: true, patientUse: "one" }));
    await c.as(c.PUR, (db) => setItemClass(db, key(), one.stock, "precise"));
    const b = (await c.as(c.PH, (db) => receiveStock(db, key(), null, { itemId: one.stock, batchNo: "SATU-1", expiry: day(200), quantity: "100", reason: "stok_awal" }))).batchId;
    const from = (await c.q(`select depot_id d from batch_holdings where batch_id = $1`, [b]))[0].d as string;
    const [first, second] = [await c.visit("Pasien Pertama"), await c.visit("Pasien Kedua")];
    const ask = async (v: string, quantity: string) => (await c.as(NUR, (db) => requestMaterials(db, key(), { visitId: v, roomDepotId: ROOM, lines: [{ itemId: one.stock, quantity }] }))).requestId;
    const [r1, r2] = [await ask(first.v, "60"), await ask(second.v, "40")];
    for (const r of [r1, r2]) await c.as(c.PH, (db) => issueMaterials(db, key(), r, { fromDepotId: from }));
    const use = (r: string) => c.as(NUR, (db) => consumeMaterials(db, key(), r, [{ itemId: one.stock, quantity: "40", batchId: b }]));
    await use(r1);
    expect(await why(use(r2))).toBe("ERR_STOCK_UNFIT:vial_second_patient");
  });
});

describe("a cosmetic number on something that is injected (0344, C11)", () => {
  it("names a vial and a toxin with a cosmetic number, not a cream or a medicine; no other clinic, no clinical role", async () => {
    const cosmetic = await c.product("Serum Vial Uji", 90_000, "NA18240100001", true);
    const cream = await c.product("Krim Siang Uji", 60_000, "NA18240100002");
    expect(await c.as(c.PH, (db) => cosmeticInjected(db))).not.toContain(cosmetic.stock);
    await c.q(`update stock_items set vial_size = 5, opened_use_hours = 4 where id = $1`, [cosmetic.stock]);
    for (const who of [c.PH, c.PUR, c.OWN, c.MGR, c.FH]) {
      const ids = await c.as(who, (db) => cosmeticInjected(db));
      expect(ids, who.role).toContain(cosmetic.stock);
      expect(ids, who.role).not.toContain(cream.stock);
    }
    await c.q(`update stock_items set registration_no = 'DKL1234567890A1' where id = $1`, [cosmetic.stock]);
    expect(await c.as(c.PH, (db) => cosmeticInjected(db))).not.toContain(cosmetic.stock);
    await c.q(`update stock_items set registration_no = 'NA18240100001' where id = $1`, [cosmetic.stock]);
    expect(await other.as(other.PH, (db) => cosmeticInjected(db))).not.toContain(cosmetic.stock);
    for (const who of [c.FO, c.DOC, NUR]) expect(await why(c.as(who, (db) => cosmeticInjected(db))), who.role).toMatch(/^ERR_FORBIDDEN/);
  });
});

describe("the letter behind a recall (P14)", () => {
  it("only for a recalled batch, by its pharmacist; every save is a new row and the newest counts", async () => {
    const p = await c.product("Serum Ditarik", 50_000, "NA18210100009");
    const letter = { class: "II" as const, letterNo: "SK-12/2026", letterDate: day(-2), returnBy: day(10) };
    const save = (who: Person, l: Parameters<typeof saveRecallLetter>[3] = letter, k = key()) => c.as(who, (db) => saveRecallLetter(db, k, p.batch, l));
    expect(await why(save(c.PH))).toBe("ERR_VERSION_CONFLICT:not_recalled");
    await c.as(c.PH, (db) => holdBatch(db, key(), p.batch, "recalled", "Surat penarikan pemasok"));
    for (const who of [c.FH, c.OWN, c.FO, c.DOC]) expect(await why(save(who))).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [PHB2, other.PH]) expect(await why(save(who))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(save(c.PH, { note: "Hanya catatan" }))).toBe(BAD("recall_letter"));
    expect(await why(save(c.PH, { class: "IV" as never }))).toBe(BAD("recall_letter"));
    expect(await why(save(c.PH, { letterDate: day(3) }))).toBe(BAD("recall_dates"));
    const k = key();
    expect((await save(c.PH, letter, k)).id).toBe((await save(c.PH, letter, k)).id);
    const read = async (who = c.PH) => (await c.as(who, (db) => recallList(db, "Serum Ditarik"))).rows.find((r) => r.id === p.batch)?.letter;
    const l = (await read())!;
    expect(l).toMatchObject({ class: "II", letter_no: "SK-12/2026", return_by: day(10), returned_on: null });
    expect(l.contact_by! > day(4)).toBe(true); // five working days
    expect(l.outer_by! > day(80)).toBe(true); // eighty working days from the letter
    await save(c.PH, { ...letter, returnedOn: c.today() });
    expect((await read(c.FH))).toMatchObject({ returned_on: c.today() });
    expect((await c.q(`select count(*)::int n from stock_recall_letters where batch_id = $1`, [p.batch]))[0].n).toBe(2);
    await expect(c.q(`delete from stock_recall_letters where batch_id = $1`, [p.batch])).rejects.toThrow();
  });
});

describe("the report of a destruction (P15)", () => {
  it("asked for a medicine or cosmetic, not for other goods; kept with date and number, once per click", async () => {
    const sun = await c.product("Tabir Surya Rusak", 10_000, "NA18210100011"); const cloth = await c.product("Kain Kasa", 10_000);
    for (const p of [sun, cloth]) await c.as(c.PH, (db) => setProfile(db, key(), p.stock, { group: p === sun ? "cosmetic" : "device" }));
    for (const p of [sun, cloth]) await c.as(c.PH, (db) => holdBatch(db, key(), p.batch, "quarantined", "Kemasan pecah"));
    const gone = (p: Product) => c.as(c.PH, (db) => disposeBatch(db, key(), { batchId: p.batch, quantity: "1", witnessId: MGR.staffId, reason: "Kemasan pecah" }));
    const [a, b] = [await gone(sun), await gone(cloth)];
    const rows = async () => (await c.as(c.PH, (db) => disposalView(db, null))).disposals;
    for (const x of [a, b]) if (x.state === "pending_approval") {
      const ap = (await c.q(`select approval_id a from stock_disposals where id = $1`, [x.id]))[0].a as string;
      expect((await rows()).find((r) => r.id === x.id)!.report_due).toBe(false);
      await c.as(MGR2, (db) => decideApproval(db, ap, true));
    }
    const of = async (id: string) => { const x = (await rows()).find((r) => r.id === id)!; return [x.state, x.reported, x.report_due]; };
    expect([await of(a.id), await of(b.id)]).toEqual([["posted", false, true], ["posted", false, false]]);
    const n = { to: "Dinas Kesehatan Kota", on: c.today(), number: "BAP-7" };
    const save = (who: Person, x = n, k = key()) => c.as(who, (db) => saveDisposalNotice(db, k, a.id, x));
    for (const who of [c.FO, c.OWN, c.MGR]) expect(await why(save(who))).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [PHB2, other.PH]) expect(await why(save(who))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(save(c.PH, { ...n, on: day(3) }))).toBe(BAD("disposal_notice_date"));
    expect(await why(save(c.PH, { ...n, on: day(-9) }))).toBe(BAD("disposal_notice_date"));
    expect(await why(save(c.PH, { ...n, to: "X" }))).toBe(BAD("disposal_notice"));
    const k = key();
    expect((await save(c.PH, n, k)).id).toBe((await save(c.PH, n, k)).id);
    expect(await of(a.id)).toEqual(["posted", true, false]);
    expect((await c.as(c.PH, (db) => disposalReport(db, a.id))).notice).toEqual({ reported_to: "Dinas Kesehatan Kota", reported_on: c.today(), report_no: "BAP-7" });
  });
});

describe("weight and the doctor's print (P17, P18)", () => {
  it("the weight is written on a draft by its doctor, one decimal, and stands once signed", async () => {
    const { v } = await c.visit("Pasien Anak", `${Number(c.today().slice(0, 4)) - 6}-01-01`);
    const { prescriptionId: rx } = await c.as(c.DOC, (db) => createPrescription(db, key(), v));
    const set = (who: Person, w: string | null) => c.as(who, (db) => setPrescriptionWeight(db, key(), rx, w));
    for (const w of ["0.2", "401", "18.55"]) expect(await why(set(c.DOC, w))).toBe(BAD("weight"));
    for (const who of [c.PH, c.FO, NUR]) expect(await why(set(who, "18"))).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [DOC2, other.DOC]) expect(await why(set(who, "18"))).toMatch(/^ERR_(NOT_FOUND|FORBIDDEN)/);
    await set(c.DOC, "18.5");
    expect(await c.as(c.DOC, (db) => getPrescription(db, rx))).toMatchObject({ weight_kg: 18.5, age: 6 });
    await c.as(c.DOC, (db) => addPrescriptionItem(db, key(), rx, { catalogVersionId: cream.version, quantity: "1", externalUse: false, signa: "Oles" }));
    await c.as(c.DOC, (db) => signPrescription(db, key(), rx, stepUpForTests()));
    expect(await why(set(c.DOC, "20"))).not.toBe("ok");
  });
  it("the doctor who wrote it prints it and may note that the patient buys it at an apotek; nobody else's doctor", async () => {
    const x = await prescribed(cream, 10, { weight: "55" });
    const print = (who: Person) => c.as(who, (db) => prescriptionCopy(db, x.d));
    expect(await print(c.DOC)).toMatchObject({ role: "doctor", weight_kg: 55, sex: "female" });
    expect(await print(c.PH)).toMatchObject({ role: "pharmacist" });
    for (const who of [DOC2, other.DOC, PHB2, other.PH]) expect(await why(print(who))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(print(c.FO))).toMatch(/^ERR_FORBIDDEN/);
    const elsewhere = (who: Person, purpose: "arsip" | "beli_lain" = "beli_lain", k = key()) => c.as(who, (db) => makeCopy(db, k, x.d, purpose));
    expect(await why(elsewhere(c.DOC, "arsip"))).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [DOC2, other.DOC]) expect(await why(elsewhere(who))).toMatch(/^ERR_NOT_FOUND/);
    const k = key();
    expect((await elsewhere(c.DOC, "beli_lain", k)).id).toBe((await elsewhere(c.DOC, "beli_lain", k)).id);
    expect(await c.q(`select state, cancel_reason r from dispensings where id = $1`, [x.d])).toEqual([{ state: "cancelled", r: "Dibeli di tempat lain" }]);
  });
  it("what is already paid does not become bought elsewhere", async () => {
    const x = await prescribed(cream, 10);
    await pay(x, cream, 95_000);
    expect(await why(c.as(c.DOC, (db) => makeCopy(db, key(), x.d, "beli_lain")))).toBe("ERR_VERSION_CONFLICT:paid_waiting");
  });
  it("0665: prescriptionCopy keeps the prescriber's name of the signing day while the printing pharmacist uses the new name", async () => {
    const ph = await c.person("pharmacist");
    const nameOf = async (id: string) => (await c.q(`select display_name from staff where id = $1`, [id]))[0].display_name as string;
    const docOld = await nameOf(c.DOC.staffId);
    const phOld = await nameOf(ph.staffId);
    const d1 = (await prescribed(cream, 10)).d;
    await c.as(c.OWN, (db) => setStaffName(db, c.DOC.staffId, { seen: docOld, name: "dr. Nama Baru Resep", reason: "Perbaikan nama dokter" }));
    await c.as(c.OWN, (db) => setStaffName(db, ph.staffId, { seen: phOld, name: "apt. Nama Baru Apoteker", reason: "Perbaikan nama apoteker" }));
    const copy1 = await c.as(ph, (db) => prescriptionCopy(db, d1));
    expect(copy1.prescriber).toBe(docOld);
    expect(copy1.pharmacist).toBe("apt. Nama Baru Apoteker");
    const d2 = (await prescribed(cream, 10)).d;
    const copy2 = await c.as(ph, (db) => prescriptionCopy(db, d2));
    expect(copy2.prescriber).toBe("dr. Nama Baru Resep");
    expect(copy2.pharmacist).toBe("apt. Nama Baru Apoteker");
  });
});
