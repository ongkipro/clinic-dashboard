// P1 to P4, P18, P19, P20 (0328): who may ask for, sell and hand over what. A number that stands for obat keras needs a prescription whatever group was chosen, the SIPA
// of the pharmacist from the clinic's own start date, cosmetics by the front office once the branch chose it. Wrong role, branch, clinic and a double click.
// Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { issueKasirInvoice, kasirCounterItems, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { examSheet } from "../../src/modules/clinical/exam/exam";
import { listProfiles, setPharmacyRules, setProfile } from "../../src/modules/inventory/groups";
import { saveItem } from "../../src/modules/inventory/stock";
import { cosmeticList, handOverCosmetic, rulesOpen, setCosmeticHandover } from "../../src/modules/pharmacy/cosmetics";
import { confirmSelection, getDispensing, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { setSupplyDays } from "../../src/modules/pharmacy/pickups";
import { clinic, type Clinic, key, type Person, type Product, why } from "./clinic";

let c: Clinic;
let cream: Product; let lotion: Product; let sun: Product; let vitamin: Product; let balm: Product; let fake: Product; let bare: Product;
let bc: Person;
const FOUR = { identity: true, allergy: true, label: true, counselling: true };
const ALL = { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true };
const EDGE = "ERR_INVALID_INPUT:needs_prescription";

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  c = await clinic("PT Siapa Menyerahkan");
  bc = await c.person("bc");
  cream = await c.product("Krim Tretinoin", 95_000, "DKL9812345678A1"); // obat keras, nobody grouped it
  lotion = await c.product("Losion Bebas Terbatas", 30_000, "DTL9812345678A1");
  sun = await c.product("Tabir Surya", 60_000, "NA18210100001");
  vitamin = await c.product("Suplemen Kulit", 45_000, "SD181512345");
  balm = await c.product("Balsem Herbal", 20_000, "TR203512345");
  fake = await c.product("Krim Salah Golongan", 80_000, "NA18210100002");
  bare = await c.product("Masker Tanpa Nomor", 15_000);
}, 300_000);
afterAll(async () => { setKekRingForTests(undefined); await c?.close(); });

const mark = (p: Product, group: "prescription" | "otc" | "cosmetic" | "device" | "compounded", who = c.PH) => c.as(who, (db) => setProfile(db, key(), p.stock, { group }));
/** Changes the number after the group was chosen, as a correction of the item would. */
const number = (p: Product, no: string | null) => c.as(c.PH, (db) => saveItem(db, key(), p.stock, { unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: no }));
const sell = async (p: Product, pid: string | null = null, q = 1) => {
  const { invoiceId } = await c.as(c.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, counter: true }));
  return c.as(c.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: p.item, quantity: q }]));
};
const pay = (invoice: string, amount: number) => c.as(c.FO, (db) => receivePayment(db, key(), invoice, [{ method: "cash", amount, cashTendered: amount }]));
const rowOf = async (invoice: string) => (await c.q(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [invoice]))[0].id as string;
async function paid(p: Product, price: number, pid: string | null = null) {
  const b = await sell(p, pid);
  await pay(b.invoice_id, price);
  return rowOf(b.invoice_id);
}
const counter = async () => (await c.as(c.FO, (db) => kasirCounterItems(db, null))).map((i) => i.item_id);
const allergy = (v: string, pid: string, value: string) => c.q(`insert into intake_facts (tenant_id, branch_id, visit_id, patient_id, kind, value, provenance, author_id, author_role) values ($1, $2, $6, $3, 'allergy', $4, 'staff_reported', $5, 'pharmacist')`, [c.t.tenantId, c.t.b1, pid, value, c.PH.staffId, v]);

describe("a number of obat keras needs a prescription at once (P2)", () => {
  it("not offered, not billed: without a group, and with a wrong one", async () => {
    expect((await counter()).includes(cream.item)).toBe(false);
    expect(await why(sell(cream))).toBe(EDGE);
    await mark(fake, "cosmetic");
    const old = await paid(fake, 80_000);
    const waiting = await paid(fake, 80_000);
    await c.as(c.PH, (db) => prepareDispensing(db, key(), old));
    await c.as(c.PH, (db) => handOver(db, key(), old, { checks: FOUR }));
    await number(fake, "DKL9812345678B1");
    expect((await counter()).includes(fake.item)).toBe(false);
    expect(await why(sell(fake))).toBe(EDGE);
    // what waits is stopped, what was handed over keeps its state and shows no new refusal
    expect((await c.as(c.PH, (db) => getDispensing(db, waiting))).blocker).toBe("needs_prescription");
    expect(await why(c.as(c.PH, (db) => prepareDispensing(db, key(), waiting)))).toBe("ERR_VERSION_CONFLICT:needs_prescription");
    expect(await c.as(c.PH, (db) => getDispensing(db, old))).toMatchObject({ state: "handed", blocker: null });
  });
  it("in a visit it is refused at the choice, before the bill, and the plan says so", async () => {
    const { v } = await c.visit();
    expect(await why(c.as(c.FO, (db) => confirmSelection(db, key(), v, { items: [{ catalogVersionId: cream.version, quantity: "1" }] })))).toBe(EDGE);
    expect(await c.q(`select 1 from selections where visit_id = $1`, [v])).toHaveLength(0);
    const plan = await c.plan(v, [cream, sun]);
    const items = (await c.as(c.DOC, (db) => examSheet(db, v))).plans.flatMap((p) => p.items);
    expect(items.map((i) => [i.version_id === cream.version, i.rx ?? false]).sort()).toEqual([[false, false], [true, true]]);
    expect(await why(c.as(c.FO, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: plan[0] }] })))).toBe(EDGE);
    await c.as(c.FO, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: plan[1] }] }));
    expect(bc.role).toBe("bc");
  });
  it("shows the class of the number, not only the group", async () => {
    const rows = (await c.as(c.PH, (db) => listProfiles(db))).rows;
    expect(Object.fromEntries(rows.map((r) => [r.name, r.class]))).toMatchObject({ "Krim Tretinoin": "keras", "Losion Bebas Terbatas": "bebas_terbatas", "Tabir Surya": "kosmetik", "Suplemen Kulit": "suplemen", "Balsem Herbal": "bahan_alam", "Masker Tanpa Nomor": null });
  });
});

describe("cosmetics by the front office (P3B)", () => {
  it("off until the pharmacist with a SIPA of the branch switches it on; the responsible person only without a pharmacist", async () => {
    await mark(sun, "cosmetic");
    const d = await paid(sun, 60_000);
    expect(await c.as(c.FO, (db) => cosmeticList(db))).toMatchObject({ active: false, waiting: [] });
    expect(await why(c.as(c.FO, (db) => handOverCosmetic(db, key(), d)))).toBe("ERR_FORBIDDEN:pharmacist_hands_over");
    expect(await why(c.as(c.FO, (db) => setCosmeticHandover(db, key(), true)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(c.as(c.FH, (db) => setCosmeticHandover(db, key(), true)))).toBe("ERR_FORBIDDEN:pharmacist_decides");
    expect(await why(c.as(c.PH, (db) => setCosmeticHandover(db, key(), true)))).toBe("ERR_FORBIDDEN:sipa_missing");
    await c.sipa(c.PH, c.t.b1);
    const k = key();
    expect((await c.as(c.PH, (db) => setCosmeticHandover(db, k, true))).replayed).toBe(false);
    expect((await c.as(c.PH, (db) => setCosmeticHandover(db, k, true))).replayed).toBe(true);
    expect(await why(c.as(c.PH, (db) => setCosmeticHandover(db, key(), true)))).toBe("ERR_VERSION_CONFLICT:choice_same");
    expect((await c.as(c.OWN, (db) => listProfiles(db))).branches).toMatchObject([{ name: "WH1", pharmacist: true, sipa: true, cosmetics: true }, { name: "WH2", cosmetics: false }]);
  });
  it("one step, stock moves once, a double click is one hand-over", async () => {
    const d = (await c.as(c.FO, (db) => cosmeticList(db))).waiting[0];
    expect(d).toMatchObject({ blocker: null, allergy: "ask", item: { name: "Tabir Surya" } });
    expect(JSON.stringify(d)).not.toContain("resep");
    const k = key();
    await c.as(c.FO, (db) => handOverCosmetic(db, k, d.id, { name: "Ibu Sari", relation: "orang_tua" }));
    expect((await c.as(c.FO, (db) => handOverCosmetic(db, k, d.id, { name: "Ibu Sari", relation: "orang_tua" }))).replayed).toBe(true);
    expect((await c.q(`select sum(quantity)::float q, min(created_as) a from stock_movements where source_id = $1`, [d.id]))[0]).toEqual({ q: -1, a: "fo_cashier" });
    expect(await why(c.as(c.FO, (db) => handOverCosmetic(db, key(), d.id)))).toMatch(/^ERR_VERSION_CONFLICT/);
    expect(await c.as(c.PH, (db) => getDispensing(db, d.id))).toMatchObject({ state: "handed", receiver: { name: "Ibu Sari", relation: "orang_tua" } });
    expect((await c.as(c.FO, (db) => cosmeticList(db))).handed_today.map((x) => x.id)).toContain(d.id);
  });
  it("never unpaid, never another product, never an exception, never for a recorded or unknown allergy", async () => {
    const open = await rowOf((await sell(sun)).invoice_id);
    expect(await why(c.as(c.FO, (db) => handOverCosmetic(db, key(), open)))).toBe("ERR_VERSION_CONFLICT:payment_unpaid");
    for (const [p, group, price] of [[vitamin, "otc", 45_000], [bare, "device", 15_000], [bare, "cosmetic", 15_000]] as const) {
      await mark(p, group);
      const d = await paid(p, price);
      expect(await why(c.as(c.FO, (db) => handOverCosmetic(db, key(), d)))).toBe("ERR_FORBIDDEN:pharmacist_hands_over"); // the last one is called a cosmetic but has no notification number
      expect((await c.as(c.FO, (db) => cosmeticList(db))).waiting.map((x) => x.id)).not.toContain(d);
    }
    const d = await paid(sun, 60_000);
    await c.as(c.PH, (db) => prepareDispensing(db, key(), d));
    expect(await why(c.as(c.FO, (db) => handOver(db, key(), d, { checks: { ...FOUR, allergy: false }, exceptionNote: "Pasien buru-buru" })))).toBe("ERR_FORBIDDEN:pharmacist_hands_over");
    expect(await why(c.as(c.PH, (db) => handOver(db, key(), d, { checks: FOUR, receiver: { name: "X", relation: "anak" } })))).toBe("ERR_INVALID_INPUT:receiver");
    for (const [said, state] of [["Pengawet paraben", "recorded"], ["Tidak tahu", "unknown"]] as const) {
      const { pid, v } = await c.visit(`Pasien ${state}`);
      await allergy(v, pid, said);
      const x = await paid(sun, 60_000, pid);
      expect((await c.as(c.FO, (db) => cosmeticList(db))).waiting.find((r) => r.id === x)?.allergy).toBe(state);
      expect(JSON.stringify(await c.as(c.FO, (db) => cosmeticList(db)))).not.toContain("paraben");
      expect(await why(c.as(c.FO, (db) => handOverCosmetic(db, key(), x)))).toBe("ERR_FORBIDDEN:allergy_to_clinician");
      await c.as(c.DOC, (db) => handOverCosmetic(db, key(), x));
    }
  });
  it("not in another branch, another clinic or another role", async () => {
    const d = await paid(sun, 60_000);
    const fo2 = await c.person("fo_cashier", c.t.b2);
    const other = await clinic("PT Klinik Lain", c);
    expect(await why(c.as(fo2, (db) => handOverCosmetic(db, key(), d)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(other.as(other.FO, (db) => handOverCosmetic(db, key(), d)))).toMatch(/^ERR_NOT_FOUND/);
    expect((await other.as(other.FO, (db) => cosmeticList(db))).waiting).toEqual([]);
    for (const who of [bc, c.MGR, c.FH, c.PH]) expect(await why(c.as(who, (db) => handOverCosmetic(db, key(), d)))).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [bc, c.MGR]) expect(await why(c.as(who, (db) => cosmeticList(db)))).toMatch(/^ERR_FORBIDDEN/);
    await c.as(c.FH, (db) => setCosmeticHandover(db, key(), false)); // anybody responsible may switch it off
    expect(await why(c.as(c.FO, (db) => handOverCosmetic(db, key(), d)))).toBe("ERR_FORBIDDEN:pharmacist_hands_over");
    await c.as(c.PH, (db) => setCosmeticHandover(db, key(), true));
  });
});

describe("a branch without a pharmacist (P18)", () => {
  it("its responsible person names cosmetics and devices and switches the hand-over on; never a medicine", async () => {
    const x = await clinic("PT Tanpa Apoteker", c, { pharmacist: false });
    const soap = await x.product("Sabun Wajah", 40_000, "NA18210100009");
    const pill = await x.product("Tablet Keras", 40_000, "DKL9812345678A9");
    const set = (p: Product, group: "cosmetic" | "device" | "prescription" | "otc") => why(x.as(x.FH, (db) => setProfile(db, key(), p.stock, { group })));
    expect((await x.as(x.FH, (db) => listProfiles(db))).branches).toMatchObject([{ pharmacist: false, sipa: false, cosmetics: false }]);
    expect(await set(soap, "otc")).toBe("ERR_FORBIDDEN:pharmacist_decides");
    expect(await set(pill, "cosmetic")).toBe("ERR_FORBIDDEN:pharmacist_decides");
    expect(await set(soap, "cosmetic")).toBe("ok");
    await x.as(x.FH, (db) => setCosmeticHandover(db, key(), true));
    const ph = await x.person("pharmacist");
    expect(await set(soap, "device")).toBe("ERR_FORBIDDEN:pharmacist_decides");
    expect(ph.role).toBe("pharmacist");
  });
});

describe("from the clinic's own start date (P3, P4, P20)", () => {
  it("before it a missing SIPA is only said; obat bebas terbatas is sold at the counter", async () => {
    const ph = await c.person("pharmacist");
    expect((await c.as(c.PH, (db) => rulesOpen(db)))).toMatchObject({ started: false });
    await mark(lotion, "otc");
    const d = await paid(lotion, 30_000);
    expect(await c.as(ph, (db) => getDispensing(db, d))).toMatchObject({ sipa: "own", sipa_stops: false, class: "bebas_terbatas" });
    expect((await c.as(c.PH, (db) => getDispensing(db, d))).sipa).toBeNull();
    await c.as(ph, (db) => prepareDispensing(db, key(), d));
    await c.as(ph, (db) => handOver(db, key(), d, { checks: ALL }));
  });
  it("after it: no SIPA, an expired one and one of another branch are refused; obat bebas terbatas needs a prescription, supplements do not", async () => {
    const before = await paid(lotion, 30_000);
    await mark(balm, "otc");
    const [none, gone, away] = [await c.person("pharmacist"), await c.person("pharmacist"), await c.person("pharmacist")];
    await c.sipa(gone, c.t.b1, "2024-12-31"); await c.sipa(away, c.t.b2);
    await c.as(c.PH, (db) => setPharmacyRules(db, key(), c.today()));
    expect((await c.as(c.FH, (db) => rulesOpen(db)))).toMatchObject({ started: true });
    expect([(await counter()).includes(lotion.item), (await counter()).includes(vitamin.item)]).toEqual([false, true]);
    expect(await why(sell(lotion))).toBe(EDGE);
    const d = await paid(vitamin, 45_000);
    await c.as(c.PH, (db) => prepareDispensing(db, key(), d));
    await c.as(c.PH, (db) => setSupplyDays(db, key(), d, 10));
    for (const who of [none, gone, away]) expect(await why(c.as(who, (db) => handOver(db, key(), d, { checks: ALL })))).toBe("ERR_FORBIDDEN:sipa_missing");
    await c.as(c.PH, (db) => handOver(db, key(), d, { checks: ALL }));
    // sold before the date: it still leaves the clinic
    expect((await c.as(c.PH, (db) => getDispensing(db, before))).blocker).toBeNull();
    await c.q(`alter table staff_credentials disable trigger user`);
    await c.q(`update staff_credentials set expires_on = '2025-01-01' where kind = 'sipa' and staff_id = $1`, [c.PH.staffId]);
    await c.q(`alter table staff_credentials enable trigger user`);
    await c.as(c.PH, (db) => prepareDispensing(db, key(), before));
    expect(await why(c.as(c.PH, (db) => handOver(db, key(), before, { checks: ALL })))).toBe("ERR_FORBIDDEN:no_pharmacist_here");
  });
});
