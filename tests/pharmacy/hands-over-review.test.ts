// Outside review of 0328 (REVIEW-q-pharma): who hands over medicine without a group, an answer about allergies that changed, and
// what the responsible person of a branch without a pharmacist may name in a clinic that has one elsewhere. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { listProfiles, type ProfileInput, setPharmacyRules, setProfile } from "../../src/modules/inventory/groups";
import { saveItem } from "../../src/modules/inventory/stock";
import { cosmeticList, handOverCosmetic, setCosmeticHandover } from "../../src/modules/pharmacy/cosmetics";
import { getDispensing, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { clinic, type Clinic, key, type Person, type Product, why } from "./clinic";

let c: Clinic;
const ALL = { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true };
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  c = await clinic("PT Tinjauan Serah");
  await c.sipa(c.PH, c.t.b1);
}, 300_000);
afterAll(async () => { setKekRingForTests(undefined); await c?.close(); });

const mark = (p: Product, i: ProfileInput, who = c.PH) => c.as(who, (db) => setProfile(db, key(), p.stock, i));
async function paid(p: Product, price: number, pid: string | null = null) {
  const { invoiceId } = await c.as(c.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, counter: true }));
  const b = await c.as(c.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: p.item, quantity: 1 }]));
  await c.as(c.FO, (db) => receivePayment(db, key(), b.invoice_id, [{ method: "cash", amount: price, cashTendered: price }]));
  return (await c.q(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [b.invoice_id]))[0].id as string;
}

describe("an answer about allergies that changed", () => {
  const says = async (v: string, pid: string, value: string, ago: number) => (await c.q(
    `insert into intake_facts (tenant_id, branch_id, visit_id, patient_id, kind, value, provenance, author_id, author_role, created_at)
     values ($1, $2, $3, $4, 'allergy', $5, 'staff_reported', $6, 'doctor', now() - make_interval(days => $7)) returning id`, [c.t.tenantId, c.t.b1, v, pid, value, c.DOC.staffId, ago]))[0].id as string;
  it("the newest answer counts, and a doctor's correction counts as the answer", async () => {
    const sun = await c.product("Tabir Surya Tinjau", 60_000, "NA18210100011");
    await mark(sun, { group: "cosmetic" });
    await c.as(c.PH, (db) => setCosmeticHandover(db, key(), true));
    const state = async (id: string) => (await c.as(c.FO, (db) => cosmeticList(db))).waiting.find((r) => r.id === id)?.allergy;
    const a = await c.visit("Pasien Lupa");
    await says(a.v, a.pid, "Tidak ada alergi", 9);
    const first = await paid(sun, 60_000, a.pid);
    expect(await state(first)).toBe("none");
    await says(a.v, a.pid, "Tidak tahu", 1);
    expect(await state(first)).toBe("unknown");
    expect(await why(c.as(c.FO, (db) => handOverCosmetic(db, key(), first)))).toBe("ERR_FORBIDDEN:allergy_to_clinician");
    await says(a.v, a.pid, "Tidak ada alergi", 0);
    expect(await state(first)).toBe("none");
    await c.as(c.FO, (db) => handOverCosmetic(db, key(), first));

    const b = await c.visit("Pasien Dikoreksi");
    const fact = await says(b.v, b.pid, "Paraben", 1);
    await c.q(`insert into intake_verifications (tenant_id, branch_id, examination_id, fact_id, decision, corrected_value, verified_by) values ($1, $2, $3, $4, 'corrected', 'Tidak tahu', $5)`, [c.t.tenantId, c.t.b1, b.exam, fact, c.DOC.staffId]);
    const second = await paid(sun, 60_000, b.pid);
    expect(await state(second)).toBe("unknown");
    expect(await why(c.as(c.FO, (db) => handOverCosmetic(db, key(), second)))).toBe("ERR_FORBIDDEN:allergy_to_clinician");
  });
});

describe("the responsible person of a branch without a pharmacist, in a clinic that has one elsewhere", () => {
  it("names what nobody named; never what the pharmacist named, nor a vial, a toxin or an injected device", async () => {
    const fh2: Person = await c.person("facility_head", c.t.b2);
    const soap = await c.product("Sabun Tinjau", 40_000, "NA18210100012");
    const mask = await c.product("Masker Tinjau", 40_000, "NA18210100013");
    const needle = await c.product("Jarum Tinjau", 40_000, "AKL21102112345");
    const vial = await c.product("Vial Tanpa Nomor", 40_000, undefined, true);
    await c.as(c.PH, (db) => saveItem(db, key(), vial.stock, { unit: "ml", storage: "dingin", highValue: false, active: true, vialSize: "10", openedUseHours: 4 }));
    await mark(soap, { group: "cosmetic", maker: "PT Uji" });
    await mark(needle, { group: "device", injectable: true });
    const names = Object.fromEntries((await c.as(fh2, (db) => listProfiles(db))).rows.map((r) => [r.name, r.head_names]));
    expect(names).toMatchObject({ "Sabun Tinjau": false, "Masker Tinjau": true, "Jarum Tinjau": false, "Vial Tanpa Nomor": false });
    expect(await why(mark(soap, { group: "cosmetic" }, fh2))).toBe("ERR_FORBIDDEN:pharmacist_decides");
    expect(await why(mark(needle, { group: "device" }, fh2))).toBe("ERR_FORBIDDEN:pharmacist_decides");
    expect(await why(mark(vial, { group: "device", noPackNumber: true }, fh2))).toBe("ERR_FORBIDDEN:pharmacist_decides");
    expect(await why(mark(mask, { group: "cosmetic" }, fh2))).toBe("ok");
    expect(await why(mark(mask, { group: "cosmetic", maker: "PT Uji" }, fh2))).toBe("ok"); // the own choice may be corrected
    expect(await why(mark(mask, { group: "cosmetic" }, c.FH))).toBe("ERR_FORBIDDEN:pharmacist_decides");
  });
});

describe("medicine that waits", () => {
  it("without a group still needs the SIPA after the start date", async () => {
    const loose = await c.product("Tablet Bebas Terbatas", 30_000, "DTL9812345678C1");
    const x = await paid(loose, 30_000);
    const none = await c.person("pharmacist");
    await c.as(c.PH, (db) => prepareDispensing(db, key(), x));
    await c.as(c.PH, (db) => setPharmacyRules(db, key(), c.today()));
    expect((await c.as(none, (db) => getDispensing(db, x))).sipa).toBe("own");
    expect(await why(c.as(none, (db) => handOver(db, key(), x, { checks: ALL })))).toBe("ERR_FORBIDDEN:sipa_missing");
    await c.as(c.PH, (db) => handOver(db, key(), x, { checks: ALL }));
  });
});
