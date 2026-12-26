// Several appointments on one arrival (0368). The second appointment of a patient who is here joins the open visit: arrived, one queue number, one
// visit; the visit's close gives its performer and room free too; its held DP goes to the patient's balance. Tidak Datang of a patient who is here is
// refused. Every command: wrong role, other branch, other clinic, double submit. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { receiveDeposit } from "../../src/modules/cashier/deposits/deposits";
import { closeVisited } from "../../src/modules/cashier/deposits/outcomes";
import { publish } from "../../src/modules/catalog/catalog";
import { addPlanItem, createPlan, examSheet, openExam } from "../../src/modules/clinical/exam/exam";
import { visitIntake } from "../../src/modules/clinical/intake/intake";
import { signRecord } from "../../src/modules/clinical/records/records";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { markNoShow } from "../../src/modules/scheduling/appointments/appointments";
import { changeSetting } from "../../src/modules/settings/settings";
import { roomList } from "../../src/modules/treatment/treatment";
import { checkIn, closeVisit, joinVisit, sameDay, today } from "../../src/modules/visits/visits";
import { forfeitTerms } from "../cashier/dp-forfeit";
import { code, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";
import { stepUpForTests } from "../support/step-up";

let w: PackageWorld;
let BFO: P; let FO2: P; let CS: P; let NUR2: P;
let versionId = ""; let facialV = "";
const DP = 200_000;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;

beforeAll(async () => {
  w = await packageWorld();
  BFO = await w.person(w.B, "fo_cashier", w.B.b1); FO2 = await w.person(w.A, "fo_cashier", w.A.b2); CS = await w.person(w.A, "central_cs"); NUR2 = await w.person(w.A, "nurse", w.A.b1);
  const service = async (c: string, category: string, dp: boolean) => {
    const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: c }, {
      name: c, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category, prep_min: 0, treatment_min: 30, buffer_min: 0,
      indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan",
      eligibility: [{ role: "doctor", mode: "performs" }, ...(category === "consultation" ? [] : [{ role: "nurse", mode: "performs" }])], resources: [{ kind: "room", code: "consultation" }], ...(dp ? { booking_dp_enabled: true, booking_dp_amount: DP } : {}),
    } as never, "Layanan baru"));
    if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
    return v;
  };
  const laser = await service("LASER-GABUNG", "consultation", true);
  const facial = await service("FACIAL-GABUNG", "facial", false);
  versionId = laser.versionId; facialV = facial.versionId;
  await w.as(w.OWN, (db) => setHours(db, w.A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "23:45" }))));
  await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Konsul", kind: "consultation" }));
  await w.as(w.OWN, (db) => setServices(db, w.A.b1, [laser.itemId, facial.itemId]));
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
  await w.as(w.OWN, forfeitTerms);
}, 300_000);
afterAll(() => w?.close());

async function guardOff<T>(fn: () => Promise<T>): Promise<T> {
  await q(`alter table appointments disable trigger appointments_guard`);
  try { return await fn(); } finally { await q(`alter table appointments enable always trigger appointments_guard`); }
}
// An appointment of this minute (today at any hour of the day), with the performer reserved, and its DP when asked.
async function appt(pid: string, o: { dp?: boolean; by?: P; version?: string; days?: number } = {}) {
  const by = o.by ?? w.DOC;
  const at = new Date(Math.floor(Date.now() / 60_000) * 60_000 + (o.days ?? 0) * 86_400_000);
  const id = await guardOff(async () => (await q(
    `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as, created_at)
     values ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '1 minute', 'booked', 'phone', $7, 'fo_cashier', now() - interval '3 days') returning id`,
    [w.A.tenantId, w.A.b1, pid, o.version ?? versionId, by.staffId, at, w.FO.staffId]))[0].id as string);
  // the staff reservations of the other tests of this minute are in the way of an exclusion constraint
  await q(`update resource_reservations set active = false where resource_id = $1 and active`, [by.staffId]);
  await q(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, 'staff', $4, $5, $5::timestamptz + interval '1 minute')`,
    [w.A.tenantId, w.A.b1, id, by.staffId, at]);
  const d = o.dp ? (await w.as(w.FO, (db) => receiveDeposit(db, key(), id, { method: "cash", cashTendered: DP }))).deposit_id : "";
  return { id, d };
}
async function two(o: Parameters<typeof appt>[1] = {}) {
  const pid = await w.patient(w.A, w.A.b1, "Pasien Dua Janji");
  const first = await appt(pid);
  const second = await appt(pid, { by: NUR2, ...o });
  const { visitId } = await w.as(w.FO, (db) => checkIn(db, key(), first.id));
  return { pid, first, second, v: visitId };
}
const state = async (id: string) => (await q(`select state from appointments where id = $1`, [id]))[0].state as string;
const active = async (id: string) => Number((await q(`select count(*) c from resource_reservations where appointment_id = $1 and active`, [id]))[0].c);

describe("Gabungkan ke kunjungan ini", () => {
  it("the second appointment joins the open visit: arrived, one visit, one queue number, and leaves the arrivals", async () => {
    const x = await two();
    expect(await why(w.as(w.FO, (db) => checkIn(db, key(), x.second.id)))).toBe("ERR_VERSION_CONFLICT:already_open"); // what it was before 0368
    const facts = await w.as(w.FO, (db) => sameDay(db, w.A.b1));
    expect(facts.joinable.find((j) => j.appointmentId === x.second.id)).toMatchObject({ visitId: x.v, open: true, deposit: false, service: "LASER-GABUNG" });
    await w.as(w.FO, (db) => joinVisit(db, key(), x.v, x.second.id));
    expect(await state(x.second.id)).toBe("arrived");
    expect(Number((await q(`select count(*) c from visits where patient_id = $1`, [x.pid]))[0].c)).toBe(1);
    expect(Number((await q(`select count(*) c from queue_tickets where visit_id = $1`, [x.v]))[0].c)).toBe(1);
    const board = await w.as(w.FO, (db) => today(db, w.A.b1));
    expect(board.arrivals.map((a) => a.id)).not.toContain(x.second.id);
    const after = await w.as(w.FO, (db) => sameDay(db, w.A.b1));
    expect([after.joinable.map((j) => j.appointmentId).includes(x.second.id), after.joined.find((j) => j.appointmentId === x.second.id)?.visitId]).toEqual([false, x.v]);
    expect((await w.as(w.FO, (db) => sameDay(db, w.A.b1, x.second.id))).joined).toHaveLength(1); // its own page
    const ev = await q(`select payload from domain_events where aggregate_id = $1 and type = 'AppointmentJoinedVisit'`, [x.second.id]);
    expect(ev.map((e) => Object.keys(e.payload).sort())).toEqual([["appointment_id", "branch_id", "patient_id", "visit_id"]]);
  });
  it("twice at the same time with one key is one join; with another key it is refused", async () => {
    const x = await two();
    const k = key();
    const [a, b] = await Promise.all([1, 2].map(() => w.as(w.FO, (db) => joinVisit(db, k, x.v, x.second.id))));
    expect([a.result, [a.replayed, b.replayed].sort()]).toEqual([b.result, [false, true]]);
    expect(await why(w.as(w.FO, (db) => joinVisit(db, key(), x.v, x.second.id)))).toBe("ERR_VERSION_CONFLICT:not_scheduled");
    expect(Number((await q(`select count(*) c from visit_joined_appointments where visit_id = $1`, [x.v]))[0].c)).toBe(1);
  });
  it("closing the visit gives the performer and the room of the joined appointment free", async () => {
    const x = await two();
    await w.as(w.FO, (db) => joinVisit(db, key(), x.v, x.second.id));
    expect(await active(x.second.id)).toBe(1);
    await w.as(w.FO, (db) => closeVisit(db, key(), x.v));
    expect([await active(x.first.id), await active(x.second.id)]).toEqual([0, 0]);
  });
  it("the performer of the joined appointment has the visit under Tugas saya; a facial joined by a laser asks the full questions", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Facial Laser");
    const first = await appt(pid, { version: facialV });
    const second = await appt(pid, { by: NUR2 });
    const { visitId } = await w.as(w.FO, (db) => checkIn(db, key(), first.id));
    const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), visitId)); // the room list starts with a planned service
    const { planId } = await w.as(w.DOC, (db) => createPlan(db, key(), examId, "Program", "Kondisi uji"));
    await w.as(w.DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: versionId, qty: 1 }));
    await w.as(w.DOC, (db) => signRecord(db, key(), examId, stepUpForTests()));
    const mine = async () => (await w.as(NUR2, roomList)).visits.find((v) => v.visit_id === visitId)?.mine;
    const category = async () => (await w.as(w.BC, (db) => visitIntake(db, visitId))).visit.serviceCategory;
    expect([await mine(), await category()]).toEqual([false, "facial"]);
    await w.as(w.FO, (db) => joinVisit(db, key(), visitId, second.id));
    expect([await mine(), await category()]).toEqual([true, "consultation"]);
  });
  it("the doctor's sheet knows what the joined appointment is for", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Lembar Dokter");
    const first = await appt(pid);
    const second = await appt(pid, { by: NUR2, version: facialV });
    const { visitId } = await w.as(w.FO, (db) => checkIn(db, key(), first.id));
    const joined = async () => (await w.as(w.DOC, (db) => examSheet(db, visitId))).visit.joined_categories;
    expect(await joined()).toEqual([]);
    await w.as(w.FO, (db) => joinVisit(db, key(), visitId, second.id));
    expect(await joined()).toEqual(["facial"]);
  });
  it("a held DP of the joined appointment goes to the balance once, with its own code", async () => {
    const x = await two({ dp: true });
    const k = key();
    const out = await Promise.all([1, 2].map(() => w.as(w.FO, (db) => joinVisit(db, k, x.v, x.second.id))));
    expect(out[0].result).toMatchObject({ deposit: true });
    expect(await q(`select state, decision_code, vat_recognised_amount::int vat from booking_deposits where id = $1`, [x.second.d])).toEqual([{ state: "moved_to_balance", decision_code: "joined_visit", vat: 0 }]);
    expect(await w.balance(x.pid)).toBe(DP);
  });
  it("a visit closed today takes the appointment only when care was given in it", async () => {
    const x = await two();
    await w.as(w.FO, (db) => closeVisit(db, key(), x.v));
    expect((await w.as(w.FO, (db) => sameDay(db, w.A.b1, x.second.id))).joinable).toEqual([]);
    expect(await why(w.as(w.FO, (db) => joinVisit(db, key(), x.v, x.second.id)))).toBe("ERR_VERSION_CONFLICT:other_visit");
    const y = await two({ dp: true });
    await w.as(w.DOC, (db) => openExam(db, key(), y.v));
    await q(`update visits set doctor = 'done' where id = $1`, [y.v]);
    await q(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [y.v]); // stands in for a visit whose fee was settled
    await w.as(w.FO, (db) => joinVisit(db, key(), y.v, y.second.id));
    expect([await state(y.second.id), await active(y.second.id), await w.balance(y.pid)]).toEqual(["arrived", 0, DP]);
  });
  it("refused: other roles, another branch, another clinic, another patient's visit, another day", async () => {
    const x = await two();
    const join = (p: P, v = x.v, a = x.second.id) => w.as(p, (db) => joinVisit(db, key(), v, a));
    for (const p of [CS, w.DOC, NUR2, w.BC]) expect(await code(join(p)), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(join(FO2))).toBe("ERR_NOT_FOUND"); // the other branch learns nothing about it
    expect(await code(join(BFO))).toBe("ERR_NOT_FOUND");
    expect(await code(w.as(BFO, (db) => sameDay(db, w.A.b1)))).not.toBe("ok");
    expect(await w.as(BFO, async (db) => (await db.query(`select * from visit_joined_appointments`)).rows)).toEqual([]);
    const other = await two();
    expect(await why(join(w.FO, other.v))).toBe("ERR_VERSION_CONFLICT:other_visit");
    const later = await appt(x.pid, { days: 1 });
    expect(await why(join(w.FO, x.v, later.id))).toBe("ERR_VERSION_CONFLICT:other_visit");
    expect(await state(x.second.id)).toBe("booked");
  });
  it("the link is never changed, deleted or written past the command", async () => {
    const x = await two();
    await w.as(w.FO, (db) => joinVisit(db, key(), x.v, x.second.id));
    await expect(q(`delete from visit_joined_appointments where visit_id = $1`, [x.v])).rejects.toThrow();
    await expect(q(`update visit_joined_appointments set joined_at = now() where visit_id = $1`, [x.v])).rejects.toThrow();
    await expect(q(`insert into visit_joined_appointments (tenant_id, branch_id, visit_id, appointment_id, joined_by, joined_as) values ($1, $2, $3, $4, $5, 'manager')`,
      [w.A.tenantId, w.A.b1, x.v, x.first.id, w.MGR.staffId])).rejects.toThrow();
    expect(await w.as(w.FO, (db) => db.query(`delete from visit_joined_appointments`).then(() => "ok", () => "refused"))).toBe("refused");
  });
});

describe("Tidak Datang of a patient who is here", () => {
  // an hour of today that has passed for a no-show with a DP: the appointment lasts a day, so no later start fits today (0277)
  const allDay = (id: string) => guardOff(() => q(`update appointments set starts_at = greatest(now() - interval '1 minute', date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta'), ends_at = now() + interval '1 day' where id = $1`, [id]));
  it("with a held DP it is refused while the visit is open; closed without care the ordinary rule holds", async () => {
    const x = await two({ dp: true });
    await allDay(x.second.id);
    expect(await why(w.as(w.FO, (db) => markNoShow(db, key(), x.second.id)))).toBe("ERR_VERSION_CONFLICT:patient_is_here");
    expect((await q(`select state from booking_deposits where id = $1`, [x.second.d]))[0].state).toBe("held");
    await w.as(w.FO, (db) => closeVisit(db, key(), x.v));
    expect(await why(w.as(w.FO, (db) => markNoShow(db, key(), x.second.id)))).toBe("ok");
  });
  it("the day after, a forgotten appointment can still be joined, and is offered on its page", async () => {
    const x = await two();
    await w.as(w.DOC, (db) => openExam(db, key(), x.v));
    await q(`alter table visits disable trigger user`);
    try { await q(`update visits set checked_in_at = checked_in_at - interval '1 day' where id = $1`, [x.v]); } finally { await q(`alter table visits enable trigger user`); }
    await guardOff(() => q(`update appointments set starts_at = starts_at - interval '1 day', ends_at = ends_at - interval '1 day' where id = $1`, [x.second.id]));
    expect(await why(w.as(w.FO, (db) => markNoShow(db, key(), x.second.id)))).toBe("ERR_VERSION_CONFLICT:patient_is_here");
    expect((await w.as(w.FO, (db) => sameDay(db, w.A.b1, x.second.id))).joinable).toHaveLength(1);
    await w.as(w.FO, (db) => joinVisit(db, key(), x.v, x.second.id));
    expect(await state(x.second.id)).toBe("arrived");
  });
  // the time from which it may be marked has passed
  const past = (id: string) => guardOff(() => q(`update appointments set starts_at = now() - interval '2 minutes', ends_at = now() - interval '1 minute', state = 'confirmed', state_changed_at = now(), state_changed_by = created_by where id = $1`, [id]));
  it("without a DP it is refused while the visit is open, and after care; without a visit it works as before", async () => {
    // SET-15 is off here, so an appointment may be marked from its own hour on: one that began today has passed that in the first minute after midnight too.
    const x = await two();
    await guardOff(() => q(`update appointments set starts_at = greatest(now() - interval '3 hours', date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta'), ends_at = now() where id = $1`, [x.second.id]));
    expect(await why(w.as(w.FO, (db) => markNoShow(db, key(), x.second.id)))).toBe("ERR_VERSION_CONFLICT:patient_is_here");
    await w.as(w.DOC, (db) => openExam(db, key(), x.v));
    expect(await why(w.as(w.FO, (db) => markNoShow(db, key(), x.second.id)))).toBe("ERR_VERSION_CONFLICT:patient_is_here");
    expect(await why(w.as(w.FO, (db) => closeVisited(db, key(), x.second.id, "balance")))).toBe("ok"); // the way out when it was not done
    const alone = await appt(await w.patient(w.A, w.A.b1, "Pasien Tidak Datang"));
    await past(alone.id);
    await guardOff(() => q(`update appointments set starts_at = now() - interval '3 hours', ends_at = now() where id = $1`, [alone.id]));
    expect(await why(w.as(w.FO, (db) => markNoShow(db, key(), alone.id)))).toBe("ok");
  });
});
