// FF-1 (PR-83, 0481): the board of a day, the starts of many days and the counts of a month. The one rule that matters: a gap is a place that
// Buat Janji accepts. So every start the readers give is compared with booking_pick, the judge of booking_create, and with the pieces of the board,
// on days with a break, a closure, two opening times, a full room, one laser, a leave, a last working day and a booking at the other branch.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { addClosure, setDeviceActive, setHours, setServices, upsertDevice, upsertRoom } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { cancelAppointment } from "../../src/modules/scheduling/appointments/appointments";
import { type Board, dayCounts, scheduleBoard } from "../../src/modules/scheduling/board/board";
import { book, openings, slots } from "../../src/modules/scheduling/booking/booking";
import { addLeave, setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Papan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`papan${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Papan ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  for (const b of branches) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: branches[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, branch?: string) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: branch ?? p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const day = (k: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + k * 86_400_000));
const plus = (d: string, k: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
const monday = (d: string) => plus(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`);
const hhmm = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
async function patient(t: T): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), 'Pasien Papan', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`, [t.tenantId, t.b1])).rows[0].id as string;
}

let A: T; let B: T;
let OWN: P; let FH: P; let FO: P; let FO2: P; let CS: P; let FIN: P; let DOC: P; let DOC2: P; let NUR: P; let THR: P; let BOWN: P;
type Service = { itemId: string; versionId: string; minutes: number; room?: string; device?: string; people: () => string[] };
let consult: Service; let facial: Service; let laser: Service;
let room2: string; let laserDev: string;
let W: string; // the Monday of the week after next: every day of it is in the future
const D = (k: number) => plus(W, k);

async function service(sku: string, f: Record<string, unknown>) {
  const v = await as(OWN, (db) => publish(db, { kind: "service", code: sku }, {
    name: `Layanan ${sku}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000, category: "consultation",
    prep_min: 10, treatment_min: 30, buffer_min: 10, indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter",
    aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }], ...f,
  } as never, "Layanan baru"));
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  return { itemId: v.itemId, versionId: v.versionId };
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); FO = await person(A, "fo_cashier", A.b1); FO2 = await person(A, "fo_cashier", A.b2);
  CS = await person(A, "central_cs"); FIN = await person(A, "finance");
  DOC = await person(A, "doctor", A.b1, A.b2); DOC2 = await person(A, "doctor", A.b1); NUR = await person(A, "nurse", A.b1); THR = await person(A, "therapist", A.b1);
  BOWN = await person(B, "owner");
  const all = [0, 1, 2, 3, 4, 5, 6];
  // Two opening times: a visit may not run through the closed hour between them.
  await as(OWN, (db) => setHours(db, A.b1, all.flatMap((weekday) => [{ weekday, opens: "09:00", closes: "13:00" }, { weekday, opens: "14:00", closes: "20:00" }])));
  await as(OWN, (db) => setHours(db, A.b2, all.map((weekday) => ({ weekday, opens: "09:00", closes: "20:00" }))));
  await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Konsul 1", kind: "consultation" }));
  await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Tindakan 1", kind: "treatment" }));
  room2 = await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Tindakan 2", kind: "treatment" }));
  laserDev = await as(OWN, (db) => upsertDevice(db, A.b1, { type: "laser", label: "Laser 1" }));
  await as(OWN, (db) => upsertRoom(db, A.b2, { name: "Konsul K2", kind: "consultation" }));
  const doctors = () => [DOC.staffId, DOC2.staffId];
  consult = { ...(await service("KONSUL", { resources: [{ kind: "room", code: "consultation" }] })), minutes: 50, room: "consultation", people: doctors };
  facial = { ...(await service("FACIAL", { category: "facial", treatment_min: 40, resources: [{ kind: "room", code: "treatment" }], eligibility: [{ role: "nurse", mode: "performs" }, { role: "therapist", mode: "performs" }] })), minutes: 60, room: "treatment", people: () => [NUR.staffId, THR.staffId] };
  laser = { ...(await service("LASER", { category: "laser_non_ablative", treatment_min: 45, resources: [{ kind: "room", code: "treatment" }, { kind: "device", code: "laser" }] })), minutes: 65, room: "treatment", device: "laser", people: doctors };
  await as(OWN, (db) => setServices(db, A.b1, [consult.itemId, facial.itemId, laser.itemId]));
  await as(OWN, (db) => setServices(db, A.b2, [consult.itemId]));
  W = plus(monday(day(0)), 14);
  const shift = (p: P, d: string, starts: string, ends: string, kind: "work" | "break" = "work"): ShiftRow => ({ staffId: p.staffId, date: d, starts, ends, kind });
  await as(OWN, (db) => setWeek(db, A.b1, W, [DOC.staffId, DOC2.staffId, NUR.staffId, THR.staffId], all.flatMap((k) => [
    shift(DOC, D(k), "09:00", "14:30"), shift(DOC2, D(k), "10:00", "20:00"), shift(DOC2, D(k), "16:00", "16:30", "break"),
    shift(NUR, D(k), "08:00", "21:00"), shift(NUR, D(k), "12:10", "12:40", "break"),
    // Two shifts that touch are two shifts: booking takes one shift for the whole visit.
    shift(THR, D(k), "09:00", "15:00"), shift(THR, D(k), "15:00", "20:00"),
  ])));
  await as(OWN, (db) => setWeek(db, A.b2, W, [DOC.staffId], all.map((k) => shift(DOC, D(k), "15:00", "20:00"))));
  // Monday: busy. Three facials at 10.00 to 11.30, one laser at 14.15, and the doctor of both branches booked at the other one.
  const take = (p: P, b: string, s: Service, d: string, time: string, staffId?: string) => patient(A).then((pt) => as(p, (db) => book(db, key(), { branchId: b, patientId: pt, versionId: s.versionId, startsAt: at(d, time), staffId, channel: "phone" })));
  await take(FO, A.b1, facial, D(0), "10:00", NUR.staffId);
  await take(FO, A.b1, facial, D(0), "10:30", THR.staffId);
  await take(FO, A.b1, laser, D(0), "14:15", DOC2.staffId);
  await take(FO, A.b1, consult, D(0), "09:15", DOC.staffId);
  await take(FO2, A.b2, consult, D(0), "16:00", DOC.staffId);
  // Tuesday: closed from 15.00 to 17.00. Wednesday: the nurse is on leave. Thursday: closed all day. Friday: the therapist's last day ends at 12.00.
  await as(OWN, (db) => addClosure(db, A.b1, { date: D(1), from: "15:00", until: "17:00", reason: "Listrik padam" }));
  await as(OWN, (db) => addLeave(db, { branchId: A.b1, staffId: NUR.staffId, kind: "sick", from: D(2), to: D(2), reason: "Demam tinggi" }));
  await as(OWN, (db) => addClosure(db, A.b1, { date: D(3), reason: "Libur nasional" }));
  await h.admin.query(`update memberships m set effective_to = $2 from staff s where s.tenant_id = m.tenant_id and s.membership_id = m.id and s.id = $1`, [THR.staffId, at(D(4), "12:00")]);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

/** booking_pick itself, as the owner of the database, inside the context of the reader. */
const picks = async (b: string, s: Service, d: string, staff: string | null) => {
  const ctx = await resolveContext(app, CS.acc, { tenantId: A.tenantId, actingRole: "central_cs" });
  const c = await owner.connect();
  try {
    await c.query("begin");
    await c.query(`select set_config('app.tenant_id', $1, true), set_config('app.staff_id', $2, true), set_config('app.roles', 'central_cs', true), set_config('app.allowed_branch_ids', '*', true)`, [ctx.tenantId, ctx.staffId]);
    return (await c.query(
      `select t.at, p.staff_id, p.rooms, p.devices from (select ($3::date + make_interval(mins => i * 15)) at time zone 'Asia/Jakarta' as at from generate_series(0, 95) i) t
        cross join lateral booking_pick($1, $2, $4, t.at, t.at + make_interval(mins => $5), $6) p where t.at >= clock_timestamp() order by t.at`,
      [A.tenantId, b, d, s.versionId, s.minutes, staff])).rows as { at: Date; staff_id: string; rooms: string[]; devices: string[] }[];
  } finally {
    await c.query("rollback").catch(() => {});
    c.release();
  }
};
const holds = (pieces: { from: Date; until: Date }[], from: number, until: number) => pieces.some((x) => x.from.getTime() <= from && until <= x.until.getTime());
/** The starts of a service that the board of the day shows: one free piece of a person, a room and a device around the whole visit. */
const fromBoard = (b: Board, s: Service, d: string) => Array.from({ length: 96 }, (_, i) => at(d, "00:00").getTime() + i * 900_000).flatMap((t) => {
  const end = t + s.minutes * 60_000;
  const staff = b.staff.filter((p) => s.people().includes(p.id) && holds(p.free, t, end)).map((p) => p.id).sort();
  const ok = (list: Board["rooms"], sort?: string) => !sort || list.some((x) => x.sort === sort && holds(x.free, t, end));
  return staff.length > 0 && ok(b.rooms, s.room) && ok(b.devices, s.device) ? [{ at: t, staff }] : [];
});

describe("a gap is a place that Buat Janji accepts", () => {
  it("every start of the week, for every service: the same as booking_pick, for anybody and for a named person", async () => {
    for (const [b, list] of [[A.b1, [consult, facial, laser]], [A.b2, [consult]]] as const)
      for (const s of list) {
        const week = await as(CS, (db) => openings(db, { branchId: b, versionId: s.versionId, from: D(0), to: D(6) }));
        for (let k = 0; k < 7; k++) {
          const of = week.starts.filter((x) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(x.startsAt) === D(k));
          const judge = await picks(b, s, D(k), null);
          expect(of.map((x) => x.startsAt.toISOString()), `${b === A.b1 ? "K1" : "K2"} day ${k}`).toEqual(judge.map((x) => x.at.toISOString()));
          expect(of.map((x) => x.staff[0])).toEqual(judge.map((x) => x.staff_id)); // the same first person
          const one = await as(CS, (db) => slots(db, { branchId: b, versionId: s.versionId, date: D(k) }));
          expect(one.map((x) => [x.startsAt.toISOString(), x.staffId, x.rooms, x.devices])).toEqual(judge.map((x) => [x.at.toISOString(), x.staff_id, x.rooms, x.devices]));
          // everybody who is named as free is accepted, and nobody who is accepted is left out
          for (const p of s.people()) {
            const alone = await picks(b, s, D(k), p);
            expect(of.filter((x) => x.staff.includes(p)).map((x) => x.startsAt.toISOString())).toEqual(alone.map((x) => x.at.toISOString()));
          }
          expect(one.map((x) => x.free)).toEqual(of.map((x) => x.staff));
        }
      }
  });

  it("the pieces of the board give the same starts and the same people", async () => {
    let seen = 0;
    for (const [b, list] of [[A.b1, [consult, facial, laser]], [A.b2, [consult]]] as const)
      for (let k = 0; k < 7; k++) {
        const board = await as(CS, (db) => scheduleBoard(db, b, D(k)));
        for (const s of list) {
          const s1 = await as(CS, (db) => openings(db, { branchId: b, versionId: s.versionId, from: D(k), to: D(k) }));
          const want = s1.starts.map((x) => ({ at: x.startsAt.getTime(), staff: [...x.staff].sort() }));
          expect(fromBoard(board, s, D(k)), `${b === A.b1 ? "K1" : "K2"} day ${k}`).toEqual(want);
          seen += want.length;
        }
      }
    expect(seen).toBeGreaterThan(200);
  });

  it("a gap that is taken is gone from every reader, and comes back when the appointment is cancelled", async () => {
    const d = D(5);
    const before = (await as(FO, (db) => openings(db, { branchId: A.b1, versionId: laser.versionId, from: d, to: d }))).starts.map((x) => hhmm(x.startsAt));
    const pt = await patient(A);
    const a = await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: laser.versionId, startsAt: at(d, "17:00"), staffId: DOC2.staffId, channel: "phone" }));
    const during = await as(FO, (db) => openings(db, { branchId: A.b1, versionId: laser.versionId, from: d, to: d }));
    expect(during.starts.some((x) => ["16:30", "17:00", "17:45"].includes(hhmm(x.startsAt)))).toBe(false);
    // the appointment that is about to move does not stand in its own way
    const moving = await as(FO, (db) => openings(db, { branchId: A.b1, versionId: laser.versionId, from: d, to: d, moving: [a.appointmentId] }));
    expect(moving.starts.map((x) => hhmm(x.startsAt))).toEqual(before);
    const board = await as(FO, (db) => scheduleBoard(db, A.b1, d));
    expect(holds(board.devices.find((x) => x.id === laserDev)!.free, at(d, "17:00").getTime(), at(d, "18:05").getTime())).toBe(false);
    await as(FO, (db) => cancelAppointment(db, key(), a.appointmentId, "Pasien batal"));
    expect((await as(FO, (db) => openings(db, { branchId: A.b1, versionId: laser.versionId, from: d, to: d }))).starts.map((x) => hhmm(x.startsAt))).toEqual(before);
  });

  it("Ubah Jadwal at the own time offers the others who are free then, never the present one", async () => {
    const d = D(1);
    const pt = await patient(A);
    const a = await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: facial.versionId, startsAt: at(d, "10:00"), staffId: NUR.staffId, channel: "phone" }));
    const list = await as(FO, (db) => slots(db, { branchId: A.b1, versionId: facial.versionId, date: d, moving: a.appointmentId }));
    expect(list.find((x) => hhmm(x.startsAt) === "10:00")).toMatchObject({ staffId: THR.staffId, free: [THR.staffId] });
    expect(list.find((x) => hhmm(x.startsAt) === "10:15")!.free.sort()).toEqual([NUR.staffId, THR.staffId].sort());
    // alone at that hour: nobody else is left, so the own time is no choice
    const own = await as(FO, (db) => slots(db, { branchId: A.b1, versionId: facial.versionId, date: d, moving: a.appointmentId, staffId: NUR.staffId }));
    expect(own.some((x) => hhmm(x.startsAt) === "10:00")).toBe(false);
    await as(FO, (db) => cancelAppointment(db, key(), a.appointmentId, "Pasien batal"));
  });

  it("part of the day and one person narrow the search; the names come with it", async () => {
    const r = await as(CS, (db) => openings(db, { branchId: A.b1, versionId: facial.versionId, from: D(0), to: D(2), staffId: NUR.staffId, after: "14:00", before: "16:00" }));
    expect(r.starts.length).toBeGreaterThan(0);
    expect(r.starts.every((x) => hhmm(x.startsAt) >= "14:00" && hhmm(x.startsAt) < "16:00" && x.staff.join() === NUR.staffId)).toBe(true);
    expect(r.starts.some((x) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(x.startsAt) === D(2))).toBe(false); // on leave
    expect(Object.keys(r.staff)).toEqual([NUR.staffId]);
    expect(r.rooms[room2]).toBe("Tindakan 2");
  });
});

describe("what the board says", () => {
  it("away without a reason, a break, a booking elsewhere as a time only, an inactive device without a free piece", async () => {
    const wed = await as(FO, (db) => scheduleBoard(db, A.b1, D(2)));
    const nurse = wed.staff.find((p) => p.id === NUR.staffId)!;
    expect(nurse).toMatchObject({ away: true, free: [] });
    expect(nurse.shifts).toHaveLength(1); // what is closed stays visible as the hours that were planned
    expect(JSON.stringify(wed)).not.toMatch(/Demam|sick/i);
    const mon = await as(FO, (db) => scheduleBoard(db, A.b1, D(0)));
    const doc = mon.staff.find((p) => p.id === DOC.staffId)!;
    expect(doc.elsewhere.map((x) => [hhmm(x.from), hhmm(x.until)])).toEqual([["16:00", "16:50"]]);
    expect(mon.staff.find((p) => p.id === DOC2.staffId)!.breaks.map((x) => [hhmm(x.from), hhmm(x.until)])).toEqual([["16:00", "16:30"]]);
    expect(mon.open.map((x) => [hhmm(x.from), hhmm(x.until)])).toEqual([["09:00", "13:00"], ["14:00", "20:00"]]);
    const thu = await as(FO, (db) => scheduleBoard(db, A.b1, D(3)));
    expect(thu.open).toEqual([]);
    expect([...thu.staff, ...thu.rooms, ...thu.devices].every((x) => x.free.length === 0)).toBe(true);
    await as(OWN, (db) => setDeviceActive(db, laserDev, false));
    expect((await as(FO, (db) => scheduleBoard(db, A.b1, D(0)))).devices.find((x) => x.id === laserDev)).toMatchObject({ active: false, free: [] });
    await as(OWN, (db) => setDeviceActive(db, laserDev, true));
  });

  it("the month counts what the day list counts, for all, for one person and for one room; a closed day says why", async () => {
    const from = D(0), to = D(6);
    const all = await as(FO, (db) => dayCounts(db, A.b1, from, to));
    expect(all).toHaveLength(7);
    expect(all[0]).toEqual({ date: D(0), count: 4, closed: false, reason: null }); // the booking at the other branch is not one of this branch
    expect(all[3]).toEqual({ date: D(3), count: 0, closed: true, reason: "Libur nasional" });
    expect(all[5].count).toBe(0); // cancelled
    expect((await as(FO, (db) => dayCounts(db, A.b1, from, to, { kind: "staff", id: NUR.staffId })))[0].count).toBe(1);
    expect((await as(FO, (db) => dayCounts(db, A.b1, from, to, { kind: "device", id: laserDev })))[0].count).toBe(1);
    expect(await code(as(FO, (db) => dayCounts(db, A.b1, from, plus(from, 63))))).toBe("ERR_INVALID_INPUT");
  });
});

describe("who may read", () => {
  it("front office of another branch, a role without the calendar and another clinic are refused", async () => {
    const all = (p: P, b: string) => [
      code(as(p, (db) => scheduleBoard(db, b, D(0)))), code(as(p, (db) => dayCounts(db, b, D(0), D(6)))),
      code(as(p, (db) => openings(db, { branchId: b, versionId: consult.versionId, from: D(0), to: D(0) }))),
    ];
    expect(await Promise.all(all(FO2, A.b1))).toEqual(["ERR_NOT_FOUND", "ERR_NOT_FOUND", "ERR_NOT_FOUND"]);
    expect(await Promise.all(all(FIN, A.b1))).toEqual(["ERR_FORBIDDEN", "ERR_FORBIDDEN", "ERR_FORBIDDEN"]);
    expect(await Promise.all(all(BOWN, A.b1))).toEqual(["ERR_NOT_FOUND", "ERR_NOT_FOUND", "ERR_NOT_FOUND"]);
    // the service of another clinic at the own branch
    expect(await code(as(BOWN, (db) => openings(db, { branchId: B.b1, versionId: consult.versionId, from: D(0), to: D(0) })))).toBe("ERR_NOT_FOUND");
    // an appointment of another clinic named as moving frees nothing
    const theirs = (await h.admin.query(`select id from appointments where tenant_id = $1 limit 1`, [A.tenantId])).rows[0].id as string;
    expect((await as(BOWN, (db) => dayCounts(db, B.b1, D(0), D(0))))[0].count).toBe(0);
    expect(await code(as(BOWN, (db) => openings(db, { branchId: B.b1, versionId: consult.versionId, from: D(0), to: D(0), moving: [theirs] })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(CS, (db) => openings(db, { branchId: A.b1, versionId: consult.versionId, from: D(0), to: plus(D(0), 32) })))).toBe("ERR_INVALID_INPUT");
  });
});
