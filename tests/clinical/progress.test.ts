// CF-8 (0521): Perkembangan. Figures of two templates never share a line; a BC reads no figure, template or evaluation; the doctor's word about a stage is asked
// when nothing of the stage is left; one visit alone makes no line. Other branch, other clinic, other role and a repeated press.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEMPLATE_FIELDS, templateNames } from "../../src/app/(app)/pemeriksaan/labels";
import { saveExam } from "../../src/modules/clinical/exam/exam";
import { correctRecord, getRecord } from "../../src/modules/clinical/records/records";
import { addEvaluation, patientProgress, type EvaluationInput } from "../../src/modules/clinical/progress/progress";
import { between, happened, lastEvaluation, seriesOf } from "../../src/modules/clinical/progress/words";
import { key, type P, roomWorld, why, type World } from "../treatment/room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 180_000);
afterAll(async () => { await w?.close(); });
const read = (p: P, pid: string) => w.as(p, (db) => patientProgress(db, pid));
const add = (p: P, exam: string, x: EvaluationInput, k = key()) => w.as(p, (db) => addEvaluation(db, k, exam, x));
const acne = (n: number) => ({ template_key: "jerawat", template_values: { lesi_inflamasi: String(n), derajat: n > 10 ? "sedang" : "ringan" } });

describe("Perkembangan", () => {
  it("one visit: a value and no line; a second one of the same template makes the line, another template stays apart", async () => {
    const a = await w.ready([w.facial], { exam: acne(14) });
    let s = seriesOf((await read(w.DOC, a.pid)).exams!, TEMPLATE_FIELDS);
    expect(s.map((x) => [x.id, x.kind, x.points.length])).toEqual([["jerawat.lesi_inflamasi", "number", 1], ["jerawat.derajat", "word", 1]]);
    await w.closeVisit(a.visit);
    const b = await w.ready([w.facial], { pid: a.pid, exam: acne(6) });
    await w.closeVisit(b.visit);
    await w.ready([w.facial], { pid: a.pid, exam: { template_key: "kulit_umum", template_values: { sebum: "4", fitzpatrick: "IV" } } });
    s = seriesOf((await read(w.DOC, a.pid)).exams!, TEMPLATE_FIELDS);
    expect(s.map((x) => [x.id, x.points.map((q) => q.value)])).toEqual([["kulit_umum.sebum", [4]], ["jerawat.lesi_inflamasi", [14, 6]], ["jerawat.derajat", ["sedang", "ringan"]]]);
  });

  it("one examination with two templates (0612): both sets of figures are kept, each on its own line, and a correction may add a third", async () => {
    const a = await w.ready([w.facial], { exam: { template_key: "jerawat", template_values: { fitzpatrick: "IV", lesi_inflamasi: "9", area: "pipi", intensitas: "3" } } });
    const s = seriesOf((await read(w.DOC, a.pid)).exams!, TEMPLATE_FIELDS);
    expect(s.map((x) => [x.id, x.points.map((q) => q.value)])).toEqual([["jerawat.lesi_inflamasi", [9]], ["pigmentasi.intensitas", [3]]]);
    expect([templateNames("jerawat", { fitzpatrick: "IV", intensitas: "3" }), templateNames("jerawat", { fitzpatrick: "IV" }), templateNames(null, {})]).toEqual(["Jerawat, Pigmentasi", "Jerawat", ""]);
    const before = JSON.stringify((await w.h.admin.query(`select template_values from examinations where id = $1`, [a.examId])).rows[0]);
    await w.as(w.DOC, (db) => correctRecord(db, key(), a.examId, { template_values: { fitzpatrick: "IV", lesi_inflamasi: "9", area: "pipi", intensitas: "3", kerutan: "2" } }, "Penilaian penuaan tertinggal"));
    expect(JSON.stringify(await w.as(w.DOC, (db) => getRecord(db, a.examId)))).toContain('"kerutan":"2"');
    expect(before).not.toContain("kerutan");
    const b = await w.ready([w.facial], { exam: acne(3), sign: false });
    const refused = async (p: object) => expect(await why(w.as(w.DOC, (db) => saveExam(db, key(), b.examId, p)))).toMatch(/^ERR_INVALID_INPUT/);
    await refused({ template_values: { intensitas: "9" } });
    await refused({ template_values: { skor: "1" } });
    await refused({ template_key: null, template_values: { intensitas: "3" } });
  });

  it("an unsigned examination is nobody's figure yet", async () => {
    const a = await w.ready([w.facial], { exam: acne(9), sign: false });
    expect((await read(w.DOC, a.pid)).exams).toEqual([]);
    expect(seriesOf([], TEMPLATE_FIELDS)).toEqual([]);
  });

  it("the end of a stage asks for the doctor's word; the word is kept with every earlier one, and BC reads none of it", async () => {
    const a = await w.ready([{ version: w.facial, stage: 1, qty: 1 }, { version: w.facial2, stage: 2 }], { exam: acne(12) });
    expect((await read(w.DOC, a.pid)).stages).toEqual([]);
    const run = await w.start(w.DOC, a.visit, a.items[0]);
    await w.finish(w.DOC, run);
    expect((await read(w.DOC, a.pid)).stages).toMatchObject([{ plan_id: a.planId, stage: 1, finished: true, due: true }]);
    await w.closeVisit(a.visit);
    const b = await w.ready([], { pid: a.pid, sign: false });
    const word: EvaluationInput = { plan_id: a.planId, stage: 1, result: "better", next_step: "Lanjut tahap 2, jarak 4 minggu" };
    const k = key();
    const first = await add(w.DOC, b.examId, word, k);
    expect(await add(w.DOC, b.examId, word, k)).toEqual({ evaluationId: first.evaluationId, replayed: true });
    await add(w.DOC, b.examId, { ...word, result: "same", next_step: "Tunda tahap 2" });
    const p = await read(w.DOC, a.pid);
    expect(p.evaluations!.map((e) => e.result)).toEqual(["better", "same"]);
    expect(lastEvaluation(p, a.planId, 1)?.result).toBe("same");
    expect(p.stages).toMatchObject([{ stage: 1, due: false }]);
    expect((await read(w.FH, a.pid)).evaluations).toHaveLength(2);
    const bc = await read(w.BC, a.pid);
    expect(bc.treatments.map((x) => x.name)).toEqual(["Facial Dasar"]);
    expect(JSON.stringify(bc)).not.toMatch(/lesi|jerawat|template|evaluations|Tunda|stages|plan_id|better/);
    expect(happened(p, (c) => c)[0]).toMatchObject({ treatments: ["Facial Dasar"] });

    expect(await why(add(w.DOC, b.examId, { ...word, stage: 2 }))).toBe("ERR_VERSION_CONFLICT:stage_not_given");
    expect(await why(add(w.DOC, b.examId, { ...word, next_step: "x" }))).toMatch(/^ERR_INVALID_INPUT/);
    expect(await why(add(w.DOC, a.examId, word))).toMatch(/^ERR_VERSION_CONFLICT:examination_signed/);
    for (const q of [w.BC, w.NUR, w.FH]) expect(await why(add(q, b.examId, word))).toMatch(/^ERR_FORBIDDEN/);
    for (const q of [w.DOC2, w.BDOC]) expect(await why(add(q, b.examId, word))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.h.admin.query(`update plan_evaluations set result = 'better'`))).not.toBe("ok");
  });

  it("another branch reads nothing before the patient comes, everything during the visit, and its own part afterwards", async () => {
    const a = await w.ready([w.facial], { exam: acne(8) });
    await w.finish(w.DOC, await w.start(w.DOC, a.visit, a.items[0]));
    await w.closeVisit(a.visit);
    expect(await why(read(w.DOC2, a.pid))).toMatch(/^ERR_NOT_FOUND/);
    const b = await w.ready([w.facial], { pid: a.pid, at2: true, exam: acne(5) });
    const during = await read(w.DOC2, a.pid);
    expect([during.exams!.length, during.stages!.map((x) => x.plan_id)]).toEqual([2, [a.planId]]);
    await w.closeVisit(b.visit);
    const later = await read(w.DOC2, a.pid);
    expect([later.exams!.length, later.elsewhere]).toEqual([1, true]);
    expect(later.stages).toEqual([]); // the plan and its title are the other branch's (outside review 039 of 25 December)
    expect((await read(w.DOC, a.pid)).stages).toHaveLength(1);
    for (const q of [w.NUR, w.FO, w.OWN, w.PH]) expect(await why(read(q, a.pid))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(read(w.BDOC, a.pid))).toMatch(/^ERR_NOT_FOUND/);
  });

  it("between two photos: from the day of the first up to the day before the second", () => {
    const x = (on: string, name: string) => ({ id: on + name, at: on, on, name, branch: "R1" });
    const p = { treatments: [x("2026-01-01", "Laser"), x("2026-01-20", "Laser"), x("2026-02-01", "Facial")], products: [x("2026-01-02", "Sunscreen")] };
    expect(between(p, "2026-01-01", "2026-02-01")).toEqual(["Laser (2 kali)", "Sunscreen"]);
    expect(between(p, "2026-02-01", "2026-02-01")).toEqual(["Facial"]);
  });
});
