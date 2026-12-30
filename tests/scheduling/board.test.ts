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
import { book, noneWhy, openings, slots } from "../../src/modules/scheduling/booking/booking";
import { endOutage, startOutage } from "../../src/modules/scheduling/outages/outages";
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

describe("noneWhy: why a day has no free booking hour (0670)", () => {
  it("matches slots() emptiness across every service, both branches and seven days, and explains each cause", async () => {
    for (const [b, list] of [[A.b1, [consult, facial, laser]], [A.b2, [consult]]] as const) {
      for (const s of list) {
        for (let k = 0; k < 7; k++) {
          const free = await as(CS, (db) => slots(db, { branchId: b, versionId: s.versionId, date: D(k) }));
          const why = await as(CS, (db) => noneWhy(db, { branchId: b, versionId: s.versionId, date: D(k) }));
          expect(why !== null, `${b === A.b1 ? "K1" : "K2"} day ${k}`).toBe(free.length === 0);
        }
      }
    }

    // Closed Thursday -> closure with reason
    expect(await as(FO, (db) => noneWhy(db, { branchId: A.b1, versionId: consult.versionId, date: D(3) }))).toEqual({
      why: "closure",
      note: "Libur nasional",
    });
    // Facial not offered at branch 2 -> not_here
    expect(await as(FO2, (db) => noneWhy(db, { branchId: A.b2, versionId: facial.versionId, date: D(0) }))).toEqual({
      why: "not_here",
    });
    // Nurse on leave on Wednesday -> away
    expect(await as(FO, (db) => noneWhy(db, { branchId: A.b1, versionId: facial.versionId, date: D(2), staffId: NUR.staffId }))).toEqual({
      why: "away",
    });
    // Week without shifts -> nobody_on
    expect(await as(FO, (db) => noneWhy(db, { branchId: A.b1, versionId: consult.versionId, date: D(7) }))).toEqual({
      why: "nobody_on",
    });
    // Auth & tenant boundaries
    expect(await code(as(BOWN, (db) => noneWhy(db, { branchId: A.b1, versionId: consult.versionId, date: D(3) })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(FO2, (db) => noneWhy(db, { branchId: A.b1, versionId: consult.versionId, date: D(3) })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(FIN, (db) => noneWhy(db, { branchId: A.b1, versionId: consult.versionId, date: D(3) })))).toBe("ERR_FORBIDDEN");

    // Partial-day closures on D(6) leaving only 45 min windows (< 65 min for laser): the closures are the cause, not the opening hours
    await as(OWN, (db) => addClosure(db, A.b1, { date: D(6), from: "09:00", until: "12:15", reason: "Perbaikan pagi" }));
    await as(OWN, (db) => addClosure(db, A.b1, { date: D(6), from: "14:00", until: "19:15", reason: "Perbaikan sore" }));
    expect(await as(FO, (db) => noneWhy(db, { branchId: A.b1, versionId: laser.versionId, date: D(6) }))).toEqual({
      why: "closure_part",
      minutes: 65,
      note: "Perbaikan pagi, Perbaikan sore",
    });

    // All devices "laser" inactive -> no_place with kind and code
    await as(OWN, (db) => setDeviceActive(db, laserDev, false));
    expect(await as(FO, (db) => noneWhy(db, { branchId: A.b1, versionId: laser.versionId, date: D(5) }))).toEqual({
      why: "no_place",
      kind: "device",
      code: "laser",
    });
    await as(OWN, (db) => setDeviceActive(db, laserDev, true));

    // Book the single laser all day on D(5) -> place_full or staff_full
    for (let i = 0; i < 20; i++) {
      const s = await as(FO, (db) => slots(db, { branchId: A.b1, versionId: laser.versionId, date: D(5) }));
      if (s.length === 0) break;
      const pt = await patient(A);
      await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: laser.versionId, startsAt: s[0].startsAt, staffId: s[0].staffId, channel: "phone" }));
    }
    const full = await as(FO, (db) => noneWhy(db, { branchId: A.b1, versionId: laser.versionId, date: D(5) }));
    expect(["place_full", "staff_full"]).toContain(full?.why);
    if (full?.why === "place_full") expect(full).toEqual({ why: "place_full", kind: "device", code: "laser" });
  });

  it("a new branch in WIT, step by step: each missing piece has its own reason, on the clock of that branch", async () => {
    const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'K3', 'K3', 'Asia/Jayapura') returning id`, [A.tenantId])).rows[0].id as string;
    const ask = (date: string, staffId?: string) => as(CS, (db) => noneWhy(db, { branchId: b, versionId: consult.versionId, date, staffId }));
    const free = (date: string) => as(CS, (db) => slots(db, { branchId: b, versionId: consult.versionId, date }));
    expect(await ask(D(0))).toEqual({ why: "not_here" });
    await as(OWN, (db) => setServices(db, b, [consult.itemId]));
    expect(await ask(D(0))).toEqual({ why: "no_place", kind: "room", code: "consultation" });
    const room = await as(OWN, (db) => upsertRoom(db, b, { name: "Konsul K3", kind: "consultation" }));
    expect(await ask(D(0))).toEqual({ why: "nobody_may", item: consult.itemId });
    const doc = await person(A, "doctor", b);
    expect(await ask(D(0))).toEqual({ why: "no_hours" });
    await as(OWN, (db) => setHours(db, b, [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "08:45" }))));
    expect(await ask(D(0))).toEqual({ why: "too_long", minutes: 50 });
    await as(OWN, (db) => setHours(db, b, [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "10:00" }))));
    expect(await ask(D(6))).toEqual({ why: "closed_day" });
    expect(await ask(D(0))).toEqual({ why: "nobody_on" });
    expect(await ask(D(-21))).toEqual({ why: "over" });
    const week = (ends: string) => as(OWN, (db) => setWeek(db, b, W, [doc.staffId], [{ staffId: doc.staffId, date: D(0), starts: "08:00", ends, kind: "work" }]));
    await week("08:30");
    expect(await ask(D(0))).toEqual({ why: "shift_short" });
    await week("10:00");
    expect(await ask(D(0))).toBeNull();
    expect((await free(D(0)))[0].startsAt.toISOString()).toBe(new Date(`${D(0)}T08:00:00+09:00`).toISOString());
    // a person of this branch only is nobody at another branch
    expect(await as(CS, (db) => noneWhy(db, { branchId: A.b1, versionId: consult.versionId, date: D(0), staffId: doc.staffId }))).toEqual({ why: "nobody_may", item: consult.itemId });
    const out = await as(OWN, (db) => startOutage(db, key(), { branchId: b, kind: "room", resourceId: room, from: `${D(0)} 00:00`, until: null, note: "AC mati" }));
    expect(await ask(D(0))).toEqual({ why: "place_out", kind: "room", code: "consultation" });
    await as(OWN, (db) => endOutage(db, key(), out.id, b));

    // One visit at 08.30 leaves no 50 minutes: the doctor is full. For the visit that moves, her own time is free.
    const pt = await patient(A);
    const mine = await as(CS, (db) => book(db, key(), { branchId: b, patientId: pt, versionId: consult.versionId, startsAt: new Date(`${D(0)}T08:30:00+09:00`), staffId: doc.staffId, channel: "phone" }));
    expect(await free(D(0))).toEqual([]);
    expect(await ask(D(0))).toEqual({ why: "staff_full" });
    const move = { branchId: b, versionId: consult.versionId, date: D(0), moving: mine.appointmentId };
    expect((await as(CS, (db) => slots(db, move))).length).toBeGreaterThan(0);
    expect(await as(CS, (db) => noneWhy(db, move))).toBeNull();
    // an appointment of another branch frees nothing and is not confirmed to exist
    expect(await code(as(FO, (db) => noneWhy(db, { ...move, branchId: A.b1 })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(CS, (db) => noneWhy(db, { ...move, moving: crypto.randomUUID() })))).toBe("ERR_NOT_FOUND");

    await h.admin.query(`update branches set closes_on = $2 where id = $1`, [b, D(-1)]);
    expect(await ask(D(0))).toEqual({ why: "branch_ends" });
  });

  it("a closure of part of the day that takes every start, or every start of the shift, is the reason", async () => {
    const d = D(8);
    const ask = (s: Service, staffId?: string) => as(FO, (db) => noneWhy(db, { branchId: A.b1, versionId: s.versionId, date: d, staffId }));
    const doc = await person(A, "doctor", A.b1);
    await as(OWN, (db) => setWeek(db, A.b1, plus(W, 7), [doc.staffId], [{ staffId: doc.staffId, date: d, starts: "09:00", ends: "12:00", kind: "work" }]));
    expect(await ask(consult)).toBeNull();
    await as(OWN, (db) => addClosure(db, A.b1, { date: d, from: "09:00", until: "12:30", reason: "Listrik padam" }));
    expect(await ask(consult)).toEqual({ why: "closure_shift", note: "Listrik padam" });
    await as(OWN, (db) => addClosure(db, A.b1, { date: d, from: "12:30", until: "20:00", reason: "Rapat" }));
    expect(await ask(consult)).toEqual({ why: "closure_part", minutes: 50, note: "Listrik padam, Rapat" });
    expect(await as(FO, (db) => slots(db, { branchId: A.b1, versionId: consult.versionId, date: d }))).toEqual([]);
  });

  it("a shift of today that has ended is over, not too short", async () => {
    // a clock that is far from midnight: Jayapura, or Jakarta while it is late there
    const local = (tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
    const tz = local("Asia/Jayapura") > "00:40" && local("Asia/Jayapura") < "22:30" ? "Asia/Jayapura" : "Asia/Jakarta";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
    const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'K4', 'K4', $2) returning id`, [A.tenantId, tz])).rows[0].id as string;
    await as(OWN, (db) => setServices(db, b, [consult.itemId]));
    await as(OWN, (db) => upsertRoom(db, b, { name: "Konsul K4", kind: "consultation" }));
    await as(OWN, (db) => setHours(db, b, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
    const doc = await person(A, "doctor", b);
    await h.admin.query(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, $4, '00:00', '00:30', 'work', $5)`, [A.tenantId, b, doc.staffId, today, OWN.staffId]);
    const q = { branchId: b, versionId: consult.versionId, date: today };
    expect(await as(CS, (db) => slots(db, q))).toEqual([]);
    expect(await as(CS, (db) => noneWhy(db, q))).toEqual({ why: "shift_over" });
  });

  it("a device that nobody booked is out while the doctor is free, not full; booked for the rest, it is both", async () => {
    const d = D(9);
    const [doc, other] = [await person(A, "doctor", A.b1), await person(A, "doctor", A.b1)];
    await as(OWN, (db) => setWeek(db, A.b1, plus(W, 7), [doc.staffId, other.staffId], [doc, other].map((x) => ({ staffId: x.staffId, date: d, starts: "09:00", ends: "13:00", kind: "work" as const }))));
    const q = { branchId: A.b1, versionId: laser.versionId, date: d, staffId: doc.staffId };
    const take = async (s: Service, time: string, p: P) => { const pt = await patient(A); await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: s.versionId, startsAt: at(d, time), staffId: p.staffId, channel: "phone" })); };
    await take(consult, "09:00", doc);
    expect(await as(FO, (db) => noneWhy(db, q))).toBeNull();
    const out = await as(OWN, (db) => startOutage(db, key(), { branchId: A.b1, kind: "device", resourceId: laserDev, from: `${d} 10:05`, until: `${d} 13:00`, note: "Servis" }));
    expect(await as(FO, (db) => slots(db, q))).toEqual([]);
    expect(await as(FO, (db) => noneWhy(db, q))).toEqual({ why: "place_out_free", kind: "device", code: "laser" });
    await as(OWN, (db) => endOutage(db, key(), out.id, A.b1));
    const half = await as(OWN, (db) => startOutage(db, key(), { branchId: A.b1, kind: "device", resourceId: laserDev, from: `${d} 10:05`, until: `${d} 11:00`, note: "Servis" }));
    await take(laser, "11:15", other);
    expect(await as(FO, (db) => noneWhy(db, q))).toEqual({ why: "place_full", kind: "device", code: "laser", out: true });
    await as(OWN, (db) => endOutage(db, key(), half.id, A.b1));
  });

  it("a closed branch says so, whatever else is put away already", async () => {
    const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, closes_on) values ($1, 'K5', 'K5', 'Asia/Makassar', $2) returning id`, [A.tenantId, D(-1)])).rows[0].id as string;
    const ask = () => as(CS, (db) => noneWhy(db, { branchId: b, versionId: consult.versionId, date: D(0) }));
    const noService = await ask();
    await h.admin.query(`insert into branch_services (tenant_id, branch_id, item_id) values ($1, $2, $3)`, [A.tenantId, b, consult.itemId]);
    const noRoom = await ask();
    await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Konsul K5', 'consultation')`, [A.tenantId, b]);
    expect([noService, noRoom, await ask()]).toEqual([1, 2, 3].map(() => ({ why: "branch_ends" }))); // the third: a room, and nobody who may
  });

  it("a shift of today whose last start has passed is over; a coming shift that never fitted is too short", async () => {
    // from the minute 00:25 on a visit of 50 minutes did fit into 00:00 to now + 30, and now + 55 is still today
    const local = (tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
    const tz = local("Asia/Jayapura") > "00:25" && local("Asia/Jayapura") < "23:00" ? "Asia/Jayapura" : "Asia/Jakarta";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
    const now = Number(local(tz).slice(0, 2)) * 60 + Number(local(tz).slice(3));
    const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'K6', 'K6', $2) returning id`, [A.tenantId, tz])).rows[0].id as string;
    await as(OWN, (db) => setServices(db, b, [consult.itemId]));
    await as(OWN, (db) => upsertRoom(db, b, { name: "Konsul K6", kind: "consultation" }));
    await as(OWN, (db) => setHours(db, b, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
    const [early, late] = [await person(A, "doctor", b), await person(A, "doctor", b)];
    const shift = (p: P, from: number, until: number) => h.admin.query(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, $4, $5, $6, 'work', $7)`,
      [A.tenantId, b, p.staffId, today, clock(from), clock(until), OWN.staffId]);
    const ask = (staffId?: string) => as(CS, (db) => noneWhy(db, { branchId: b, versionId: consult.versionId, date: today, staffId }));
    await shift(early, 0, now + 30);
    expect(await as(CS, (db) => slots(db, { branchId: b, versionId: consult.versionId, date: today }))).toEqual([]);
    expect(await ask()).toEqual({ why: "shift_over" });
    await shift(late, now + 35, now + 55);
    expect([await ask(), await ask(early.staffId), await ask(late.staffId)]).toEqual([{ why: "shift_short" }, { why: "shift_over" }, { why: "shift_short" }]);
  });

  it("a doctor recorded as out is away, also while the laser is taken; one who left is on no shift; a product is no service", async () => {
    const d = D(10);
    const [doc, other] = [await person(A, "doctor", A.b1), await person(A, "doctor", A.b1)];
    await as(OWN, (db) => setWeek(db, A.b1, plus(W, 7), [doc.staffId, other.staffId], [doc, other].map((x) => ({ staffId: x.staffId, date: d, starts: "09:00", ends: "11:00", kind: "work" as const }))));
    const ask = (s: Service, staffId?: string) => as(FO, (db) => noneWhy(db, { branchId: A.b1, versionId: s.versionId, date: d, staffId }));
    const pt = await patient(A);
    await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: laser.versionId, startsAt: at(d, "09:30"), staffId: other.staffId, channel: "phone" }));
    await h.admin.query(`insert into resource_outages (tenant_id, branch_id, kind, resource_id, starts_at, ends_at, recorded_by, recorded_as) values ($1, $2, 'staff', $3, $4, $5, $6, 'owner')`,
      [A.tenantId, A.b1, doc.staffId, at(d, "09:00"), at(d, "11:00"), OWN.staffId]);
    expect(await as(FO, (db) => slots(db, { branchId: A.b1, versionId: consult.versionId, date: d, staffId: doc.staffId }))).toEqual([]);
    expect([await ask(consult, doc.staffId), await ask(laser, doc.staffId)]).toEqual([{ why: "away" }, { why: "away" }]);

    // The last day is the day before: the shift that still stands in the roster is nobody's.
    const end = (p: P, t: Date) => h.admin.query(`update memberships m set effective_to = $2 from staff s where s.tenant_id = m.tenant_id and s.membership_id = m.id and s.id = $1`, [p.staffId, t]);
    await end(other, at(d, "00:00"));
    expect(await ask(consult, other.staffId)).toEqual({ why: "nobody_on" });
    await end(other, new Date());
    expect(await ask(consult, other.staffId)).toEqual({ why: "nobody_may", item: consult.itemId });

    // Only services carry minutes (catalog_publish), so a product is refused by both.
    const serum = await as(OWN, (db) => publish(db, { kind: "product", code: "SERUM-PAPAN" }, { name: "Serum Papan", tax_category: "taxable_goods", tax_basis: "Barang kena pajak", normal_price: 100_000 } as never, "Produk baru"));
    const q = { branchId: A.b1, versionId: serum.versionId, date: d };
    expect([await code(as(FO, (db) => slots(db, q))), await code(as(FO, (db) => noneWhy(db, q)))]).toEqual(["ERR_NOT_FOUND", "ERR_NOT_FOUND"]);
  });

  it("room out in the first half and laser in the second: never together, however full the doctor is", async () => {
    const d = D(11), doc = await person(A, "doctor", A.b1);
    await as(OWN, (db) => setWeek(db, A.b1, plus(W, 7), [doc.staffId], [{ staffId: doc.staffId, date: d, starts: "09:00", ends: "13:00", kind: "work" }]));
    for (const time of ["09:00", "10:00", "11:00", "12:00"]) {
      const pt = await patient(A);
      await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: consult.versionId, startsAt: at(d, time), staffId: doc.staffId, channel: "phone" }));
    }
    const ask = () => as(FO, (db) => noneWhy(db, { branchId: A.b1, versionId: laser.versionId, date: d, staffId: doc.staffId }));
    expect(await ask()).toEqual({ why: "staff_full" });
    const rooms = (await h.admin.query(`select id from rooms where branch_id = $1 and kind = 'treatment'`, [A.b1])).rows.map((r) => r.id as string);
    for (const [kind, id, from, until] of [...rooms.map((r) => ["room", r, "09:00", "11:00"]), ["device", laserDev, "11:00", "13:00"]]) {
      await h.admin.query(`insert into resource_outages (tenant_id, branch_id, kind, resource_id, starts_at, ends_at, recorded_by, recorded_as) values ($1, $2, $3, $4, $5, $6, $7, 'owner')`, [A.tenantId, A.b1, kind, id, at(d, from), at(d, until), OWN.staffId]);
    }
    expect(await ask()).toEqual({ why: "no_match" });
  });

  it("the last day of a branch is still open, and a branch closed before its last day has ended", async () => {
    const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, closes_on) values ($1, 'K7', 'K7', 'Asia/Jakarta', $2) returning id`, [A.tenantId, D(0)])).rows[0].id as string;
    await as(OWN, (db) => setServices(db, b, [consult.itemId]));
    await as(OWN, (db) => upsertRoom(db, b, { name: "Konsul K7", kind: "consultation" }));
    await as(OWN, (db) => setHours(db, b, [1, 2].map((weekday) => ({ weekday, opens: "09:00", closes: "12:00" }))));
    const doc = await person(A, "doctor", b);
    const ask = (date: string) => as(CS, (db) => noneWhy(db, { branchId: b, versionId: consult.versionId, date }));
    expect([await ask(D(0)), await ask(D(1))]).toEqual([{ why: "nobody_on" }, { why: "branch_ends" }]);
    await as(OWN, (db) => setWeek(db, b, W, [doc.staffId], [{ staffId: doc.staffId, date: D(0), starts: "09:00", ends: "12:00", kind: "work" }]));
    expect(await ask(D(0))).toBeNull();
    await h.admin.query(`update branches set closed_at = now() + interval '1 hour', closed_by = $2 where id = $1`, [b, OWN.staffId]);
    expect(await as(CS, (db) => slots(db, { branchId: b, versionId: consult.versionId, date: D(0) }))).toEqual([]);
    expect(await ask(D(0))).toEqual({ why: "branch_ends" });
  });

  it("four weeks of chance: a reason exactly when nothing is free, and 'full' only when the bookings are the cause", async () => {
    let seed = Number(process.env.NONE_WHY_SEED ?? 39); // mulberry32: the same weeks every time
    const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const upto = (k: number) => Math.floor(rnd() * k);
    const q15 = (i: number) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`;
    const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'K8', 'K8', 'Asia/Jakarta') returning id`, [A.tenantId])).rows[0].id as string;
    await as(OWN, (db) => setServices(db, b, [consult.itemId, facial.itemId, laser.itemId]));
    const places: ["room" | "device", string][] = [
      ["room", await as(OWN, (db) => upsertRoom(db, b, { name: "Konsul K8", kind: "consultation" }))], ["room", await as(OWN, (db) => upsertRoom(db, b, { name: "Tindakan K8", kind: "treatment" }))],
      ["device", await as(OWN, (db) => upsertDevice(db, b, { type: "laser", label: "Laser K8" }))]];
    await as(OWN, (db) => setHours(db, b, [1, 2, 3, 4, 5, 6].flatMap((weekday) => [{ weekday, opens: "09:00", closes: "12:00" }, { weekday, opens: "13:00", closes: "18:00" }])));
    const docs = [await person(A, "doctor", b), await person(A, "doctor", b)], nurse = await person(A, "nurse", b), all = [...docs, nurse];
    const days = Array.from({ length: 28 }, (_, i) => D(i)), booked = new Map<string, { id: string; s: Service; who: string }[]>();
    const services: [Service, P[]][] = [[consult, docs], [laser, docs], [facial, [nurse]]];
    const pt = await patient(A);
    for (const d of days) {
      for (const p of all) {
        const from = 34 + upto(30), until = Math.min(from + 2 + upto(18), 76); // from 08.30 on, half an hour to five hours
        if (rnd() < 0.8) for (const [x, y, kind] of [[from, until, "work"], ...(rnd() < 0.3 && until - from > 3 ? [[from + 1, from + 2 + upto(2), "break"]] : [])]) {
          await h.admin.query(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8)`, [A.tenantId, b, p.staffId, d, q15(x as number), q15(y as number), kind, OWN.staffId]);
        }
      }
      booked.set(d, []);
      for (let i = upto(7); i > 0; i--) {
        const [s] = services[upto(3)];
        const free = await as(CS, (db) => slots(db, { branchId: b, versionId: s.versionId, date: d }));
        if (free.length === 0) continue;
        const x = free[upto(free.length)];
        // each visit its own patient: one patient has one visit at a time
        const made = await as(CS, async (db) => book(db, key(), { branchId: b, patientId: i === 1 ? pt : await patient(A), versionId: s.versionId, startsAt: x.startsAt, staffId: x.staffId, channel: "phone" }));
        booked.get(d)!.push({ id: made.appointmentId, s, who: x.staffId });
      }
      if (rnd() < 0.35) {
        const from = 36 + upto(24);
        const [x, y] = rnd() < 0.2 ? [null, null] : [q15(from), q15(from + 4 + upto(16))];
        await h.admin.query(`insert into branch_closures (tenant_id, branch_id, closed_on, from_time, until_time, reason, created_by) values ($1, $2, $3, $4, $5, 'Acak', $6)`, [A.tenantId, b, d, x, y, OWN.staffId]);
      }
      if (rnd() < 0.15) await h.admin.query(`insert into staff_leave (tenant_id, branch_id, staff_id, kind, from_date, to_date, reason, created_by) values ($1, $2, $3, 'leave', $4, $4, 'Acak', $5)`, [A.tenantId, b, all[upto(3)].staffId, d, OWN.staffId]);
      for (const [kind, id] of [...places, ...all.map((p) => ["staff", p.staffId] as const)]) {
        if (rnd() > 0.3) continue;
        const from = 32 + upto(28);
        await h.admin.query(`insert into resource_outages (tenant_id, branch_id, kind, resource_id, starts_at, ends_at, recorded_by, recorded_as) values ($1, $2, $3, $4, $5, $6, $7, 'owner')`, [A.tenantId, b, kind, id, at(d, q15(from)), at(d, q15(from + 4 + upto(24))), OWN.staffId]);
      }
    }
    const FULL = ["staff_full", "place_full", "place_out_free"];
    const seen: Record<string, number> = {}, wrong: string[] = [];
    await as(CS, async (db) => {
      for (const d of days) {
        for (const [s, people] of services) {
          for (const staffId of [undefined, ...people.map((p) => p.staffId)]) {
            const q = { branchId: b, versionId: s.versionId, date: d, staffId };
            const none = (await slots(db, q)).length === 0, w = await noneWhy(db, q);
            const empty = none && (await openings(db, { ...q, from: d, to: d, moving: booked.get(d)!.map((x) => x.id) })).starts.length === 0; // nothing even without the bookings
            seen[w?.why ?? "free"] = (seen[w?.why ?? "free"] ?? 0) + 1;
            if (none !== (w !== null) || (w && w.why !== "no_match" && FULL.includes(w.why) === empty)) wrong.push(`${d} ${s.minutes} ${staffId ? "one" : "any"}: none ${none}, empty ${empty}, ${JSON.stringify(w)}`);
          }
        }
        for (const x of booked.get(d)!) {
          for (const staffId of [undefined, x.who]) {
            const q = { branchId: b, versionId: x.s.versionId, date: d, staffId, moving: x.id };
            const none = (await slots(db, q)).length === 0, w = await noneWhy(db, q);
            seen[`move ${w?.why ?? "free"}`] = (seen[`move ${w?.why ?? "free"}`] ?? 0) + 1;
            if (none !== (w !== null)) wrong.push(`${d} ${x.s.minutes} move ${staffId ? "one" : "any"}: none ${none}, ${JSON.stringify(w)}`);
          }
        }
      }
    });
    if (process.env.NONE_WHY_SEED) console.log(JSON.stringify(seen));
    expect(wrong).toEqual([]);
    expect(Object.keys(seen).length, JSON.stringify(seen)).toBeGreaterThan(10);
  });
});
