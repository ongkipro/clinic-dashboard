// The doctor of a visit (0673) beside the person who has her in the treatment room (0674): two answers, neither moves the other; Hari Ini waits for whom Ruang Tindakan
// names; an arrival taken back ends the notices of both; Ruang follows the doctor a visit was given to (0676). Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handOverExam } from "../../src/modules/clinical/exam/exam";
import { type Take, takeVisit } from "../../src/modules/treatment/record";
import { roomList } from "../../src/modules/treatment/treatment";
import { setVisitDoctor } from "../../src/modules/visits/doctor";
import { cancelArrival } from "../../src/modules/visits/visits";
import { roomsBookedSoon } from "../../src/modules/visits/walk-in/walk-in";
import { visitWaits } from "../../src/modules/visits/waiting/waiting";
import { key, type P, roomWorld, type World } from "../treatment/room-world";

let w: World & { NUR3: P; DOC3: P };
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
beforeAll(async () => {
  const base = await roomWorld();
  w = { ...base, ...(await base.colleagues()) };
}, 300_000);
afterAll(async () => { await w?.close(); });

const take = (who: P, visit: string, what: Take = "take", seen: string | null = null) => w.as(who, (db) => takeVisit(db, key(), visit, what, seen, null));
const doctor = (visit: string, to: P, seen: P | null) => w.as(w.FO, (db) => setVisitDoctor(db, key(), visit, to.staffId, seen?.staffId ?? null, null));
const doctorNow = async (visit: string) => (await q(`select doctor_id from visit_doctor_now($1, $2)`, [w.A.tenantId, visit]))[0]?.doctor_id ?? null;
const holder = async (visit: string) => (await q(`select staff_id from visit_holder_now($1, $2)`, [w.A.tenantId, visit]))[0]?.staff_id ?? null;
const inRoomList = async (visit: string) => (await w.as(w.NUR, (db) => roomList(db))).visits.find((v) => v.visit_id === visit)!.holder?.id ?? null;
const waitsFor = async (visit: string) => (await w.as(w.FO, (db) => visitWaits(db, w.A.b1))).visits.find((v) => v.id === visit)!.assigned;
/** A row of visit_doctors as the desk or a doctor writes it; by hand, because the command refuses a begun examination. */
const given = (visit: string, to: P | null) => q(`insert into visit_doctors (tenant_id, branch_id, visit_id, doctor_id, how, set_by, set_as) values ($1, $2, $3, $4, $5, $6, 'fo_cashier')`, [w.A.tenantId, w.A.b1, visit, to?.staffId ?? null, to ? "desk" : "released", w.FO.staffId]);
const openNotices = async (visit: string) => (await q(`select type, recipient_staff_id as to from notifications where subject_id = $1 and settled_at is null and type in ('visit_doctor_changed', 'room_patient_changed') order by type`, [visit]));
const arrived = async () => (await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.A.tenantId, w.A.b1, await w.patient(), w.FO.staffId]))[0].id as string;

describe("the doctor of the visit and the holder in the room", () => {
  it("neither moves the other, each tells its own people, and Batalkan Kedatangan ends both notices", async () => {
    const visit = await arrived();
    await doctor(visit, w.DOC, null);
    await take(w.NUR, visit);
    expect([await doctorNow(visit), await holder(visit)]).toEqual([w.DOC.staffId, w.NUR.staffId]);
    await doctor(visit, w.DOC3, w.DOC);
    expect(await holder(visit)).toBe(w.NUR.staffId);
    await take(w.NUR3, visit, "over", w.NUR.staffId);
    expect([await doctorNow(visit), await holder(visit)]).toEqual([w.DOC3.staffId, w.NUR3.staffId]);
    const open = await openNotices(visit);
    expect(open.filter((n) => n.type === "room_patient_changed").map((n) => n.to)).toEqual([w.NUR.staffId]);
    expect(open.filter((n) => n.type === "visit_doctor_changed").map((n) => n.to)).toContain(w.DOC3.staffId);
    await w.as(w.FO, (db) => cancelArrival(db, key(), visit, "wrong_patient"));
    expect(await openNotices(visit)).toEqual([]);
  });

  it("before the first start Hari Ini waits for the person Ruang Tindakan names", async () => {
    const v = await w.ready([w.facial, w.facial2]);
    const same = async (who: string | null) => expect([await inRoomList(v.visit), await waitsFor(v.visit)]).toEqual([who, who]);
    await take(w.NUR, v.visit);
    await same(w.NUR.staffId);
    await take(w.NUR3, v.visit, "over", w.NUR.staffId);
    await same(w.NUR3.staffId);
    await take(w.NUR3, v.visit, "release");
    await same(null);
  });
});

/** The visit gets an appointment with this person, as if she had booked; a second one is joined to it. */
async function booked(visit: string, by: P, joined = false) {
  const tables = ["appointments", "visits", "visit_joined_appointments"];
  const was = await q(`select tgrelid::regclass::text as t, tgname as n, tgenabled as e from pg_trigger where not tgisinternal and tgrelid::regclass::text = any($1)`, [tables]);
  for (const t of tables) await q(`alter table ${t} disable trigger user`);
  try {
    const id = (await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, state_changed_at, state_changed_by, channel, created_by, created_as)
      select tenant_id, branch_id, patient_id, $2, $3, now() - interval '5 minutes', now() + interval '25 minutes', 'arrived', now(), $4, 'phone', $4, 'fo_cashier' from visits where id = $1 returning id`, [visit, w.facial, by.staffId, w.FO.staffId]))[0].id;
    if (joined) await q(`insert into visit_joined_appointments (tenant_id, branch_id, visit_id, appointment_id, joined_by, joined_as) select tenant_id, branch_id, id, $2, $3, 'fo_cashier' from visits where id = $1`, [visit, id, w.FO.staffId]);
    else await q(`update visits set appointment_id = $2, kind = 'booked' where id = $1`, [visit, id]);
  } finally { for (const g of was) if (g.e !== "D") await q(`alter table ${g.t} enable ${g.e === "A" ? "always " : ""}trigger ${g.n}`); }
}
const row = async (who: P, visit: string) => (await w.as(who, (db) => roomList(db))).visits.find((v) => v.visit_id === visit)!;
const inRoom = async (visit: string, ...who: P[]) => { const r = []; for (const p of who) r.push((await row(p, visit)).mine); return r; };

/** Who is expected in the room, in order: [person, given instead of booked]. */
const now = async (visit: string) => (await q(`select b.staff_id, b.assigned from visits v, visit_booked_now(v) b where v.id = $1 order by b.n`, [visit])).map((r) => [r.staff_id, r.assigned]);

describe("Ruang follows the doctor the visit was given to (0676)", () => {
  it("without an assignment nothing changes: the appointments as they are, and a walk-in names nobody", async () => {
    const visit = await arrived();
    expect(await now(visit)).toEqual([]);
    await booked(visit, w.NUR3);
    await booked(visit, w.DOC3, true);
    await booked(visit, w.DOC3, true);
    expect(await now(visit)).toEqual([[w.NUR3.staffId, false], [w.DOC3.staffId, false], [w.DOC3.staffId, false]]);
  });
  it("a walk-in has the doctor she was given to: the line and Tugas saya", async () => {
    const v = await w.ready([w.facial]);
    await given(v.visit, w.DOC);
    expect((await row(w.NUR, v.visit)).booked).toMatchObject({ id: w.DOC.staffId, assigned: true });
    expect(await inRoom(v.visit, w.DOC, w.DOC3, w.NUR)).toEqual([true, false, false]);
    const visit = await arrived();
    await doctor(visit, w.DOC3, null);
    expect(await now(visit)).toEqual([[w.DOC3.staffId, true]]);
    await given(visit, null);
    expect(await now(visit)).toEqual([]);
  });
  it("an appointment with a nurse only: she stays, and the doctor stands beside her", async () => {
    const v = await w.ready([w.facial]);
    await booked(v.visit, w.NUR3);
    await given(v.visit, w.DOC);
    expect(await now(v.visit)).toEqual([[w.NUR3.staffId, false], [w.DOC.staffId, true]]);
    expect(await inRoom(v.visit, w.NUR3, w.DOC, w.DOC3)).toEqual([true, true, false]);
  });
  it("two appointments with one doctor: both give way, and nobody stands twice", async () => {
    const visit = await arrived();
    await booked(visit, w.DOC3);
    await booked(visit, w.DOC3, true);
    await given(visit, w.DOC);
    expect(await now(visit)).toEqual([[w.DOC.staffId, true]]);
    await given(visit, null);
    expect(await now(visit)).toEqual([]);
  });
  it.each([["first", true], ["second", false]] as const)("appointments with two doctors, the visit is with the %s one: nobody gives way, the line names the doctor of the visit", async (_, first) => {
    const v = await w.ready([w.facial]); // DOC examines
    await booked(v.visit, first ? w.DOC : w.DOC3);
    await booked(v.visit, first ? w.DOC3 : w.DOC, true);
    expect(await doctorNow(v.visit)).toBe(w.DOC.staffId);
    expect((await row(w.NUR, v.visit)).booked).toMatchObject({ id: w.DOC.staffId, assigned: false });
    expect(await now(v.visit)).toEqual([[w.DOC.staffId, false], [w.DOC3.staffId, false]]);
    expect(await inRoom(v.visit, w.DOC, w.DOC3, w.NUR)).toEqual([true, true, false]);
    // the same when the desk gives the visit to that doctor; a nurse's own appointment keeps its place
    const d = await arrived();
    await booked(d, w.NUR3);
    await booked(d, first ? w.DOC : w.DOC3, true);
    await booked(d, first ? w.DOC3 : w.DOC, true);
    await given(d, w.DOC);
    expect(await now(d)).toEqual([[w.NUR3.staffId, false], [w.DOC.staffId, false], [w.DOC3.staffId, false]]);
    // given back: the first booked doctor gives way
    await given(d, null);
    expect(await now(d)).toEqual([[w.NUR3.staffId, false], [(first ? w.DOC3 : w.DOC).staffId, false]]);
  });
  it("a doctor from outside takes the place of the first booked one; the second keeps the appointment", async () => {
    const DOC4 = await w.person(w.A, "doctor"), visit = await arrived();
    await booked(visit, w.DOC);
    await booked(visit, w.DOC3, true);
    await given(visit, DOC4);
    expect(await now(visit)).toEqual([[DOC4.staffId, true], [w.DOC3.staffId, false]]);
  });
  it("an examination started by another doctor, without a row of visit_doctors: Ruang names the doctor Pemeriksaan names", async () => {
    const v = await w.ready([w.facial]); // DOC examined through exam_open
    expect(await q(`select 1 from visit_doctors where visit_id = $1`, [v.visit])).toEqual([]);
    await booked(v.visit, w.DOC3);
    expect(await doctorNow(v.visit)).toBe(w.DOC.staffId);
    expect((await row(w.NUR, v.visit)).booked).toMatchObject({ id: w.DOC.staffId, assigned: true });
    expect(await inRoom(v.visit, w.DOC, w.DOC3)).toEqual([true, false]);
  });
  it("an assigned doctor takes the place of the booked one: the line and Tugas saya; a joined nurse stays; a release leaves nobody", async () => {
    const v = await w.ready([w.facial]);
    await booked(v.visit, w.DOC3);
    await booked(v.visit, w.NUR3, true);
    await given(v.visit, w.DOC);
    expect((await row(w.NUR, v.visit)).booked).toMatchObject({ id: w.DOC.staffId, assigned: true });
    expect(await inRoom(v.visit, w.DOC, w.DOC3, w.NUR3)).toEqual([true, false, true]);
    const r = await w.ready([w.facial]);
    await booked(r.visit, w.DOC3);
    await given(r.visit, null);
    // the author of the examination speaks before the release (visit_doctor_now)
    expect((await row(w.NUR, r.visit)).booked).toMatchObject({ id: w.DOC.staffId, assigned: true });
  });
  it("a visit that was given back has no doctor in Ruang either", async () => {
    const visit = await arrived();
    await booked(visit, w.DOC3);
    expect(await now(visit)).toEqual([[w.DOC3.staffId, false]]);
    await doctor(visit, w.DOC, w.DOC3);
    expect(await now(visit)).toEqual([[w.DOC.staffId, true]]);
    await w.as(w.DOC, (db) => setVisitDoctor(db, key(), visit, null, w.DOC.staffId, null));
    expect(await now(visit)).toEqual([]);
    await doctor(visit, w.DOC3, null);
    expect(await now(visit)).toEqual([[w.DOC3.staffId, false]]);
  });
  it("an examination that was handed over counts as an assignment", async () => {
    const v = await w.ready([w.facial], { sign: false });
    await booked(v.visit, w.DOC);
    await w.as(w.DOC, (db) => handOverExam(db, key(), v.examId, w.DOC.staffId, w.DOC3.staffId, "Dipanggil ke ruang lain"));
    expect(await now(v.visit)).toEqual([[w.DOC3.staffId, true]]);
  });
});

describe("rooms booked soon", () => {
  it("reads the visit of the own branch only; the words are those of a visit that does not exist", async () => {
    const two = await w.person(w.A, "nurse"); // branch 1, and:
    await q(`insert into staff_branches (tenant_id, staff_role_id, staff_id, role, branch_id) select tenant_id, id, staff_id, role, $2 from staff_roles where staff_id = $1`, [two.staffId, w.A.b2]);
    const far = await w.ready([w.facial], { at2: true }), none = crypto.randomUUID();
    const says = (p: P, visit: string) => w.as(p, (db) => db.query(`select rooms_booked_soon($1, $2)`, [visit, far.items[0]])).then(() => "ok", (e: Error) => e.message);
    expect(await says({ ...two, branch: w.A.b2 }, far.visit)).toBe("ok"); // with branch 2 active
    for (const [who, p] of [["both branches", two], ["branch 1", w.NUR], ["another clinic", w.BNUR]] as const) {
      expect(await says(p, far.visit), who).toBe("ERR_NOT_FOUND: visit not found");
      expect(await says(p, none), who).toBe("ERR_NOT_FOUND: visit not found");
    }
    expect(await w.as(w.NUR2, (db) => roomsBookedSoon(db, far.visit, far.items[0]))).toEqual({});
  });
});
