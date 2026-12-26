// CF-6 (0509): many points of the plan in one save, named patterns without a dose, the proposed names, the new drawings and the unit helai. Roles, another
// doctor, another clinic, a double press, a point written meanwhile. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pointRows } from "../../src/app/(app)/pemeriksaan/point-rows";
import { addPlanItem, createPlan, examSheet, openExam, setMark } from "../../src/modules/clinical/exam/exam";
import { pointPatterns, removePattern, saveMarks, savePattern, type PlanPoint } from "../../src/modules/clinical/exam/patterns";
import { signRecord } from "../../src/modules/clinical/records/records";
import { placeName } from "../../src/modules/treatment/place-name";
import { pointTotals } from "../../src/modules/treatment/point-sums";
import { savePoints, treatmentPoints } from "../../src/modules/treatment/points";
import { key, type P, roomWorld, STEP, why, type World } from "../treatment/room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 120_000);
afterAll(async () => { await w.close(); });
const draft = async (doc: P = w.DOC) => {
  const pid = await w.patient();
  const visit = (await w.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.A.tenantId, w.A.b1, pid, w.FO.staffId])).rows[0].id as string;
  return { visit, pid, exam: (await w.as(doc, (db) => openExam(db, key(), visit))).examId };
};
const twenty = (): PlanPoint[] => Array.from({ length: 20 }, (_, i) => ({ template: i < 16 ? "face_front" : i < 18 ? "neck" : "body_back", x: 300 + i * 20, y: 200, label: `Titik ${i + 1}`,
  dose_micro: i < 16 ? 2_500_000 : 1_000_000, dose_unit: i < 16 ? "unit" : "helai", ...(i < 16 ? { catalog_version_id: w.toxin } : {}) }));
const marks = async (visit: string) => (await w.as(w.DOC, (db) => examSheet(db, visit))).examination!.marks;

describe("points of the plan in one save (CF-6)", () => {
  it("saves twenty points at once, in their order, beside the other layers, and adds up per unit", async () => {
    const d = await draft();
    await w.as(w.DOC, (db) => setMark(db, key(), d.exam, { template: "face_front", layer: "keluhan", x: 500, y: 500, label: "Komedo" }));
    const k = key();
    const save = () => w.as(w.DOC, (db) => saveMarks(db, k, d.exam, [], twenty()));
    expect(await save()).toEqual({ points: 20, replayed: false });
    expect(await save()).toEqual({ points: 20, replayed: true }); // the double press
    const all = await marks(d.visit);
    expect(all).toHaveLength(21);
    const done = all.filter((m) => m.layer === "tindakan");
    expect(done.map((m) => m.label)).toEqual(twenty().map((p) => p.label));
    expect(pointTotals(done.map((m) => ({ ...m, dose_micro: m.dose_micro!, dose_unit: m.dose_unit!, item_id: m.catalog_version_id }))).map((t) => [t.unit, t.micro, t.points])).toEqual([["unit", 40_000_000, 16], ["helai", 4_000_000, 4]]);
    // the screen that showed nothing may not drop them; the one that shows them all may
    expect(await why(w.as(w.DOC, (db) => saveMarks(db, key(), d.exam, [], twenty().slice(0, 1))))).toBe("ERR_VERSION_CONFLICT:points_changed");
    await w.as(w.DOC, (db) => saveMarks(db, key(), d.exam, done.map((m) => m.id), [{ ...twenty()[0], dose_micro: 4_000_000 }]));
    expect((await marks(d.visit)).map((m) => [m.layer, m.label, m.dose_micro])).toEqual([["keluhan", "Komedo", undefined], ["tindakan", "Titik 1", 4_000_000]]);
  });
  it("saves all or nothing, and refuses other people, another clinic and a signed sheet", async () => {
    const d = await draft();
    const one = twenty()[0];
    for (const bad of [{ ...one, dose_micro: 0 }, { ...one, dose_unit: "vial" }, { ...one, template: "hand" }, { ...one, x: 1001 }, { ...one, label: " " }, { ...one, layer: "keluhan" }, { ...one, dose_micro: undefined }])
      expect(await why(w.as(w.DOC, (db) => saveMarks(db, key(), d.exam, [], [one, bad as never])))).toBe("ERR_INVALID_INPUT:point");
    expect(await why(w.as(w.DOC, (db) => saveMarks(db, key(), d.exam, [], [])))).toBe("ERR_INVALID_INPUT:points");
    expect(await why(w.as(w.DOC, (db) => saveMarks(db, key(), d.exam, [], Array.from({ length: 201 }, () => one))))).toBe("ERR_INVALID_INPUT:too_many_points");
    expect(await marks(d.visit)).toEqual([]);
    for (const p of [w.NUR, w.BC, w.FH, w.DOC2, w.BDOC]) expect(await why(w.as(p, (db) => saveMarks(db, key(), d.exam, [], [one])))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    await w.as(w.DOC, (db) => saveMarks(db, key(), d.exam, [], [one]));
    await w.as(w.DOC, (db) => signRecord(db, key(), d.exam, STEP));
    expect(await why(w.as(w.DOC, (db) => saveMarks(db, key(), d.exam, (["x"]), [one])))).toMatch(/^ERR_VERSION_CONFLICT/);
  });
  it("carries the new drawings and helai into the room and back into the record", async () => {
    const r = await w.ready([{ version: w.toxin, dose_micro: 4_000_000, dose_unit: "helai" }], { marks: [{ template: "neck", layer: "tindakan", x: 500, y: 500, label: "Leher tengah", dose_micro: 4_000_000, dose_unit: "helai" }] });
    const execution = await w.start(w.DOC, r.visit, r.items[0]);
    const room = await w.as(w.DOC, (db) => treatmentPoints(db, r.visit));
    expect(room.items[0].plan?.points[0]).toMatchObject({ template: "neck", dose_unit: "helai" });
    await w.finish(w.DOC, execution);
    await w.as(w.DOC, (db) => savePoints(db, key(), execution, [{ template: "body_back", x: 1, y: 2, label: "Punggung", dose_micro: 1_000_000, dose_unit: "helai" }], 0));
    expect((await w.as(w.DOC, (db) => treatmentPoints(db, r.visit))).items[0].done?.points).toHaveLength(1);
  });
  it("still takes a plan item with an old unit", async () => {
    const d = await draft();
    const { planId } = await w.as(w.DOC, (db) => createPlan(db, key(), d.exam, "Rencana lama", "Kondisi uji"));
    expect((await w.as(w.DOC, (db) => addPlanItem(db, key(), d.exam, planId, { stage: 1, catalog_version_id: w.laser, qty: 1, dose_micro: 1_000_000, dose_unit: "cm2" }))).itemId).toBeTruthy();
  });
});

describe("Pola titik (CF-6)", () => {
  const places = () => twenty().map(({ template, x, y, label }) => ({ template, x, y, label }));
  it("keeps names and places only, for every doctor of the clinic", async () => {
    const k = key();
    const { patternId } = await w.as(w.DOC, (db) => savePattern(db, k, "Dahi 20 titik", places()));
    expect((await w.as(w.DOC, (db) => savePattern(db, k, "Dahi 20 titik", places()))).replayed).toBe(true);
    const mine = await w.as(w.DOC, pointPatterns);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: patternId, name: "Dahi 20 titik", own: true });
    expect(JSON.stringify(mine[0].points)).not.toMatch(/dose|unit|version|item/);
    for (const extra of [{ dose_micro: 1 }, { dose_unit: "unit" }, { catalog_version_id: w.toxin }])
      expect(await why(w.as(w.DOC, (db) => savePattern(db, key(), "Pola dosis", [{ ...places()[0], ...extra } as never])))).toBe("ERR_INVALID_INPUT:pattern_points");
    expect(await why(w.as(w.DOC2, (db) => savePattern(db, key(), "dahi 20 TITIK", places())))).toBe("ERR_VERSION_CONFLICT:pattern_name_taken");
    expect(await w.as(w.DOC2, pointPatterns)).toEqual([expect.objectContaining({ id: patternId, own: false })]);
    expect(await w.as(w.BDOC, pointPatterns)).toEqual([]);
    for (const p of [w.NUR, w.BC, w.OWN]) expect(await why(w.as(p, pointPatterns))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.DOC2, w.BDOC]) expect(await why(w.as(p, (db) => removePattern(db, key(), patternId)))).toMatch(/^ERR_NOT_FOUND/);
    await w.as(w.DOC, (db) => removePattern(db, key(), patternId));
    expect(await w.as(w.DOC, pointPatterns)).toEqual([]);
    expect((await w.h.admin.query(`select count(*)::int n from point_patterns where id = $1`, [patternId])).rows[0].n).toBe(1); // the row stays
    await w.as(w.DOC2, (db) => savePattern(db, key(), "Dahi 20 titik", places())); // the name is free again
  });
});

describe("names and rows", () => {
  it("proposes a name with the side of the patient, not of the viewer", () => {
    expect([[300, 200], [700, 200], [500, 200], [500, 380], [300, 560], [500, 850]].map(([x, y]) => placeName("face_front", x, y))).toEqual(["Dahi kanan", "Dahi kiri", "Dahi tengah", "Antara alis", "Pipi kanan", "Dagu"]);
    expect([placeName("body", 440, 600), placeName("body_back", 440, 600)]).toEqual(["Paha kanan", "Paha belakang kiri"]);
    expect([placeName("neck", 350, 500), placeName("face_left", 600, 700)]).toEqual(["Leher kanan", "Rahang kiri"]);
    for (const t of ["face_front", "face_left", "face_right", "neck", "body", "body_back"]) for (let x = 0; x <= 1000; x += 100) for (let y = 0; y <= 1000; y += 100) expect(placeName(t, x, y).length).toBeGreaterThan(3);
  });
  it("names the first wrong row", () => {
    const row = { template: "neck", x: 1, y: 2, label: "Leher", dose: "2,5", unit: "helai", item: "" };
    expect(pointRows(JSON.stringify([row]))).toEqual({ points: [{ template: "neck", x: 1, y: 2, label: "Leher", dose_micro: 2_500_000, dose_unit: "helai" }] });
    expect(pointRows(JSON.stringify([row, { ...row, dose: "" }]))).toEqual({ error: expect.stringContaining("Titik 2: isi dosis") });
    expect(pointRows(JSON.stringify([{ ...row, template: "constructor" }]))).toEqual({ error: expect.stringContaining("Titik 1") });
    expect(pointRows("x")).toEqual({ error: expect.any(String) });
  });
});
