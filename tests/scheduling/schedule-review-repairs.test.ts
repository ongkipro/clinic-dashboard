// Migrations 0300 and 0317: what an outside review of appointments, holds, staff leaving, intervals, permits and reports found and was proven. Every case failed on
// the bodies before it. A late patient is made by hand (booking tomorrow 10.00, waited for at 13.00) so that the hour of the run never matters. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { lapsedHolds, recordLateMoney } from "../../src/modules/cashier/deposits/holds";
import { publish } from "../../src/modules/catalog/catalog";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole } from "../../src/modules/org/identity";
import { replaceStaff, staffOptions } from "../../src/modules/org/staff/leaving";
import { topUpBalance } from "../../src/modules/packages/packages";
import { treatmentStops } from "../../src/modules/reporting/review/review";
import { appointmentDetail, reschedule } from "../../src/modules/scheduling/appointments/appointments";
import { book } from "../../src/modules/scheduling/booking/booking";
import { setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { type IntervalRule, intervalRule, type Moment, plannedRules, setIntervalRule } from "../../src/modules/treatment/intervals";
import { correctRecordPerformer } from "../../src/modules/treatment/performer";
import { addDays, dayAt, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";
import { stepUpForTests } from "../support/step-up";
import { withinHours } from "../support/dates";

let w: PackageWorld;
let svc: { itemId: string; versionId: string };
const DP = 200_000;
const MIN = 60_000;
const at = (day: number, clock: string) => new Date(`${dayAt(day)}T${clock}:00+07:00`);
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
async function off<T>(table: string, trigger: string, fn: () => Promise<T>): Promise<T> {
  await w.h.admin.query(`alter table ${table} disable trigger ${trigger}`);
  try { return await fn(); } finally { await w.h.admin.query(`alter table ${table} enable always trigger ${trigger}`); }
}
const monday = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
async function roster(staff: P[]) {
  for (const week of new Set([0, 7].map((n) => monday(dayAt(n))))) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(week, i)).filter((d) => d >= dayAt());
    await w.as(w.OWN, (db) => setWeek(db, w.A.b1, week, staff.map((s) => s.staffId), days.flatMap((date) => staff.map((s) => ({ staffId: s.staffId, date, starts: "00:00", ends: "23:45", kind: "work" as const })))));
  }
}
const doctor = async () => { const d = await w.person(w.A, "doctor", w.A.b1); await roster([d]); return d; };
const leaves = (p: P) => q(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [p.staffId]);
const room = async (name: string) => (await q(`select id from rooms where branch_id = $1 and name = $2`, [w.A.b1, name]))[0].id as string;
type Made = { state?: "booked" | "held"; ago?: number; version?: string };
/** A booking with its reservations; the guards are off for these statements only. */
async function put(doc: P, start: Date, roomName = "Konsul 1", o: Made = {}) {
  const pid = await w.patient(w.A, w.A.b1), end = new Date(start.getTime() + 30 * MIN);
  await w.h.admin.query(`select set_config('app.tenant_id', $1, false)`, [w.A.tenantId]); // the terms trigger reads the clinic
  const id = await off("appointments", "appointments_guard", async () => (await q(
    `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until, channel, created_by, created_as, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, case when $8 = 'held' then now() - make_interval(mins => $9) end, 'phone', $10, 'fo_cashier', now() - make_interval(mins => $9 + 60)) returning id`,
    [w.A.tenantId, w.A.b1, pid, o.version ?? svc.versionId, doc.staffId, start, end, o.state ?? "booked", o.ago ?? 30, w.FO.staffId]))[0].id as string)
    .finally(() => w.h.admin.query(`select set_config('app.tenant_id', '', false)`));
  if (o.state !== "held") await reserve(id, start, doc.staffId, await room(roomName));
  return { id, pid };
}
const reserve = (id: string, start: Date, staff: string, roomId: string) => off("resource_reservations", "resource_reservations_guard", () => q(
  `insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, 'staff', $4, $6, $7), ($1, $2, $3, 'room', $5, $6, $7)`,
  [w.A.tenantId, w.A.b1, id, staff, roomId, start, new Date(start.getTime() + 30 * MIN)]));
const release = (id: string) => off("resource_reservations", "resource_reservations_guard", () => q(`update resource_reservations set active = false where appointment_id = $1`, [id]));
/** What appointment_arrive_late leaves behind: the note, and the reservations moved. */
async function late(id: string, doc: P, to: Date, roomName = "Konsul 1") {
  await release(id);
  await q(`insert into appointment_late_notes (tenant_id, branch_id, appointment_id, kind, expected_at, recorded_by, recorded_as) values ($1, $2, $3, 'expected', $4, $5, 'fo_cashier')`,
    [w.A.tenantId, w.A.b1, id, to, w.FO.staffId]);
  await reserve(id, to, doc.staffId, await room(roomName));
}
const held = async (id: string) => (await q(`select kind, resource_id r, starts_at s from resource_reservations where appointment_id = $1 and active order by kind`, [id])) as { kind: string; r: string; s: Date }[];

beforeAll(async () => {
  w = await packageWorld();
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "TJ-KONS" }, {
    name: "Layanan Tinjauan", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    resources: [{ kind: "room", code: "consultation" }], booking_dp_enabled: true, booking_dp_amount: DP,
  } as never, "Layanan baru"));
  if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
  svc = { itemId: v.itemId, versionId: v.versionId };
  await w.as(w.OWN, (db) => setHours(db, w.A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "23:45" }))));
  for (const name of ["Konsul 1", "Konsul 2", "Konsul 3"]) await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name, kind: "consultation" }));
  await w.as(w.OWN, (db) => setServices(db, w.A.b1, [svc.itemId, w.facial]));
}, 300_000);
afterAll(() => w?.close());

describe("a late patient whose performer has left", () => {
  it("the new performer is reserved, offered and judged at the time she comes now", async () => {
    const [x, y, z] = [await doctor(), await doctor(), await doctor()];
    const { id } = await put(x, at(1, "10:00"));
    await late(id, x, at(1, "13:00"));
    await put(y, at(1, "13:00"), "Konsul 2"); // busy when she comes
    await put(z, at(1, "10:00"), "Konsul 3"); // busy only at the booked time
    await leaves(x);
    const names = (await w.as(w.FO, (db) => staffOptions(db, id))).map((s) => s.id);
    expect([names.includes(y.staffId), names.includes(z.staffId)]).toEqual([false, true]);
    expect(await why(w.as(w.FO, (db) => replaceStaff(db, id, y.staffId)))).toBe("ERR_VERSION_CONFLICT:slot_taken");
    await w.as(w.FO, (db) => replaceStaff(db, id, z.staffId));
    expect((await held(id)).map((r) => [r.kind, r.s.toISOString()])).toEqual([["room", at(1, "13:00").toISOString()], ["staff", at(1, "13:00").toISOString()]]);
    expect((await held(id))[1].r).toBe(z.staffId);
  });
  it("past the booked end she still waits for a performer, and can be given one", async () => {
    const [x, y] = [await doctor(), await doctor()];
    const soon = (h: number) => new Date(Math.floor((Date.now() + h * 60 * MIN) / MIN) * MIN);
    const comes = withinHours(soon(1)); // her half hour ends within the shift
    const { id } = await put(x, soon(-2));
    await late(id, x, comes);
    await leaves(x);
    expect((await w.as(w.FO, async (db) => (await db.query(`select appointments_unstaffed($1, $2, $3) as r`, [w.A.b1, dayAt(-1), dayAt(1)])).rows[0].r)) as string[]).toContain(id);
    expect((await q(`select id from staff_work_items($1, $2, null, null) where kind = 'appointment'`, [w.A.tenantId, x.staffId])).map((r) => r.id)).toEqual([id]);
    await w.as(w.FO, (db) => replaceStaff(db, id, y.staffId));
    expect((await held(id)).map((r) => r.s.getTime())).toEqual([comes.getTime(), comes.getTime()]);
  });
  it("a slot that was given free stays free: only the performer is exchanged", async () => {
    const [x, y] = [await doctor(), await doctor()];
    const { id } = await put(x, at(1, "15:00"));
    await release(id);
    await leaves(x);
    await w.as(w.FO, (db) => replaceStaff(db, id, y.staffId));
    expect(await held(id)).toEqual([]);
    expect((await q(`select performer_staff_id p from appointments where id = $1`, [id]))[0].p).toBe(y.staffId);
  });
});

it("a released late booking names the room it last held, not the earlier one as well", async () => {
  const x = await doctor();
  const { id } = await put(x, at(2, "10:00"));
  await late(id, x, at(2, "13:00"), "Konsul 2");
  await release(id);
  expect((await w.as(w.FO, (db) => appointmentDetail(db, id))).rooms.map((r: { id: string }) => r.id)).toEqual([await room("Konsul 2")]);
  const rows = await w.as(w.FO, async (db) => (await db.query(`select appointments_window($1, $2, $2) as r`, [w.A.b1, dayAt(2)])).rows[0].r);
  const row = JSON.stringify(rows.appointments ?? rows);
  expect([row.includes(await room("Konsul 2")), row.includes(await room("Konsul 1"))]).toEqual([true, false]);
});

it("a time that was noted twice names its room once after the slot was given free", async () => {
  const x = await doctor();
  const { id } = await put(x, at(2, "15:00"));
  await late(id, x, at(2, "17:00"), "Konsul 2");
  await late(id, x, at(2, "17:00"), "Konsul 2");
  await release(id);
  const one = [await room("Konsul 2")];
  expect((await w.as(w.FO, (db) => appointmentDetail(db, id))).rooms.map((r: { id: string }) => r.id)).toEqual(one);
  const rows = await w.as(w.FO, async (db) => (await db.query(`select appointments_window($1, $2, $2) as r`, [w.A.b1, dayAt(2)])).rows[0].r);
  expect((rows.appointments as { id: string; rooms: { id: string }[] }[]).find((r) => r.id === id)!.rooms.map((r) => r.id)).toEqual(one);
  await late(id, x, at(2, "17:00"), "Konsul 3"); // the same time again, in another room
  await release(id);
  expect((await w.as(w.FO, (db) => appointmentDetail(db, id))).rooms.map((r: { id: string }) => r.id)).toEqual([await room("Konsul 3")]);
});

it("any performer at the booked time does not make the same booking again", async () => {
  const x = await doctor();
  const free = at(20, "09:00"); // a day on which only this doctor works
  await w.as(w.OWN, (db) => setWeek(db, w.A.b1, monday(dayAt(20)), [x.staffId], [{ staffId: x.staffId, date: dayAt(20), starts: "00:00", ends: "23:45", kind: "work" as const }]));
  const { id } = await put(x, free);
  expect(await why(w.as(w.FO, (db) => reschedule(db, key(), id, free, null)))).toBe("ERR_INVALID_INPUT:start");
  expect((await q(`select state, rescheduled_to from appointments where id = $1`, [id]))[0]).toEqual({ state: "booked", rescheduled_to: null });
  expect((await held(id)).length).toBe(2);
});

it("a late patient is not offered the time of her other booking", async () => {
  const x = await doctor();
  const { id, pid } = await put(x, at(1, "08:00"));
  const other = await put(w.DOC, at(1, "11:00"), "Konsul 3");
  await off("appointments", "appointments_guard", () => q(`update appointments set patient_id = $2 where id = $1`, [other.id, pid]));
  const db = w.h.admin;
  try {
    await db.query("begin");
    await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.staff_id', $2, true)`, [w.A.tenantId, w.FO.staffId]);
    const free = (await db.query(`select t from appointments ap, appointment_free_later(ap) t where ap.id = $1`, [id])).rows.map((r) => (r.t as Date).toISOString());
    expect(["10:30", "10:45", "11:15", "11:30"].map((c) => free.includes(at(1, c).toISOString()))).toEqual([true, false, false, true]);
  } finally {
    await db.query("rollback");
  }
});

it("a patient who waits for a doctor's service is named when a doctor who is also a nurse stops being a doctor", async () => {
  const x = await doctor();
  const role = await assignRole(w.h.admin, { tenantId: w.A.tenantId, staffId: x.staffId, role: "nurse" });
  await assignBranch(w.h.admin, { tenantId: w.A.tenantId, staffRoleId: role, branchId: w.A.b1 });
  const waiting = async (version: string) => {
    const { id, pid } = await put(x, new Date(Math.floor(Date.now() / MIN) * MIN - (version === svc.versionId ? 30 : 60) * MIN), "Konsul 1", { version });
    await off("appointments", "appointments_guard", () => q(`update appointments set state = 'arrived', state_changed_at = now(), state_changed_by = created_by where id = $1`, [id]));
    return (await off("visits", "visits_guard", () => q(`insert into visits (tenant_id, branch_id, patient_id, appointment_id, kind, checked_in_by) values ($1, $2, $3, $4, 'booked', $5) returning id`,
      [w.A.tenantId, w.A.b1, pid, id, w.FO.staffId])))[0].id as string;
  };
  const [consult] = [await waiting(svc.versionId), await waiting(w.facialV)]; // the facial may be done by a nurse
  const items = async (minus: string | null) => (await q(`select id from staff_work_items($1, $2, $3, null) where kind = 'waiting'`, [w.A.tenantId, x.staffId, minus])).map((r) => r.id);
  expect(await items(null)).toEqual([]);
  expect(await items("doctor")).toEqual([consult]);
  // the same for a treatment that has begun without a booking of this person
  const begun = async (version: string) => {
    const { v, items: plan } = await w.visitWith(await w.patient(w.A, w.A.b1), w.A.b1, [version]);
    await off("treatment_executions", "treatment_executions_guard", () => q(
      `insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, started_by, started_as, start_command_key) values ($1, $2, $3, $4, $5, true, $5, 'doctor', $6)`,
      [w.A.tenantId, w.A.b1, v, plan[0], x.staffId, key()]));
    return v;
  };
  const [treated] = [await begun(svc.versionId), await begun(w.facialV)];
  expect(await items(null)).toEqual([]);
  expect((await items("doctor")).sort()).toEqual([consult, treated].sort());
});

it("one patient, one appointment at a time: at the time she comes now, not the booked one", async () => {
  const [x, y] = [await doctor(), await doctor()];
  const { id, pid } = await put(x, at(3, "10:00"));
  await late(id, x, at(3, "13:00"));
  const more = (clock: string) => w.as(w.FO, (db) => book(db, key(), { branchId: w.A.b1, versionId: svc.versionId, patientId: pid, startsAt: at(3, clock), staffId: y.staffId, channel: "phone" }));
  expect(await why(more("13:00"))).toBe("ERR_VERSION_CONFLICT:patient_overlap");
  const other = (await more("16:00")).appointmentId;
  expect(await why(w.as(w.FO, (db) => reschedule(db, key(), other, at(3, "13:15"), y.staffId)))).toBe("ERR_VERSION_CONFLICT:patient_overlap");
  expect(await why(more("10:00"))).toBe("ok"); // she is not there then
});

it("the public site offers nobody for a day after the last working day", async () => {
  const x = await doctor();
  const pick = async (day: number) => (await q(`select staff_id from _public_booking_pick($1, $2, $3, $4, $5, $6)`,
    [w.A.tenantId, w.A.b1, svc.versionId, at(day, "20:00"), at(day, "20:30"), x.staffId])).map((r) => r.staff_id);
  expect(await pick(4)).toEqual([x.staffId]);
  await w.as(w.OWN, (db) => db.query(`select staff_end_membership_on($1, $2)`, [x.staffId, dayAt(3)]));
  expect([await pick(3), await pick(4)]).toEqual([[x.staffId], []]);
});

describe("late money stays on the desk's list until it is in the books (DEPOSIT-12)", () => {
  const step = async (id: string) => (await w.as(w.FO, (db) => lapsedHolds(db, w.A.b1))).find((x) => x.id === id)?.step;
  const note = (id: string, reference: string) => w.as(w.FO, (db) => recordLateMoney(db, key(), id, { amount: DP, reference, sentAt: new Date(Date.now() - 10 * MIN), outcome: "balance" }));
  it("a payment that carries the reference of another booking's note counts for that one only", async () => {
    const a = await put(w.DOC, at(4, "10:00"), "", { state: "held" }), b = await put(w.DOC, at(4, "11:00"), "", { state: "held" });
    await off("appointments", "appointments_guard", () => q(`update appointments set patient_id = $2 where id = $1`, [b.id, a.pid]));
    await note(a.id, "TRF-800001");
    await note(b.id, "TRF-800002");
    const pay = (reference: string) => w.as(w.FO, (db) => topUpBalance(db, key(), a.pid, null, { method: "transfer", amount: DP, details: { reference } } as never));
    await pay("TRF-800001");
    expect([await step(a.id), await step(b.id)]).toEqual([undefined, "receive"]);
    await pay("TRF-800002");
    expect(await step(b.id)).toBeUndefined();
  });
  it("one payment without a reference takes one of two equal notes off the list, and one payout one promised refund", async () => {
    const a = await put(w.DOC, at(6, "10:00"), "", { state: "held" }), b = await put(w.DOC, at(6, "11:00"), "", { state: "held" });
    await off("appointments", "appointments_guard", () => q(`update appointments set patient_id = $2 where id = $1`, [b.id, a.pid]));
    for (const [id, reference] of [[a.id, "TRF-800011"], [b.id, "TRF-800012"]])
      await w.as(w.FO, (db) => recordLateMoney(db, key(), id, { amount: DP, reference, sentAt: new Date(Date.now() - 10 * MIN), outcome: "refund" }));
    const steps = async () => [await step(a.id), await step(b.id)];
    const pay = () => w.as(w.FO, (db) => topUpBalance(db, key(), a.pid, null, { method: "transfer", amount: DP } as never));
    await pay();
    expect(await steps()).toEqual(["receive", "refund"]); // the newest deadline first
    await pay();
    expect(await steps()).toEqual(["refund", "refund"]);
    const out = () => w.as(w.FO, (db) => db.query(`select balance_payout_request($1, $2, null, $3::jsonb)`, [key(), a.pid, JSON.stringify({ amount: DP, cause: "patient", reason: "DP terlambat dikembalikan" })]));
    await out();
    expect(await steps()).toEqual(["refund", undefined]);
    await out();
    expect(await steps()).toEqual([undefined, undefined]);
    // a third booking whose money is not in the books yet does not bring back the two that are settled
    const c = await put(w.DOC, at(6, "12:00"), "", { state: "held", ago: 0 });
    await off("appointments", "appointments_guard", () => q(`update appointments set patient_id = $2 where id = $1`, [c.id, a.pid]));
    await w.as(w.FO, (db) => recordLateMoney(db, key(), c.id, { amount: DP, reference: "TRF-800013", sentAt: new Date(), outcome: "refund" }));
    expect([...await steps(), await step(c.id)]).toEqual([undefined, undefined, "receive"]);
    await pay();
    expect([...await steps(), await step(c.id)]).toEqual([undefined, undefined, "refund"]);
  });
  it("months later as well; a booking nobody noted money for still leaves the list", async () => {
    const DAY = 24 * 60;
    const a = await put(w.DOC, at(5, "10:00"), "", { state: "held" }), b = await put(w.DOC, at(5, "11:00"), "", { state: "held", ago: 200 * DAY });
    await note(a.id, "TRF-800003");
    await off("appointments", "appointments_guard", () => q(`update appointments set hold_until = now() - interval '200 days', created_at = now() - interval '201 days' where id = $1`, [a.id]));
    await w.h.admin.query(`alter table booking_hold_notes disable trigger booking_hold_notes_immutable`);
    await q(`update booking_hold_notes set recorded_at = now() - interval '199 days', sent_at = now() - interval '199 days' where appointment_id = $1`, [a.id]);
    await w.h.admin.query(`alter table booking_hold_notes enable always trigger booking_hold_notes_immutable`);
    expect([await step(a.id), await step(b.id)]).toEqual(["receive", undefined]);
  });
});

it("the newest confirmation of the time between treatments counts, also against one that was planned for later", async () => {
  const set = (minDays: number | null, from: string) => w.as(w.FH, async (db) => setIntervalRule(db, key(), w.laser, {
    minDays, moments: [] as Moment[], source: minDays ? "Manual alat" : null, from, seen: ((await intervalRule(db, w.laser)).rows[0] as IntervalRule | undefined)?.id ?? null }));
  const on = async (day: number) => (await q(`select min_days from interval_rule_at($1, $2, $3)`, [w.A.tenantId, w.laser, dayAt(day)]))[0]?.min_days ?? null;
  // who confirms needs a doctor's own permits (0344)
  for (const [kind, branch] of [["str", null], ["sip", w.A.b1]])
    await q(`insert into staff_credentials (tenant_id, staff_id, kind, branch_id, number, issuer, profession, valid_from, expires_on, state, recorded_by) values ($1, $2, $3, $4, $5, 'Uji', 'dokter', '2025-01-01', $6, 'pending', $7)`,
      [w.A.tenantId, w.FH.staffId, kind, branch, `KJ-${kind}`, dayAt(365), w.OWN.staffId]);
  await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where staff_id = $1`, [w.FH.staffId, w.DOC.staffId]);
  await set(14, dayAt());
  await set(42, dayAt(5));
  expect([await on(1), await on(6)]).toEqual([14, 42]); // a plan leaves today alone
  const planned = async () => { const d = await w.as(w.FH, (db) => intervalRule(db, w.laser)); return plannedRules(d.rows, d.today).map((r) => r.min_days); };
  expect(await planned()).toEqual([42]);
  await set(28, dayAt());
  expect([await on(1), await on(6)]).toEqual([28, 28]);
  expect(await planned()).toEqual([]); // the page does not announce it either
  await set(null, dayAt());
  expect(await on(6)).toBeNull();
});

describe("figures", () => {
  it("the stops per performer follow a correction of the record", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, await w.packageItem("TJ-PK", 1_200_000, [{ serviceItemId: w.facial, count: 2 }]), 1_200_000);
    const { executionId } = await w.perform(pid, pkg);
    const per = { from: dayAt(-1), to: dayAt(1), branchId: w.A.b1 };
    const of = async (p: P) => (await w.as(w.OWN, (db) => treatmentStops(db, per as never))).find((r) => r.staff_id === p.staffId)?.finished ?? 0;
    expect([await of(w.DOC), await of(w.NUR)]).toEqual([1, 0]);
    await w.as(w.DOC, (db) => correctRecordPerformer(db, key(), executionId, w.NUR.staffId, "Salah pilih pelaksana", stepUpForTests()));
    expect([await of(w.DOC), await of(w.NUR)]).toEqual([0, 1]);
  });
  it("a plan line of 2 chosen as 1 and 1 is a plan chosen in full", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v: first, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await q(`alter table plan_items disable trigger plan_items_guard`);
    await q(`update plan_items set qty = 2 where id = $1`, [items[0]]);
    await q(`alter table plan_items enable always trigger plan_items_guard`);
    const choose = async (v: string) => { // one selection per visit
      const id = (await q(`insert into selections (tenant_id, branch_id, visit_id, patient_id, guiding_bc_staff_id, command_key, confirmed_by, confirmed_as) values ($1, $2, $3, $4, $5, $6, $5, 'bc') returning id`,
        [w.A.tenantId, w.A.b1, v, pid, w.BC.staffId, key()]))[0].id;
      await q(`insert into selection_items (tenant_id, branch_id, visit_id, selection_id, kind, plan_item_id, catalog_version_id, quantity) values ($1, $2, $3, $4, 'service', $5, $6, 1)`,
        [w.A.tenantId, w.A.b1, v, id, items[0], w.facialV]);
    };
    const n = async () => (await q(`select target_plans_selected($1, $2, now() - interval '1 day', now() + interval '1 day') n`, [w.A.tenantId, w.BC.staffId]))[0].n;
    await choose(first);
    expect(await n()).toBe(0);
    await choose(await w.visit(pid, w.A.b1));
    expect(await n()).toBe(1);
  });
});

describe("notices and the start page (0317)", () => {
  it("two outside reports of one incident due on one day are both told", async () => {
    const incident = (await off("clinical_incidents", "clinical_incidents_guard", () => q(
      `insert into clinical_incidents (tenant_id, branch_id, classification, occurred_at, summary, immediate_response, reported_by, reported_as, command_key)
       values ($1, $2, 'kpc', now(), 'Kejadian sintetis', 'Ditangani', $3, 'facility_head', $4) returning id`, [w.A.tenantId, w.A.b1, w.FH.staffId, key()])))[0].id;
    const report = (channel: string) => off("clinical_incident_reports", "clinical_incident_reports_guard", () => q(
      `insert into clinical_incident_reports (tenant_id, branch_id, incident_id, channel, recipient, due_on, added_by, added_as) values ($1, $2, $3, $4, 'Penerima', $5, $6, 'facility_head')`,
      [w.A.tenantId, w.A.b1, incident, channel, dayAt(), w.FH.staffId]));
    const scan = () => w.worker.query(`select safety_reminder_scan_tenant($1, $2)`, [w.A.tenantId, dayAt()]);
    const told = async () => (await q(`select recipient_role r from notifications where type = 'incident_report_due' and subject_id = $1 order by 1`, [incident])).map((x) => x.r);
    await report("dinkes");
    await scan();
    await report("bpom_obat");
    await scan();
    await scan(); // told once
    expect(await told()).toEqual(["facility_head", "facility_head", "pharmacist"]);
  });
  it("correcting the older kit decision of the day does not put it above the newer one", async () => {
    const note = async (o: { event: string; at: string; go?: boolean; corrects?: string }) => (await off("logbook_entries", "logbook_entries_guard", () => q(
      `insert into logbook_entries (tenant_id, branch_id, kind, performed_on, command_key, recorded_by, recorded_as, recorded_at, kit_event, kit_complete, kit_sealed, kit_continue, note, corrects)
       values ($1, $2, 'emergency_kit', $3, $4, $5, 'facility_head', $6, $7, $8, $8, $9, 'Catatan', $10) returning id`,
      [w.A.tenantId, w.A.b2, dayAt(), key(), w.FH.staffId, at(0, o.at), o.event, o.event === "check" ? true : null, o.go ?? null, o.corrects ?? null])))[0].id as string;
    await note({ event: "check", at: "08:00" });
    const older = await note({ event: "decision", at: "09:00", go: false });
    await note({ event: "decision", at: "12:00", go: true });
    await note({ event: "decision", at: "14:00", go: false, corrects: older });
    expect((await q(`select safety_kit_state($1, $2, $3) s`, [w.A.tenantId, w.A.b2, dayAt()]))[0].s.decision.continue).toBe(true);
  });
  it("the permit of someone who has left is not on the facility head's start page", async () => {
    const x = await doctor();
    await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, valid_from, expires_on, state, recorded_by) values ($1, $2, 'str', 'STR-0317', 'KKI', 'dokter', '2025-01-01', $3, 'pending', $4)`,
      [w.A.tenantId, x.staffId, dayAt(20), w.OWN.staffId]);
    await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where staff_id = $1`, [x.staffId, w.FH.staffId]);
    const shown = async () => ((await w.as(w.FH, (db) => db.query(`select dashboard_home($1) r`, [w.A.b1]))).rows[0].r.credentials_expiring as { expires_on: string }[]).filter((c) => c.expires_on === dayAt(20)).length;
    expect(await shown()).toBe(1);
    await leaves(x);
    expect(await shown()).toBe(0);
  });
  it("a follow-up sent from a clinic-wide number without a branch names the day", async () => {
    const pid = await w.patient(w.A, w.A.b1), v = await w.visit(pid, w.A.b1);
    await off("visits", "visits_guard", () => q(`update visits set checked_in_at = $2, closed_at = $2, closed_by = checked_in_by where id = $1`, [v, at(-3, "10:00")]));
    const r = (await q(`select outbound_params(jsonb_populate_record(null::outbound_messages, $1)) p`, [JSON.stringify({ id: v, tenant_id: w.A.tenantId, patient_id: pid, purpose: "care_reminder", source_kind: "followup", source_id: v, command_key: "auto:uji-0317" })]))[0].p as (string | null)[];
    expect(r[2]).toMatch(new RegExp(`^${Number(dayAt(-3).slice(8))} \\S+ ${dayAt(-3).slice(0, 4)}$`));
  });
});
