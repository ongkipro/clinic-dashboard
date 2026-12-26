// CF-7 Rutinitas di Rumah (0512) and CW-9 Paket Resep / Pakai Resep Lalu (0516) on one synthetic clinic: who writes which line, versions, what drops out,
// "Masih dipakai?", the patient page; packages, sharing, what a package may not carry, double press, another clinic. MIG-2: synthetic data only.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { patientRoutine, saveRoutine, saveRoutineCheck, type LineInput } from "../../src/modules/clinical/routine/routine";
import { changes, linesOf, outText, routineText } from "../../src/modules/clinical/routine/words";
import { addAllergy } from "../../src/modules/clinical/exam/exam";
import { setProfile } from "../../src/modules/inventory/groups";
import { holdBatch } from "../../src/modules/inventory/stock";
import { addPrescriptionItem, createPrescription, getPrescription, signPrescription } from "../../src/modules/pharmacy/pharmacy";
import { changePreset, filledText, fillPrescription, rxPresets, savePreset } from "../../src/modules/pharmacy/presets";
import { stepUpForTests } from "../support/step-up";
import { type Clinic, clinic, day, key, type Person, type Product, why } from "./clinic";

let c: Clinic; let o: Clinic; let BC: Person; let DOC2: Person; let cream: Product; let sun: Product; let amox: Product;
let pid: string; let v1: string;
const replica = (sql: string) => c.q(`begin; set local session_replication_role = replica; ${sql}; commit`).catch(async (e) => { await c.q(`rollback`); throw e; });
/** A signed prescription at a new visit of the patient. */
async function visitOf(patient: string) {
  await c.q(`alter table visits disable trigger user; update visits set closed_at = clock_timestamp(), closed_by = '${c.FO.staffId}' where patient_id = '${patient}' and closed_at is null; alter table visits enable trigger user`);
  const v = (await c.q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [c.t.tenantId, c.t.b1, patient, c.FO.staffId]))[0].id as string;
  const { openExam } = await import("../../src/modules/clinical/exam/exam");
  await c.as(c.DOC, (db) => openExam(db, key(), v));
  return v;
}
const rxOn = async (v: string) => (await c.as(c.DOC, (db) => createPrescription(db, key(), v))).prescriptionId;
const add = (rx: string, p: Product, more: object = {}) => c.as(c.DOC, (db) => addPrescriptionItem(db, key(), rx, { catalogVersionId: p.version, quantity: "1", signa: "Tipis di wajah, malam hari", externalUse: true, ...more }));
const line = (x: Partial<LineInput>): LineInput => ({ id: randomUUID(), morning: true, evening: false, use: "Tipis di wajah", every: "daily", ...x });
const routine = (p: Person = c.DOC, patient = pid) => c.as(p, (db) => patientRoutine(db, patient));

beforeAll(async () => {
  c = await clinic("PT Rutinitas"); o = await clinic("PT Lain", c);
  BC = await c.person("bc"); DOC2 = await c.person("doctor");
  cream = await c.product("Krim Malam", 90_000); sun = await c.product("Tabir Surya", 60_000, "NA18210100021"); amox = await c.product("Gel Klindamisin", 40_000);
  await c.as(c.PH, (db) => setProfile(db, key(), sun.stock, { group: "cosmetic" }));
  const x = await c.visit("Pasien Rutinitas"); pid = x.pid; v1 = x.v;
  const rx = await rxOn(v1);
  await add(rx, cream, { supplyDays: 30, repeats: 2 }); await add(rx, sun);
  await c.as(c.DOC, (db) => signPrescription(db, key(), rx, stepUpForTests()));
  // handed over, without the desk's own steps
  await replica(`update dispensings set state = 'prepared', prepared_at = clock_timestamp(), prepared_by = '${c.PH.staffId}', prepare_key = 'uji-siap-' || id, depot_id = (select id from depots d where d.tenant_id = dispensings.tenant_id limit 1) where visit_id = '${v1}';
    insert into dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity) select d.tenant_id, d.branch_id, d.id, case d.stock_item_id when '${cream.stock}' then '${cream.batch}'::uuid else '${sun.batch}'::uuid end, 1 from dispensings d where d.visit_id = '${v1}';
    update dispensings set state = 'handed', handed_at = clock_timestamp(), handed_by = '${c.PH.staffId}', hand_key = 'uji-serah-' || id, checks = '{}'::jsonb where visit_id = '${v1}'`);
}, 300_000);
afterAll(async () => { await c?.close(); });

describe("Rutinitas di Rumah", () => {
  it("offers what was handed over with its own words, and keeps the medicine with the doctor", async () => {
    const r = await routine();
    expect(r).toMatchObject({ version: 0, lines: [], role: "doctor" });
    expect(r.sources.map((s) => [s.name, s.medicine, s.use, s.external, s.until])).toEqual([["Krim Malam", true, "Tipis di wajah, malam hari", true, day(300)], ["Tabir Surya", false, "Tipis di wajah, malam hari", true, day(300)]]);
    const med = line({ stock_item_id: cream.stock, morning: false, evening: true, stop_days: 5 });
    expect(await why(c.as(BC, (db) => saveRoutine(db, key(), pid, 0, [med])))).toBe("ERR_FORBIDDEN:medicine_doctor_only");
    const k = key();
    expect(await c.as(c.DOC, (db) => saveRoutine(db, k, pid, 0, [med]))).toEqual({ version: 1, replayed: false });
    expect((await c.as(c.DOC, (db) => saveRoutine(db, k, pid, 0, [med]))).replayed).toBe(true);
    // the BC adds a cosmetic and an own product around it, and nothing else
    const [own, block] = [line({ name: "Pelembap sendiri" }), line({ stock_item_id: sun.stock, use: "Dua jari, pagi" })];
    expect(await c.as(BC, (db) => saveRoutine(db, key(), pid, 1, [own, med, block], "Tambah tabir surya"))).toMatchObject({ version: 2 });
    for (const bad of [[own, block], [own, { ...med, use: "Tebal" }, block], [own, { ...med, every: "weekly" }, block], [own, med, block, line({ name: "Tretinoin beli sendiri", medicine: true })]])
      expect(await why(c.as(BC, (db) => saveRoutine(db, key(), pid, 2, bad)))).toBe("ERR_FORBIDDEN:medicine_doctor_only");
    expect(await why(c.as(c.DOC, (db) => saveRoutine(db, key(), pid, 1, [med])))).toBe("ERR_VERSION_CONFLICT:routine_changed");
    expect(await why(c.as(c.DOC, (db) => saveRoutine(db, key(), pid, 2, [own, med, block])))).toBe("ERR_INVALID_INPUT:routine_same");
    for (const bad of [{ ...own, morning: false }, { ...own, every: "x" }, { ...own, stop_days: 90 }, { ...own, use: "" }, { ...own, from_on: "2026-02-31" }, { ...own, name: undefined }])
      expect(await why(c.as(c.DOC, (db) => saveRoutine(db, key(), pid, 2, [bad])))).toMatch(/^ERR_INVALID_INPUT/);
    expect(await why(c.as(c.DOC, (db) => saveRoutine(db, key(), pid, 2, [{ ...own, stock_item_id: randomUUID(), name: undefined }])))).toMatch(/^ERR_NOT_FOUND/);
    const now = await routine(BC);
    expect(now.sources).toEqual([]);
    expect(linesOf(now.lines, "morning").map((l) => l.name)).toEqual(["Pelembap sendiri", "Tabir Surya"]);
    expect(linesOf(now.lines, "evening").map((l) => [l.name, l.medicine, l.stop_days])).toEqual([["Krim Malam", true, 5]]);
    expect(now.versions.map((v, i) => [v.version, v.as, v.note, changes(v.lines, now.versions[i + 1]?.lines)])).toEqual([[2, "bc", "Tambah tabir surya", "ditambah Pelembap sendiri, Tabir Surya"], [1, "doctor", null, "1 produk ditulis"]]);
    const text = routineText({ clinic: "K", branch: "C", patient: "P" }, now);
    expect(text).toContain("Hentikan 5 hari sebelum tindakan");
    expect(text).toContain("Obat luar");
    expect(text).not.toMatch(/diagnosis|asesmen/i);
  });
  it("asks at the intake whether it is still used", async () => {
    const now = await routine();
    const answers = Object.fromEntries(now.lines.map((l, i) => [l.id, i ? "yes" : "no"]));
    expect(await why(c.as(c.DOC, (db) => saveRoutineCheck(db, key(), v1, 2, answers)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(c.as(BC, (db) => saveRoutineCheck(db, key(), v1, 1, answers)))).toBe("ERR_VERSION_CONFLICT:routine_changed");
    expect(await why(c.as(BC, (db) => saveRoutineCheck(db, key(), v1, 2, { [randomUUID()]: "yes" })))).toBe("ERR_INVALID_INPUT:answers");
    expect(await why(c.as(BC, (db) => saveRoutineCheck(db, key(), v1, 2, { [now.lines[0].id]: "maybe" })))).toBe("ERR_INVALID_INPUT:answers");
    const k = key();
    await c.as(BC, (db) => saveRoutineCheck(db, k, v1, 2, answers));
    expect((await c.as(BC, (db) => saveRoutineCheck(db, k, v1, 2, answers))).replayed).toBe(true);
    expect((await routine()).checked).toMatchObject({ visit_id: v1, version: 2, answers });
  });
  it("drops a recalled or stopped product from the sheet and the patient's page, with a note for staff", async () => {
    const page = async () => (await c.q(`select routine_for_page($1, array[$2]::uuid[], current_date) as r`, [c.t.tenantId, pid]))[0].r as { name: string }[];
    expect((await page()).map((l) => l.name)).toEqual(["Pelembap sendiri", "Krim Malam", "Tabir Surya"]);
    expect(JSON.stringify(await page())).not.toMatch(/medicine|stock_item_id/);
    await c.as(c.PH, (db) => holdBatch(db, key(), cream.batch, "recalled", "Surat penarikan pemasok"));
    await replica(`update stock_items set active = false where id = '${sun.stock}'`);
    const r = await routine();
    expect(r.lines.filter((l) => l.stopped).map((l) => outText(l))).toEqual([expect.stringMatching(/^Krim Malam dikeluarkan .*ditarik/), expect.stringMatching(/^Tabir Surya dikeluarkan .*tidak dipakai lagi/)]);
    expect(linesOf(r.lines, "evening")).toEqual([]);
    expect(routineText({ clinic: "K", branch: "C", patient: "P" }, r)).not.toContain("Krim Malam");
    expect((await page()).map((l) => l.name)).toEqual(["Pelembap sendiri"]);
    // it stays in the version until somebody writes the replacement; it cannot be written anew
    const strip = r.lines.map(({ id, stock_item_id, name, morning, evening, use, every, stop_days }) => ({ id, morning, evening, use, every, ...(stock_item_id ? { stock_item_id } : { name }), ...(stop_days ? { stop_days } : {}) }));
    expect(await why(c.as(c.DOC, (db) => saveRoutine(db, key(), pid, 2, [strip[0], line({ stock_item_id: cream.stock })])))).toBe("ERR_INVALID_INPUT:product_stopped");
    expect(await c.as(c.DOC, (db) => saveRoutine(db, key(), pid, 2, [strip[0]]))).toMatchObject({ version: 3 });
    await replica(`update stock_items set active = true where id = '${sun.stock}'`);
  });
  it("is closed to other roles, another branch without the patient and another clinic", async () => {
    for (const p of [c.FO, c.PH, c.OWN]) expect(await why(routine(p))).toMatch(/^ERR_FORBIDDEN/);
    const far = await c.person("doctor", c.t.b2);
    for (const p of [far, o.DOC]) {
      expect(await why(routine(p))).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(c.as(p, (db) => saveRoutine(db, key(), pid, 3, [line({ name: "Coba" })])))).toMatch(/^ERR_NOT_FOUND/);
    }
  });
});

describe("Paket Resep and Pakai Resep Lalu", () => {
  let preset: string; let v2: string; let rx2: string;
  it("keeps the lines of an own prescription, without repeats", async () => {
    const rx = (await c.q(`select id from prescriptions where visit_id = $1`, [v1]))[0].id as string;
    const k = key();
    preset = (await c.as(c.DOC, (db) => savePreset(db, k, rx, "Jerawat ringan", false))).presetId;
    expect((await c.as(c.DOC, (db) => savePreset(db, k, rx, "Jerawat ringan", false))).replayed).toBe(true);
    expect(await why(c.as(c.DOC, (db) => savePreset(db, key(), rx, "JERAWAT ringan", false)))).toBe("ERR_VERSION_CONFLICT:preset_name_taken");
    for (const p of [DOC2, o.DOC]) expect(await why(c.as(p, (db) => savePreset(db, key(), rx, "Punya orang", false)))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [BC, c.PH, c.FO]) expect(await why(c.as(p, (db) => savePreset(db, key(), rx, "Bukan dokter", false)))).toMatch(/^ERR_FORBIDDEN/);
    const l = (await c.as(c.DOC, (db) => rxPresets(db, v1)));
    expect(l.last).toBeNull(); // the prescription of this very visit is not "last time"
    expect(l.presets).toEqual([{ id: preset, name: "Jerawat ringan", shared: false, own: true, by: expect.any(String), lines: [
      { item_id: cream.item, name: "Krim Malam", quantity: "1", signa: "Tipis di wajah, malam hari", external_use: true, supply_days: 30 },
      { item_id: sun.item, name: "Tabir Surya", quantity: "1", signa: "Tipis di wajah, malam hari", external_use: true }] }]);
  });
  it("is the maker's alone until shared", async () => {
    expect((await c.as(DOC2, (db) => rxPresets(db, v1))).presets).toEqual([]);
    expect(await why(c.as(DOC2, (db) => changePreset(db, key(), preset, "share")))).toMatch(/^ERR_NOT_FOUND/);
    await c.as(c.DOC, (db) => changePreset(db, key(), preset, "share"));
    expect((await c.as(DOC2, (db) => rxPresets(db, v1))).presets).toEqual([expect.objectContaining({ id: preset, own: false })]);
    expect(await why(c.as(o.DOC, (db) => rxPresets(db, v1)))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [BC, c.PH, c.FO, c.OWN]) expect(await why(c.as(p, (db) => rxPresets(db, v1)))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("fills the draft with today's product, line by line, once", async () => {
    v2 = await visitOf(pid); rx2 = await rxOn(v2);
    const last = (await c.as(c.DOC, (db) => rxPresets(db, v2))).last!;
    expect(last.lines).toHaveLength(2);
    const k = key();
    const got = await c.as(c.DOC, (db) => fillPrescription(db, k, rx2, { last: last.id }));
    expect(got).toEqual({ added: ["Krim Malam", "Tabir Surya"], left: [], open: 1, replayed: false });
    const repeat = await c.as(c.DOC, (db) => fillPrescription(db, k, rx2, { last: last.id }));
    expect(repeat).toEqual({ added: [], left: [], open: 1, counts: { added: 2, left: 0 }, replayed: true });
    expect(filledText(repeat)).toMatch(/^2 obat ditambahkan ke draf\. Periksa/);
    const items = (await c.as(c.DOC, (db) => getPrescription(db, rx2))).items;
    expect(items.map((i) => [i.item.name, i.repeats, i.supply_days, i.external_use])).toEqual([["Krim Malam", 0, 30, false], ["Tabir Surya", 0, null, true]]);
    expect(items.map((i) => i.use_open)).toEqual([true, false]); // 0557: answered again by the doctor; a cosmetic never
    // the package brings nothing twice
    const again = await c.as(c.DOC, (db) => fillPrescription(db, key(), rx2, { preset }));
    expect(again.left.map((x) => x.why)).toEqual(["already", "already"]);
    expect(filledText(again)).toMatch(/^Tidak ada obat yang ditambahkan\. Tidak ikut: Krim Malam \(sudah ada di draf\)/);
    for (const [p, reason] of [[DOC2, /^ERR_FORBIDDEN/], [o.DOC, /^ERR_NOT_FOUND/], [BC, /^ERR_FORBIDDEN/]] as const) expect(await why(c.as(p, (db) => fillPrescription(db, key(), rx2, { preset })))).toMatch(reason);
    expect(await why(c.as(c.DOC, (db) => fillPrescription(db, key(), rx2, { last: randomUUID() })))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("leaves out an allergy, a special item and what left the catalog, by name", async () => {
    const a = await c.visit("Pasien Alergi");
    const rx = await rxOn(a.v);
    await add(rx, amox); await add(rx, cream); await add(rx, sun);
    const all = (await c.as(c.DOC, (db) => savePreset(db, key(), rx, "Tiga obat", false))).presetId;
    const b = await c.visit("Pasien Baru");
    await c.as(c.DOC, (db) => addAllergy(db, key(), b.v, "Alergi klindamisin"));
    await replica(`insert into pharmacy_special_items (tenant_id, catalog_item_id, reason, added_by) values ('${c.t.tenantId}', '${cream.item}', 'Uji obat khusus', '${c.PH.staffId}')`);
    await c.q(`alter table catalog_versions disable trigger user; update catalog_versions set state = 'superseded' where item_id = '${sun.item}'; alter table catalog_versions enable trigger user`);
    const rxb = await rxOn(b.v);
    const got = await c.as(c.DOC, (db) => fillPrescription(db, key(), rxb, { preset: all }));
    // the record of the key holds no medicine and no reason of this patient (outside review 022 of 25 December)
    expect((await c.q(`select result from idempotency_records where command = 'prescription_fill' order by created_at desc limit 1`))[0].result).toEqual({ added: 0, left: 3, open: 0 });
    expect(got).toMatchObject({ added: [], left: [{ name: "Gel Klindamisin", why: "allergy" }, { name: "Krim Malam", why: "special_item" }, { name: "Tabir Surya", why: "not_in_catalog" }] });
    await c.as(c.DOC, (db) => changePreset(db, key(), all, "remove"));
    expect(await why(c.as(c.DOC, (db) => fillPrescription(db, key(), rxb, { preset: all })))).toMatch(/^ERR_NOT_FOUND/);
    expect((await c.q(`select count(*)::int n from rx_presets where id = $1`, [all]))[0].n).toBe(1);
  });
});
