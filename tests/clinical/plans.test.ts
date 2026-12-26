// CF-4 (0499): a plan until it is done. One reader for doctor, BC and front office; the doctor's weeks and expected result; Pikir Dulu and Jangan Ditawari Lagi;
// a due stage without an appointment becomes a follow-up. Prices are the branch catalogue's, and the front office reads no clinical text.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notePlanChoice, patientPlans, setGoals, setPlanDetails } from "../../src/modules/clinical/plans/plans";
import { chosenTotal, nextStep, planText, planTotal, plusDays, tooClose } from "../../src/modules/clinical/plans/words";
import { closePlan } from "../../src/modules/clinical/exam/exam";
import { openIntake, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake";
import { key, type P, roomWorld, why, type World } from "../treatment/room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 180_000);
afterAll(async () => { await w?.close(); });

const plans = (p: P, pid: string) => w.as(p, (db) => patientPlans(db, pid));
const scan = (today: string) => w.h.admin.query(`select followup_scan_tenant($1, $2::date)`, [w.A.tenantId, today]);
const followups = async (plan: string) => (await w.h.admin.query(`select step, due_on::text, state, outcome, role_queue from followups where source_id = $1 order by created_at, step`, [plan])).rows;
const today = async () => (await w.h.admin.query(`select (now() at time zone 'Asia/Jakarta')::date::text as d`)).rows[0].d as string;

describe("the plan until it is done", () => {
  it("a hesitating patient: talk, sheet, Pikir Dulu, one follow-up on the day, and a later day replaces it", async () => {
    const r = await w.ready([{ version: w.facial, qty: 3, note: "Catatan dokter rahasia" }, { version: w.laser, stage: 2 }], { bill: false });
    const d = await plans(w.BC, r.pid);
    const [p] = d.plans;
    expect(planTotal(p)).toBe(4 * 500_000);
    expect(nextStep(p)).toMatchObject({ stage: 1, day: null });
    const text = planText({ clinic: d.clinic, branch: d.branch, patient: d.patient.name }, d.plans, plusDays(d.today, 7));
    expect(text).toContain("Facial Dasar, 3 kali: Rp1.500.000");
    expect(text).toContain("Total yang belum dibayar: Rp2.000.000");
    expect(text).toContain("Boleh dipikir dulu");
    expect(text).not.toMatch(/Kondisi uji|rahasia/);

    const k = key();
    const first = await w.as(w.BC, (db) => notePlanChoice(db, k, r.pid, r.planId, { kind: "think", until_on: plusDays(d.today, 5) }));
    const again = await w.as(w.BC, (db) => notePlanChoice(db, k, r.pid, r.planId, { kind: "think", until_on: plusDays(d.today, 5) }));
    expect([again.replayed, again.result]).toEqual([true, first.result]);
    expect(await followups(r.planId)).toMatchObject([{ due_on: plusDays(d.today, 5), state: "open", role_queue: "bc" }]);
    expect((await plans(w.FO, r.pid)).plans[0].extra.think_until).toBe(plusDays(d.today, 5));
    await w.as(w.FO, (db) => notePlanChoice(db, key(), r.pid, r.planId, { kind: "think", until_on: plusDays(d.today, 9) }));
    expect((await followups(r.planId)).map((f) => [f.due_on, f.state])).toEqual([[plusDays(d.today, 5), "dismissed"], [plusDays(d.today, 9), "open"]]);
    await w.closeVisit(r.visit);
    await scan(plusDays(d.today, 30)); // the general "belum dipilih" does not come on top of the day the patient chose
    expect(await followups(r.planId)).toHaveLength(2);
    // the second visit shows the same plan at the same price
    expect(planTotal((await plans(w.DOC, r.pid)).plans[0])).toBe(2_000_000);
  });

  it("a plan the doctor closed takes no more answers of the patient", async () => {
    const r = await w.ready([w.facial], { bill: false, sign: false });
    await w.as(w.DOC, (db) => closePlan(db, key(), r.examId, r.planId, "stopped"));
    expect(await why(w.as(w.BC, (db) => notePlanChoice(db, key(), r.pid, r.planId, { kind: "silent", plan_item_id: r.items[0] })))).toBe("ERR_VERSION_CONFLICT:plan_closed");
    expect(await followups(r.planId)).toEqual([]);
  });

  it("the front office reads no condition, note, dose, hope or expected result; other roles, branches and clinics read nothing", async () => {
    const r = await w.ready([{ version: w.toxin, dose_micro: 4_000_000, dose_unit: "unit", note: "Catatan dokter" }], { sign: false });
    await w.as(w.DOC, (db) => setPlanDetails(db, key(), r.examId, r.planId, { expected_result: "Garis dahi lebih halus", stage_weeks: { 1: 0 } }));
    const doc = (await plans(w.DOC, r.pid)).plans[0];
    expect([doc.condition, doc.items[0].note, doc.extra.expected_result]).toEqual(["Kondisi uji", "Catatan dokter", "Garis dahi lebih halus"]);
    expect((await plans(w.BC, r.pid)).plans[0].extra.expected_result).toBe("Garis dahi lebih halus");
    expect(JSON.stringify(await plans(w.FO, r.pid))).not.toMatch(/Kondisi uji|Catatan dokter|dose_|lebih halus/);
    for (const p of [w.NUR, w.PH, w.OWN]) expect(await why(plans(p, r.pid))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(plans(w.DOC2, r.pid))).toMatch(/^ERR_NOT_FOUND/); // never seen at that branch
    expect(await why(plans(w.BDOC, r.pid))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.BDOC, (db) => notePlanChoice(db, key(), r.pid, r.planId, { kind: "silent", plan_item_id: r.items[0] })))).toMatch(/^ERR_NOT_FOUND/);
  });

  it("weeks: only the doctor's own draft, in order, and newest version counts", async () => {
    const r = await w.ready([w.facial, { version: w.facial2, stage: 2 }], { sign: false });
    const set = (p: P, stage_weeks: Record<string, number>) => w.as(p, (db) => setPlanDetails(db, key(), r.examId, r.planId, { stage_weeks }));
    expect(await why(set(w.BC, { 1: 0 }))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(set(w.DOC, { 1: 6, 2: 4 }))).toBe("ERR_INVALID_INPUT:stage_order");
    expect(await why(set(w.DOC, { 1: 200 }))).toBe("ERR_INVALID_INPUT:stage_weeks");
    await set(w.DOC, { 2: 3 });
    await set(w.DOC, { 2: 4 });
    expect((await plans(w.DOC, r.pid)).plans[0].extra.stage_weeks).toEqual({ 2: 4 });
    expect((await w.h.admin.query(`select count(*)::int n from plan_details where plan_id = $1`, [r.planId])).rows[0].n).toBe(2);
    await expect(w.h.admin.query(`delete from plan_details where plan_id = $1`, [r.planId])).rejects.toThrow();
    await w.as(w.DOC, (db) => closePlan(db, key(), r.examId, r.planId, "stopped"));
    expect(await why(w.as(w.BC, (db) => notePlanChoice(db, key(), r.pid, r.planId, { kind: "silent", plan_item_id: r.items[0] })))).toBe("ERR_VERSION_CONFLICT:plan_closed"); // nothing is chosen in a stopped plan
  });

  it("a due stage without an appointment becomes one follow-up; not before its day, not while an appointment stands, not when silenced", async () => {
    const r = await w.ready([w.facial, { version: w.facial2, stage: 2 }], { sign: false });
    await w.as(w.DOC, (db) => setPlanDetails(db, key(), r.examId, r.planId, { stage_weeks: { 2: 4 } }));
    const now = await today();
    await w.closeVisit(r.visit);
    await scan(plusDays(now, 28));
    expect((await followups(r.planId)).filter((f) => f.step.startsWith("stage_"))).toEqual([]); // nothing given yet: the plan was never begun

    const g = await w.ready([w.facial, { version: w.facial2, stage: 2 }], { sign: false });
    await w.as(w.DOC, (db) => setPlanDetails(db, key(), g.examId, g.planId, { stage_weeks: { 2: 4 } }));
    await finishSigned(g);
    await w.closeVisit(g.visit);
    await scan(plusDays(now, 27));
    const stage = async () => (await followups(g.planId)).filter((f) => f.step.startsWith("stage_"));
    expect(await stage()).toEqual([]);
    await w.as(w.BC, (db) => notePlanChoice(db, key(), g.pid, g.planId, { kind: "silent", plan_item_id: g.items[1] }));
    await scan(plusDays(now, 28));
    expect(await stage()).toEqual([]);
    expect(nextStep((await plans(w.BC, g.pid)).plans[0])).toBeNull();
    expect(await why(w.as(w.BC, (db) => notePlanChoice(db, key(), g.pid, g.planId, { kind: "silent", plan_item_id: g.items[1] })))).toBe("ERR_VERSION_CONFLICT:choice_same");
    await w.as(w.BC, (db) => notePlanChoice(db, key(), g.pid, g.planId, { kind: "offer", plan_item_id: g.items[1] }));
    await scan(plusDays(now, 28));
    await scan(plusDays(now, 29));
    expect(await stage()).toMatchObject([{ step: "stage_2", due_on: plusDays(now, 28), state: "open", role_queue: "bc" }]);
  });

  it("what the patient hopes for goes with the draft of the BC, and stays readable at the next visit", async () => {
    const pid = await w.patient();
    const visit = (await w.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.A.tenantId, w.A.b1, pid, w.FO.staffId])).rows[0].id as string;
    const now = await today();
    const { intakeId } = await w.as(w.BC, (db) => openIntake(db, key(), visit));
    const goals = { hope: "Bekas jerawat lebih samar", event_name: "Pernikahan", event_on: plusDays(now, 40), budget_month: 750_000 };
    expect(await why(w.as(w.BC, (db) => setGoals(db, intakeId, { event_name: "Pernikahan" })))).toBe("ERR_INVALID_INPUT:event_on");
    expect(await why(w.as(w.BC, (db) => setGoals(db, intakeId, { event_on: plusDays(now, -1) })))).toBe("ERR_INVALID_INPUT:event_on");
    expect(await why(w.as(w.DOC, (db) => setGoals(db, intakeId, goals)))).toMatch(/^ERR_FORBIDDEN/);
    await w.as(w.BC, async (db) => { await saveIntake(db, key(), intakeId, { complaint: "Bekas jerawat", facts: [], observation: { chips: [], note: null } } as never); await setGoals(db, intakeId, goals); });
    expect((await plans(w.DOC, pid)).goals).toBeNull(); // still the BC's draft
    await w.as(w.BC, (db) => sendIntake(db, key(), intakeId));
    expect((await plans(w.DOC, pid)).goals).toMatchObject(goals);
    expect((await plans(w.FO, pid)).goals).toBeNull();
    expect(await why(w.as(w.BC, (db) => setGoals(db, intakeId, {})))).toMatch(/^ERR_VERSION_CONFLICT/);
  });
});

async function finishSigned(g: Awaited<ReturnType<World["ready"]>>) {
  // the first stage was given: the execution counts, written as the room writes it at the end
  const { signRecord } = await import("../../src/modules/clinical/records/records");
  const { captureConsent, consentText } = await import("../../src/modules/clinical/consent/consent");
  const { billAndPay } = await import("../support/bill");
  const { png } = await import("../support/png");
  const { STEP } = await import("../treatment/room-world");
  await w.as(w.DOC, (db) => signRecord(db, key(), g.examId, STEP));
  const t = await w.as(w.DOC, (db) => consentText(db, g.visit, g.planId));
  await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: g.visit, planId: g.planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  await billAndPay(w.h.admin, (fn) => w.as(w.FO, fn), g.visit, [g.items[0]]);
  await w.finish(w.DOC, await w.start(w.DOC, g.visit, g.items[0]));
}

describe("words and sums", () => {
  const item = (id: string, stage: number, item_id = id) => ({ id, stage, item_id, version_id: id, name: `Item ${id}`, kind: "service", qty: 1, unit_price: 100_000, line_total: 100_000 });
  const plan = (extra: object, items = [item("a", 1, "x"), item("b", 2, "x")]) => ({ id: "p", title: "Rencana", state: "active", created_at: "", items, extra: { from: "2027-01-01", branch: "R1", ...extra } }) as never;
  it("says when a stage falls before the least number of days, or in the two weeks before the event", () => {
    expect(tooClose(plan({ stage_weeks: { 1: 0, 2: 2 }, min_days: { b: 21 } }))).toEqual(["Tahap 2: Item b hanya 14 hari setelah tahap 1. Jarak paling singkat 21 hari."]);
    expect(tooClose(plan({ stage_weeks: { 1: 0, 2: 4 }, min_days: { b: 21 } }), { said_on: "2027-01-01", event_on: "2027-02-01", event_name: "Pernikahan" })).toEqual(["Tahap 2 mulai 3 hari sebelum Pernikahan (1 Februari 2027). Kulit mungkin belum pulih."]);
    expect(tooClose(plan({}))).toEqual([]);
  });
  it("the sheet for the chat says how much of a line its price is for", () => {
    const part = (rest: number) => planText({ clinic: "K", branch: "C", patient: "P" }, [plan({}, [{ ...item("a", 1), qty: 3, state: { done: 0, paid: 1, chosen: 0, rest, ready: false, sessions: 0 } } as never])], null);
    expect(part(2)).toContain("Item a, 3 kali, sisa 2 kali: Rp200.000");
    expect(part(3)).toContain("Item a, 3 kali: Rp300.000");
    expect(part(0)).toContain("Item a, 3 kali: sudah dibayar");
  });
  it("no total that is too low: a missing price or an unreadable quantity gives none", () => {
    expect(planTotal(plan({}, [item("a", 1), { ...item("b", 1), unit_price: null as never }]))).toBeNull();
    const f = (o: Record<string, string>, ids: string[]) => { const d = new FormData(); ids.forEach((i) => d.append("item", i)); Object.entries(o).forEach(([k, v]) => d.set(k, v)); return d; };
    const rows = [{ id: "a", qty: 1, unit_price: 100_000 }, { id: "b", qty: 2, unit_price: 0 }, { id: "c", qty: 1, unit_price: null }];
    expect(chosenTotal(rows, f({}, []))).toBeNull();
    expect(chosenTotal(rows, f({ qty_a: "3" }, ["a", "b"]))).toEqual({ n: 2, total: 300_000, covered: 0 });
    expect(chosenTotal(rows, f({}, ["a", "c"]))).toEqual({ n: 2, total: null, covered: 0 });
    expect(chosenTotal(rows, f({ qty_a: "x" }, ["a"]))).toEqual({ n: 1, total: null, covered: 0 });
    // a session set aside already pays the first line: the one still free pays the second
    const two = [{ id: "a", item_id: "x", qty: 1, unit_price: 0, full_price: 500_000, free: 1 }, { id: "b", item_id: "x", qty: 1, unit_price: 500_000, full_price: 500_000, free: 1 }];
    expect(chosenTotal(two, f({}, ["a", "b"]))).toEqual({ n: 2, total: 0, covered: 1_000_000 });
  });
});
