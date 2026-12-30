// FF-8 Jadwalkan Rangkaian and FF-9 Datang Bersama (0560): how many sessions may be scheduled, what is proposed over a holiday and a leave, all or none,
// the later sessions that move along; friends at the same hour who each keep an own appointment, visit and bill. Synthetic data (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publish } from "../../src/modules/catalog/catalog";
import { cancelAppointmentShown } from "../../src/modules/scheduling/appointments/appointments";
import { addClosure, setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { book, slots } from "../../src/modules/scheduling/booking/booking";
import { patientAhead } from "../../src/modules/scheduling/booking/ahead";
import { bookCourse, courseSources, proposeCourse, type Source } from "../../src/modules/scheduling/course/course";
import { type CourseStart, nearest, pickDay, weekdayOf } from "../../src/modules/scheduling/course/pick";
import { addFriend, friendTimes } from "../../src/modules/scheduling/friends/friends";
import { different, sameTime } from "../../src/modules/scheduling/friends/same";
import { addLeave, setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { companions, linkMarks, moveTogether } from "../../src/modules/scheduling/together/together";
import { reserveToday } from "../../src/modules/packages/packages";
import { checkIn, checkInFriends } from "../../src/modules/visits/visits";
import { addDays, dayAt, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";

const TZ = "Asia/Jakarta";
let w: PackageWorld; let CS: P; let five: string; let W: string; let duoV: string; let duo: string;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
const D = (k: number) => addDays(W, k); // from the Monday after next
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+07:00`);
const text = (iso: string | Date | null) => (iso ? new Intl.DateTimeFormat("en-CA", { timeZone: TZ, dateStyle: "short", timeStyle: "short", hourCycle: "h23" }).format(new Date(iso)).replace(", ", " ") : null);
const on = <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => w.as({ ...p, branch: p.branch ?? (p.role === "central_cs" ? undefined : w.A.b1) }, fn);
const sources = (pid: string, p = w.FO, branch = w.A.b1) => on(p, (db) => courseSources(db, branch, pid));
const sold = async (name: string, item = five, price = 3_000_000) => { const pid = await w.patient(w.A, w.A.b1, name); return { pid, ...(await w.sell(w.FO, pid, item, price)) }; };
const booked = (pid: string) => q(`select id, starts_at, state from appointments where patient_id = $1 and state in ('booked','confirmed','arrived') order by starts_at`, [pid]);
const save = (pid: string, s: Source, starts: { startsAt: Date; staffId: string | null }[], k = key(), p = w.FO) =>
  on(p, (db) => bookCourse(db, k, { branchId: w.A.b1, patientId: pid, kind: s.kind, sourceId: s.id, itemId: s.itemId, items: starts, channel: "phone" }));

beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs");
  five = await w.packageItem("RANGKAI", 3_000_000, [{ serviceItemId: w.facial, count: 5 }], 365);
  const all = [0, 1, 2, 3, 4, 5, 6];
  await w.as(w.OWN, (db) => setHours(db, w.A.b1, all.map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
  for (const name of ["Ruang 1", "Ruang 2"]) await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name, kind: "treatment" }));
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "PK-DUO" }, {
    name: "Layanan Ruang", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 0, treatment_min: 60, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra",
    consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }], resources: [{ kind: "room", code: "treatment" }],
  } as never, "Layanan baru"));
  if (v.approvalId) await w.as(w.FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
  duo = v.itemId; duoV = v.versionId;
  await w.as(w.OWN, (db) => setServices(db, w.A.b1, [w.facial, w.laser, duo]));
  const today = dayAt();
  W = addDays(today, 14 - ((weekdayOf(today) + 6) % 7));
  // eight weeks: the doctor every day 09-17, the nurse 09-12
  for (let k = 0; k < 8; k++) await w.as(w.OWN, (db) => setWeek(db, w.A.b1, D(7 * k), [w.DOC.staffId, w.NUR.staffId], all.flatMap((i) => [
    { staffId: w.DOC.staffId, date: D(7 * k + i), starts: "09:00", ends: "17:00", kind: "work" as const }, { staffId: w.NUR.staffId, date: D(7 * k + i), starts: "09:00", ends: "12:00", kind: "work" as const }])));
}, 300_000);
afterAll(() => w?.close());

describe("which day and hour", () => {
  const s = (day: string, min: number): CourseStart => ({ at: `${day}T${min}`, day, min, staff: ["a"] });
  it("never before the target, the wished weekday first, then a day with the hour, then any day", () => {
    const free = [s("2027-01-04", 540), s("2027-01-05", 900), s("2027-01-09", 540), s("2027-01-12", 900)]; // Mon, Tue, Sat, next Tue
    expect(pickDay(free, "2027-01-04", { hour: null, weekday: null })).toBe("2027-01-04");
    expect(pickDay(free, "2027-01-04", { hour: 900, weekday: null })).toBe("2027-01-05");
    expect(pickDay(free, "2027-01-04", { hour: 900, weekday: 6 })).toBe("2027-01-09");
    expect(pickDay(free, "2027-01-06", { hour: 600, weekday: 3 })).toBe("2027-01-09"); // no Wednesday free
    expect(pickDay(free, "2027-01-13", { hour: null, weekday: null })).toBeNull();
    expect(nearest([s("d", 540), s("d", 870), s("d", 930)], 900)!.min).toBe(870); // as near: the earlier one
  });
});

describe("what can be scheduled", () => {
  it("a package: its sessions less the appointments that stand, for the booking roles of the clinic", async () => {
    const a = await sold("Pasien Rangkai Satu");
    expect((await sources(a.pid)).sources).toMatchObject([{ kind: "package", id: a.pkg, service: "Facial Paket", left: 5, booked: 0, open: 5, offered: true, from: dayAt(), minDays: null }]);
    await on(w.FO, (db) => book(db, key(), { branchId: w.A.b1, patientId: a.pid, versionId: w.facialV, startsAt: at(D(0), "09:00"), channel: "phone" }));
    const one = await sources(a.pid, CS);
    expect(one.sources).toMatchObject([{ left: 5, booked: 1, open: 4, from: D(30) }]);
    expect(one.busy).toHaveLength(1);
    // a second package with the same service shares that appointment: nine are open, not eight
    await w.sell(w.FO, a.pid, five, 3_000_000);
    expect((await sources(a.pid)).sources.map((x) => [x.left, x.open])).toEqual([[5, 5], [5, 5]]);
    for (const p of [w.DOC, w.NUR, w.BC, w.FIN]) expect(await why(on(p, (db) => courseSources(db, w.A.b1, a.pid))), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.FO2, (db) => courseSources(db, w.A.b1, a.pid)))).toMatch(/^ERR_/);
    expect(await why(w.as(w.BOWN, (db) => courseSources(db, w.B.b1, a.pid)))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("a package that is not paid at all is not offered; one paid in part is, and says so", async () => {
    const none = await w.patient(w.A, w.A.b1, "Pasien Belum Bayar"), part = await sold("Pasien Cicilan", five, 1_000_000);
    const s = (await sources(part.pid)).sources[0];
    expect(s).toMatchObject({ open: 5, owing: true });
    const { pkg } = await w.sell(w.FO, none, five);
    expect((await sources(none)).sources).toEqual([]);
    expect(await why(save(none, { ...s, id: pkg }, [{ startsAt: at(D(0), "15:00"), staffId: null }]))).toMatch(/^ERR_NOT_FOUND/);
    expect(await booked(none)).toHaveLength(0);
  });
  it("a plan: what is not done yet, without title or condition; nothing is read at a branch the patient never came to", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Rencana");
    const { items } = await w.visitWith(pid, w.A.b1, [w.laserV]);
    await q(`alter table plan_items disable trigger plan_items_guard`);
    await q(`update plan_items set qty = 3 where id = $1`, [items[0]]);
    await q(`alter table plan_items enable always trigger plan_items_guard`);
    const r = await sources(pid);
    expect(r.sources).toMatchObject([{ kind: "plan", id: items[0], title: null, service: "Laser Paket", stage: 1, left: 3, open: 3 }]);
    expect(JSON.stringify(r)).not.toMatch(/Program Paket|Kondisi/);
    expect(await why(save(pid, r.sources[0], [0, 1, 2, 3].map((k) => ({ startsAt: at(D(k), "13:00"), staffId: null }))))).toBe("ERR_VERSION_CONFLICT:course_rest");
    await save(pid, r.sources[0], [0, 1, 2].map((k) => ({ startsAt: at(D(k), "13:00"), staffId: null })));
    expect((await sources(pid)).sources[0]).toMatchObject({ left: 3, booked: 3, open: 0 });
    expect((await sources(pid, w.FO2, w.A.b2)).sources).toEqual([]);
  });
  it("here today with a session of the package kept for it: the package has one less left, the plan still stands on this visit until it begins", async () => {
    const a = await sold("Pasien Paket dan Rencana");
    const { v: visit, items } = await w.visitWith(a.pid, w.A.b1, [w.facialV]);
    await q(`alter table plan_items disable trigger plan_items_guard`);
    await q(`update plan_items set qty = 3 where id = $1`, [items[0]]);
    await q(`alter table plan_items enable always trigger plan_items_guard`);
    for (const t of ["appointments", "visits"]) await q(`alter table ${t} disable trigger ${t}_guard`);
    try {
      const [ap] = await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, state_changed_at, state_changed_by, channel, created_by, created_as)
        values ($1, $2, $3, $4, $5, now() - interval '40 minutes', now() - interval '5 minutes', 'arrived', now(), $6, 'phone', $6, 'fo_cashier') returning id`, [w.A.tenantId, w.A.b1, a.pid, w.facialV, w.DOC.staffId, w.FO.staffId]);
      await q(`update visits set appointment_id = $2, kind = 'booked' where id = $1`, [visit, ap.id]);
    } finally {
      for (const t of ["appointments", "visits"]) await q(`alter table ${t} enable always trigger ${t}_guard`);
    }
    const read = async () => Object.fromEntries((await sources(a.pid)).sources.map((x) => [x.kind, [x.left, x.booked, x.open]]));
    expect(await read()).toEqual({ package: [5, 1, 4], plan: [3, 1, 2] });
    await on(w.FO, (db) => reserveToday(db, key(), a.pkg, visit, [w.facial]));
    expect(await read()).toEqual({ package: [4, 0, 4], plan: [3, 1, 2] });
  });
});

describe("a course of five", () => {
  it("steps over a holiday and a leave, is saved once however often it is pressed, and not beyond what is paid", async () => {
    const a = await sold("Pasien Lima");
    await w.as(w.OWN, (db) => addClosure(db, w.A.b1, { date: D(14), reason: "Libur nasional" }));
    await w.as(w.MGR, (db) => addLeave(db, { branchId: w.A.b1, staffId: w.DOC.staffId, kind: "leave", from: D(21), to: D(22), reason: "Cuti dokter" }));
    const { sources: [src], today, busy } = await sources(a.pid);
    const ask = (more: Partial<Parameters<typeof proposeCourse>[1]> = {}, staffId: string | null = w.DOC.staffId) => on(w.FO, (db) => proposeCourse(db, { branchId: w.A.b1, tz: TZ, today, first: D(0), want: { hour: 15 * 60, weekday: null }, until: src.lastDay, busy,
      sessions: Array.from({ length: 5 }, () => ({ versionId: src.versionId!, gap: 7, staffId })), ...more }));
    const five = await ask();
    // weekly at 15.00 with the doctor: the third Monday is a holiday, and the fourth session counts from the day the third one got
    expect(five.map((x) => text(x.at))).toEqual([D(0), D(7), D(15), D(23), D(30)].map((d) => `${d} 15:00`));
    expect(five.every((x) => !x.other && x.staff[w.DOC.staffId])).toBe(true);
    // the nurse works in the morning only: the hour gives way before the person; a wished weekday wins over the hour
    expect((await ask({}, w.NUR.staffId)).slice(0, 1).map((x) => [text(x.at)!.slice(0, 10), x.other])).toEqual([[D(0), false]]);
    expect((await ask({ want: { hour: null, weekday: 6 } })).map((x) => weekdayOf(x.day!))).toEqual([6, 6, 6, 6, 6]);
    // the package ends after the second session
    expect((await ask({ until: D(10) })).map((x) => [x.day, x.why])).toEqual([[D(0), undefined], [D(7), undefined], [null, "ends"], [null, "ends"], [null, "ends"]]);

    const k = key(), list = five.map((x) => ({ startsAt: new Date(x.at!), staffId: w.DOC.staffId }));
    const [one, two] = [await save(a.pid, src, list, k), await save(a.pid, src, list, k)];
    expect(two).toMatchObject({ appointmentIds: one.appointmentIds, replayed: true });
    expect(await booked(a.pid)).toHaveLength(5);
    expect(await why(save(a.pid, src, [{ startsAt: at(D(40), "10:00"), staffId: null }]))).toBe("ERR_VERSION_CONFLICT:course_rest");
    expect((await on(w.FO, (db) => companions(db, one.appointmentIds[0]))).filter((m) => m.kind === "course")).toHaveLength(4);

    // moving the second one takes the later three along; the first one stays
    const moving = one.appointmentIds.slice(1);
    const own = await sources(a.pid);
    const next = await on(w.FO, (db) => proposeCourse(db, { branchId: w.A.b1, tz: TZ, today, first: D(8), want: { hour: 15 * 60, weekday: null }, busy: own.busy, moving,
      sessions: [0, 8, 8, 7].map((gap, i) => ({ versionId: src.versionId!, gap, staffId: w.DOC.staffId, on: i === 0 ? D(8) : undefined })) }));
    expect(next.map((x) => x.day)).toEqual([D(8), D(16), D(24), D(31)]);
    await on(w.FO, (db) => moveTogether(db, key(), next.map((x, i) => ({ id: moving[i], startsAt: new Date(x.at!), staffId: w.DOC.staffId, shown: "none" as const }))));
    expect((await booked(a.pid)).map((x) => text(x.starts_at))).toEqual([D(0), D(8), D(16), D(24), D(31)].map((d) => `${d} 15:00`));
    expect((await sources(a.pid)).sources[0]).toMatchObject({ left: 5, booked: 5, open: 0 });
  });
  it("one place that is gone, two on a day, or a day after the package: nothing is saved", async () => {
    const a = await sold("Pasien Batal Semua");
    const { sources: [src] } = await sources(a.pid);
    const other = await w.patient(w.A, w.A.b1, "Pasien Mendahului");
    await on(w.FO, (db) => book(db, key(), { branchId: w.A.b1, patientId: other, versionId: w.facialV, startsAt: at(D(36), "14:00"), staffId: w.DOC.staffId, channel: "phone" }));
    expect(await why(save(a.pid, src, [{ startsAt: at(D(35), "14:00"), staffId: w.DOC.staffId }, { startsAt: at(D(36), "14:00"), staffId: w.DOC.staffId }]))).toBe("ERR_VERSION_CONFLICT:slot_taken");
    expect(await why(save(a.pid, src, [{ startsAt: at(D(37), "10:00"), staffId: null }, { startsAt: at(D(37), "13:00"), staffId: null }]))).toBe("ERR_INVALID_INPUT:one_a_day");
    await w.setEnd(a.pkg, `${D(36)} 23:59:59`);
    expect(await why(save(a.pid, src, [{ startsAt: at(D(35), "14:00"), staffId: null }, { startsAt: at(D(38), "14:00"), staffId: null }]))).toBe("ERR_INVALID_INPUT:package_ends");
    expect(await booked(a.pid)).toEqual([]);
    for (const p of [w.DOC, w.BC]) expect(await why(save(a.pid, src, [{ startsAt: at(D(35), "14:00"), staffId: null }], key(), p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.BOWN, (db) => bookCourse(db, key(), { branchId: w.B.b1, patientId: a.pid, kind: "package", sourceId: a.pkg, itemId: w.facial, items: [{ startsAt: at(D(35), "14:00"), staffId: null }], channel: "phone" })))).toMatch(/^ERR_NOT_FOUND/);
  });
});

describe("friends at the same hour", () => {
  it("needs a different person and room for each", () => {
    expect(different([["a"], ["a", "b"]])).toEqual(["a", "b"]);
    expect(different([["a"], ["a"]])).toBeNull();
    const f = (staff: string[], rooms: string[]) => [{ startsAt: new Date(0), endsAt: new Date(1), staff, rooms: { treatment: rooms }, devices: {} }];
    expect(sameTime([f(["a", "b"], ["r"]), f(["a", "b"], ["r"])])).toEqual([]);
    expect(sameTime([f(["a", "b"], ["r", "s"]), f(["a", "b"], ["r", "s"])], ["b", null])).toEqual([{ startsAt: new Date(0), staff: ["b", "a"] }]);
  });
  const start = async (name: string, day: string, hhmm: string, version = duoV) => {
    const pid = await w.patient(w.A, w.A.b1, name);
    return { pid, id: (await on(w.FO, (db) => book(db, key(), { branchId: w.A.b1, patientId: pid, versionId: version, startsAt: at(day, hhmm), staffId: w.DOC.staffId, channel: "phone" }))).appointmentId };
  };
  const add = (id: string, pid: string, k = key(), p = w.FO, version = duoV) => on(p, (db) => addFriend(db, k, { appointmentId: id, patientId: pid, versionId: version, staffId: null }));

  it("one more while a person and a room are free, once per press; then it is refused and the hours for all are known", async () => {
    const a = await start("Pasien Ajak", D(42), "10:00");
    const [b, c] = [await w.patient(w.A, w.A.b1, "Teman Satu"), await w.patient(w.A, w.A.b1, "Teman Dua")];
    const k = key();
    const [x, y] = [await add(a.id, b, k), await add(a.id, b, k)];
    expect(y).toEqual({ appointmentId: x.appointmentId, replayed: true });
    expect(await why(add(a.id, b))).toBe("ERR_INVALID_INPUT:same_patient");
    expect(await why(add(a.id, a.pid))).toBe("ERR_INVALID_INPUT:same_patient");
    expect(await why(add(a.id, c))).toBe("ERR_VERSION_CONFLICT:slot_taken"); // doctor and nurse both busy
    expect(await booked(c)).toEqual([]);
    expect(Object.values(await on(w.FO, (db) => linkMarks(db, w.A.b1, D(42), D(42)))).flat().map((m) => [m.kind, m.n])).toEqual([["friends", 2], ["friends", 2]]);
    // the two can move to another hour together: nurse and doctor both work until 12
    const members = [{ versionId: duoV, staffId: w.DOC.staffId }, { versionId: duoV, staffId: w.NUR.staffId }];
    const r = await on(w.FO, (db) => friendTimes(db, { branchId: w.A.b1, date: D(42), members, moving: [a.id, x.appointmentId] }));
    expect(r.times.map((t) => text(t.startsAt)!.slice(11))).toEqual(["09:00", "09:15", "09:30", "09:45", "10:00", "10:15", "10:30", "10:45", "11:00"]);
    const to = r.times[8];
    await on(w.FO, (db) => moveTogether(db, key(), [a.id, x.appointmentId].map((id, i) => ({ id, startsAt: to.startsAt, staffId: to.staff[i], shown: "none" as const }))));
    const [na, nb] = [(await booked(a.pid))[0], (await booked(b))[0]];
    expect([na, nb].map((z) => text(z.starts_at))).toEqual([`${D(42)} 11:00`, `${D(42)} 11:00`]);
    // one cancels, the other one stays
    await on(w.FO, (db) => cancelAppointmentShown(db, key(), nb.id, "Teman berhalangan", "none"));
    expect((await booked(a.pid)).map((z) => z.id)).toEqual([na.id]);
    expect(await on(w.FO, (db) => companions(db, na.id))).toEqual([]);
    for (const p of [w.DOC, w.BC]) expect(await why(add(na.id, c, key(), p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.BOWN, (db) => addFriend(db, key(), { appointmentId: na.id, patientId: c, versionId: duoV, staffId: null })))).toMatch(/^ERR_NOT_FOUND/);
    expect((await on(w.FO, (db) => slots(db, { branchId: w.A.b1, versionId: duoV, date: D(42) }))).length).toBeGreaterThan(0);
  });
  it("four come together at most; a fifth is refused", async () => {
    const four: string[] = [];
    for (let i = 0; i < 4; i++) {
      const [free] = await on(w.FO, (db) => slots(db, { branchId: w.A.b1, versionId: w.facialV, date: D(43) }));
      const patientId = await w.patient(w.A, w.A.b1, `Pasien Empat ${i}`);
      four.push((await on(w.FO, (db) => book(db, key(), { branchId: w.A.b1, patientId, versionId: w.facialV, startsAt: free.startsAt, staffId: free.staffId, channel: "phone" }))).appointmentId);
    }
    await w.h.admin.query(`insert into appointment_links (tenant_id, branch_id, link_id, kind, appointment_id, linked_by, linked_as) select $1, $2, $5, 'friends', x, $4, 'fo_cashier' from unnest($3::uuid[]) x`, [w.A.tenantId, w.A.b1, four, w.FO.staffId, crypto.randomUUID()]);
    expect(await why(add(four[3], await w.patient(w.A, w.A.b1, "Teman Kelima"), key(), w.FO, w.facialV))).toBe("ERR_VERSION_CONFLICT:friends_full");
  });
  it("all arrive in one press, each with an own visit; one alone leaves the others to come", async () => {
    // today, within the two hours of check-in: people who work round the clock today
    const today = dayAt(); const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
    await w.as(w.OWN, (db) => setWeek(db, w.A.b1, monday, [w.DOC.staffId, w.NUR.staffId], [today, addDays(today, 1)].filter((d) => d < addDays(monday, 7)).flatMap((date) => [w.DOC, w.NUR].map((s) => ({ staffId: s.staffId, date, starts: "00:00", ends: "24:00", kind: "work" as const })))));
    const near = (await on(w.FO, (db) => slots(db, { branchId: w.A.b1, versionId: w.facialV, date: today }))).find((x) => x.startsAt.getTime() > Date.now());
    if (!near) return; // the last hour of a day
    const hhmm = text(near.startsAt)!.slice(11);
    const a = await start("Pasien Datang Berdua", today, hhmm, w.facialV);
    const b = await w.patient(w.A, w.A.b1, "Teman Datang");
    await add(a.id, b, key(), w.FO, w.facialV);
    const k = key();
    const one = await on(w.FO, (db) => checkInFriends(db, k, a.id));
    expect(one.visitIds).toHaveLength(2);
    expect((await on(w.FO, (db) => checkInFriends(db, k, a.id))).visitIds).toEqual(one.visitIds);
    const v = await q(`select patient_id from visits where id = any($1::uuid[])`, [one.visitIds]);
    expect(v.map((x) => x.patient_id).sort()).toEqual([a.pid, b].sort());
    expect(await why(on(w.FO, (db) => checkIn(db, key(), a.id)))).toMatch(/^ERR_/);
  });
});

describe("patientAhead: visits across branches and open packages", () => {
  it("hides other-branch details from branch FO, shows both to Central CS, includes package left/lastDay, and rejects other clinics", async () => {
    const all = [0, 1, 2, 3, 4, 5, 6];
    await w.as(w.OWN, (db) => setHours(db, w.A.b2, all.map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
    await w.as(w.OWN, (db) => setServices(db, w.A.b2, [w.facial]));
    await w.as(w.OWN, (db) => setWeek(db, w.A.b2, D(42), [w.DOC.staffId], [
      { staffId: w.DOC.staffId, date: D(45), starts: "19:00", ends: "22:00", kind: "work" as const },
    ]));
    const a = await sold("Pasien Depan");
    const row = await w.pkgRow(a.pkg);
    const b1Start = at(D(44), "09:00");
    const b2Start = new Date(`${D(45)}T19:00:00+08:00`);
    const ap1 = (await on(w.FO, (db) => book(db, key(), { branchId: w.A.b1, patientId: a.pid, versionId: w.facialV, startsAt: b1Start, staffId: w.DOC.staffId, channel: "phone" }))).appointmentId;
    const ap2 = (await on(w.FO2, (db) => book(db, key(), { branchId: w.A.b2, patientId: a.pid, versionId: w.facialV, startsAt: b2Start, staffId: w.DOC.staffId, channel: "phone" }))).appointmentId;

    const fo = await on(w.FO, (db) => patientAhead(db, w.A.b1, a.pid));
    expect(fo.visits).toHaveLength(2);
    expect(fo.visits[0]).toMatchObject({ id: ap1, startsAt: b1Start, timezone: "Asia/Jakarta", branch: "PK1", service: "Facial Paket", state: "booked" });
    expect(fo.visits[1]).toEqual({ id: ap2, startsAt: b2Start, timezone: null, branch: null, service: null, performer: null, state: null });
    expect(fo.packages).toMatchObject([{ kind: "package", id: a.pkg, left: 5, lastDay: row.last_day }]);

    const cs = await on(CS, (db) => patientAhead(db, w.A.b1, a.pid));
    expect(cs.visits).toHaveLength(2);
    expect(cs.visits[0]).toMatchObject({ id: ap1, branch: "PK1", service: "Facial Paket", state: "booked", timezone: "Asia/Jakarta" });
    expect(cs.visits[1]).toMatchObject({ id: ap2, branch: "PK2", service: "Facial Paket", state: "booked", timezone: "Asia/Makassar" });

    expect(await why(w.as(w.BOWN, (db) => patientAhead(db, w.B.b1, a.pid)))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("an appointment after the twenty that patient_next_appointments gives still shows, with its branch, and never as one of another branch", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Banyak Janji");
    const made: string[] = [];
    for (let k = 14; k < 56 && made.length < 22; k++) {
      const date = D(k);
      const s = await on(w.FO, (db) => slots(db, { branchId: w.A.b1, versionId: w.facialV, date, staffId: w.DOC.staffId }));
      if (s.length > 0) made.push((await on(w.FO, (db) => book(db, key(), { branchId: w.A.b1, patientId: pid, versionId: w.facialV, startsAt: s[s.length - 1].startsAt, staffId: w.DOC.staffId, channel: "phone" }))).appointmentId);
    }
    expect(made).toHaveLength(22);
    const { visits } = await on(w.FO, (db) => patientAhead(db, w.A.b1, pid));
    expect(visits.map((v) => v.id)).toEqual(made);
    expect(visits.map((v) => [v.branch, v.timezone, v.state])).toEqual(made.map(() => ["PK1", TZ, "booked"]));
    // the patient came early: here now, so no longer ahead
    await q(`update appointments set state = 'arrived', state_changed_at = clock_timestamp(), state_changed_by = $2 where id = $1`, [made[21], w.FO.staffId]);
    expect((await on(w.FO, (db) => patientAhead(db, w.A.b1, pid))).visits).toHaveLength(21);
  });
});
