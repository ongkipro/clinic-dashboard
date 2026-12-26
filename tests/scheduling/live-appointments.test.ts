// HYG-AUDIT-117: the writers that met a live appointment without saying so, on PostgreSQL through the module functions and the real
// server actions (only the request layer is replaced). A walk-in for a patient booked here today is refused `has_appointment` and names
// the booking; `separate` opens another visit. A closure over live appointments is refused `appointment_conflict` with the list; the
// explicit answer still records it. Ending a membership or removing a role goes through (IAM-16) and names the appointments left behind.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { addClosure, weeklyHours } from "../../src/modules/org/branches/branches";
import { renderedContext } from "../../src/modules/org/context/context";
import { type ActingContext, assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { leftNow } from "../../src/modules/org/staff/leaving";
import { resourcesDown } from "../../src/modules/scheduling/appointments/appointments";
import { conflictsOf } from "../../src/modules/scheduling/appointments/conflicts";
import { addLeave, decideLeaveRequest, sendLeaveRequest } from "../../src/modules/scheduling/rosters/rosters";
import { walkIn } from "../../src/modules/visits/queue/queue";
import { checkIn } from "../../src/modules/visits/visits";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)
const io = vi.hoisted(() => ({ ctx: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }),
  appPool: async () => io.pool,
}));
const { walkInAction } = await import("../../src/app/(app)/antrean/actions");
const { addClosureAction, hoursAction } = await import("../../src/app/(app)/pengaturan/cabang/actions");
const { addLeaveAction, decideRequestAction } = await import("../../src/app/(app)/jadwal-staf/actions");
const { endMembershipAction, removeRoleAction } = await import("../../src/modules/org/staff/actions");

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string; wit: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "admin_pusat"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Janji Hidup Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string, tz = "Asia/Jakarta") => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, c, tz])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2"), wit: await br("KJ", "Asia/Jayapura") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`live${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Janji ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const bs = WIDE.includes(role) ? [] : branches.length ? branches : [t.b1];
  for (const b of bs) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: bs[0] };
}
const ctxOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctxOf(p), fn);
const reason = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.message}`));
const key = () => crypto.randomUUID();
async function form(p: P, fields: Record<string, string>): Promise<FormData> {
  const c = (await ctxOf(p)) as ActingContext;
  io.ctx = c;
  const f = new FormData();
  const r = renderedContext(c);
  f.set("ctx_t", r.t); f.set("ctx_r", r.r); f.set("ctx_b", r.b);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}
async function patient(t: T, name = "Pasien Janji"): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`,
    [t.tenantId, name, t.b1],
  )).rows[0].id as string;
}

let A: T;
let B: T;
let OWN: P; let MGR: P; let MGR2: P; let FO: P; let BOWN: P; let BFO: P;
let version: string;

// An appointment at an exact instant (a fixture: booking refuses the past and needs a roster).
async function appt(t: T, o: { reserved?: boolean; patient?: string; staff?: string; branch?: string; start: Date; minutes?: number; state?: string; hold?: Date }): Promise<string> {
  const staff = o.staff ?? (await person(t, "doctor", o.branch ?? t.b1)).staffId;
  const pt = o.patient ?? (await patient(t));
  await h.admin.query(`alter table appointments disable trigger appointments_guard`);
  try {
    const id = (await h.admin.query(
      `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until, channel, created_by, created_as,
                                 state_changed_at, state_changed_by, state_reason)
       select $1, $2, $3, $4, $5, $6, $7, $8, $9, 'phone', $5, 'fo_cashier', case when x.later then now() end, case when x.later then $5::uuid end,
              case when $8 = 'cancelled' then 'Fixture batal' end
         from (select $8 not in ('held', 'booked') as later) x returning id`,
      [t.tenantId, o.branch ?? t.b1, pt, version, staff, o.start, new Date(o.start.getTime() + (o.minutes ?? 30) * 60_000), o.state ?? "booked", o.hold ?? null],
    )).rows[0].id as string;
    // the time of the performer, which a booking always holds (read by Janji Terdampak)
    if (o.reserved) {
      await h.admin.query(`alter table resource_reservations disable trigger resource_reservations_guard`);
      await h.admin.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) select tenant_id, branch_id, id, 'staff', performer_staff_id, starts_at, ends_at from appointments where id = $1`, [id]);
      await h.admin.query(`alter table resource_reservations enable always trigger resource_reservations_guard`);
    }
    return id;
  } finally {
    await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
  }
}
const now15 = () => new Date(Math.floor(Date.now() / 900_000) * 900_000);
const localDay = (days: number, tz = "Asia/Jakarta") => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(Date.now() + days * 86_400_000));
const at = (date: string, hhmm: string, off = "+07:00") => new Date(`${date}T${hhmm}:00${off}`);
const audit = async (id: string) => (await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [id])).rows.map((r) => r.reason_code as string);
const closuresOn = async (branch: string, date: string) => Number((await h.admin.query(`select count(*) from branch_closures where branch_id = $1 and closed_on = $2::date`, [branch, date])).rows[0].count);

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); MGR = await person(A, "manager", A.b1); MGR2 = await person(A, "manager", A.b2); FO = await person(A, "fo_cashier", A.b1);
  BOWN = await person(B, "owner"); BFO = await person(B, "fo_cashier", B.b1);
  const FH = await person(A, "facility_head", A.b1);
  const v = await as(OWN, (db) => publish(db, { kind: "service", code: "KONSUL" }, {
    name: "Konsultasi", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 150_000, category: "consultation",
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "I", contraindications: "K", consent_template: "T", delegation: "Dokter",
    aftercare_text: "A", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }],
  } as never, "Layanan baru"));
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  version = v.versionId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("a walk-in for a patient booked here today", () => {
  it("is refused has_appointment and writes nothing; the booking can still be checked in", async () => {
    const pt = await patient(A);
    const ap = await appt(A, { patient: pt, start: now15() });
    expect(await reason(as(FO, (db) => walkIn(db, key(), pt, null)))).toBe("ERR_VERSION_CONFLICT:has_appointment");
    // the signature the previous image calls refuses too
    expect(await reason(as(FO, (db) => db.query(`select visit_walk_in($1, null::uuid)`, [pt])))).toBe("raw:ERR_VERSION_CONFLICT: has_appointment");
    expect((await h.admin.query(`select 1 from visits where patient_id = $1`, [pt])).rowCount).toBe(0);
    expect((await as(FO, (db) => checkIn(db, key(), ap))).visitId).toBeTruthy();
  });

  it("separate opens another visit, audited as such, under the same key the refusal left free; the booking is untouched", async () => {
    const pt = await patient(A);
    const ap = await appt(A, { patient: pt, start: now15(), state: "confirmed" });
    const k = key();
    expect(await reason(as(FO, (db) => walkIn(db, k, pt, null)))).toBe("ERR_VERSION_CONFLICT:has_appointment");
    const w = await as(FO, (db) => walkIn(db, k, pt, null, true));
    expect(await audit(w.visitId)).toEqual(["visit_walk_in_separate"]);
    expect((await h.admin.query(`select kind, appointment_id from visits where id = $1`, [w.visitId])).rows[0]).toEqual({ kind: "walk_in", appointment_id: null });
    expect((await h.admin.query(`select state from appointments where id = $1`, [ap])).rows[0].state).toBe("confirmed");
    // one open visit per patient still holds
    expect(await reason(as(FO, (db) => walkIn(db, key(), pt, null, true)))).toBe("ERR_VERSION_CONFLICT:already_open");
  });

  it("another day, another branch or a finished booking does not stand in the way", async () => {
    const other = await patient(A);
    await appt(A, { patient: other, start: new Date(now15().getTime() + 86_400_000) });
    await appt(A, { patient: other, start: now15(), minutes: 15, branch: A.b2 }); // ends by midnight at the latest: the case of Jam Buka below saves 00.00 to 24.00 for this branch
    await appt(A, { patient: other, start: now15(), state: "no_show" });
    const w = await as(FO, (db) => walkIn(db, key(), other, null));
    expect(await audit(w.visitId)).toEqual(["visit_walk_in"]);
  });

  it("before the check-in window the action says from when Pasien Datang opens", async () => {
    const pt = await patient(A);
    const start = at(localDay(0), "23:59");
    await appt(A, { patient: pt, start });
    const s = await walkInAction({}, await form(FO, { key: key(), patient: pt }));
    const open = Date.now() >= start.getTime() - 2 * 3_600_000; // DEC-057
    expect(s.booking).toMatchObject({ time: "23.59", from: "21.59", open });
    expect(s.error).toContain(open ? "tekan Pasien Datang" : "baru bisa mulai jam 21.59");
  });

  it("the Antrean action names the booking; separate=1 opens the visit; another tenant finds no patient", async () => {
    const pt = await patient(A);
    const ap = await appt(A, { patient: pt, start: now15() });
    const s = await walkInAction({}, await form(FO, { key: key(), patient: pt }));
    expect(s.number).toBeUndefined();
    expect(s.booking).toMatchObject({ patient: pt, appointment: ap, service: "Konsultasi", open: true });
    expect(s.error).toMatch(/^Pasien ini punya janji hari ini jam \d\d\.\d\d \(Konsultasi\)\. Buka Hari Ini lalu tekan Pasien Datang/);
    const t = await walkInAction(s, await form(FO, { key: key(), patient: pt, separate: "1" }));
    expect(t).toMatchObject({ ok: "Kunjungan dibuka.", number: expect.any(String) });
    expect(await reason(as(BFO, (db) => walkIn(db, key(), pt, null, true)))).toBe("ERR_NOT_FOUND:patient not found");
    const b = await walkInAction({}, await form(BFO, { key: key(), patient: pt, separate: "1" }));
    expect(b.error).toBeDefined();
    expect(b.booking).toBeUndefined();
  });
});

describe("a closure over live appointments", () => {
  it("full day: refused appointment_conflict and not saved; the explicit answer records it, audited; the appointment is unchanged", async () => {
    const D = localDay(20);
    const ap = await appt(A, { start: at(D, "10:00") });
    expect(await reason(as(MGR, (db) => addClosure(db, A.b1, { date: D, reason: "Renovasi" })))).toBe("ERR_VERSION_CONFLICT:appointment_conflict");
    expect(await reason(as(MGR, (db) => db.query(`select branch_closure_add($1, $2::date, null, null, 'Renovasi')`, [A.b1, D])))).toBe("raw:ERR_VERSION_CONFLICT: appointment_conflict");
    expect(await closuresOn(A.b1, D)).toBe(0);
    const id = await as(MGR, (db) => addClosure(db, A.b1, { date: D, reason: "Renovasi", overAppointments: true }));
    expect(await audit(id)).toEqual(["branch_closure_over_appointments", "branch_closures"]);
    expect((await h.admin.query(`select state from appointments where id = $1`, [ap])).rows[0].state).toBe("booked");
  });

  it("a time range conflicts only where it overlaps; an invalid closure keeps its own answer; no conflict is audited as before", async () => {
    const D = localDay(21);
    await appt(A, { start: at(D, "10:00") }); // 10:00-10:30
    const add = (from: string, until: string) => as(MGR, (db) => addClosure(db, A.b1, { date: D, from, until, reason: "Rapat" }));
    expect(await reason(add("10:15", "11:00"))).toBe("ERR_VERSION_CONFLICT:appointment_conflict");
    expect(await reason(add("09:00", "10:01"))).toBe("ERR_VERSION_CONFLICT:appointment_conflict");
    expect(await audit(await add("09:00", "10:00"))).toEqual(["branch_closures"]);
    expect(await reason(add("10:30", "24:00"))).toBe("ok");
    expect(await reason(as(MGR, (db) => addClosure(db, A.b1, { date: D, from: "10:10", reason: "Rapat" })))).toBe("ERR_INVALID_INPUT:branch_closures_range_check");
  });

  it("cancelled bookings and expired holds never block; a live hold does; days are the branch's own (WIT)", async () => {
    const D = localDay(22);
    await appt(A, { start: at(D, "10:00"), state: "cancelled" });
    await appt(A, { start: at(D, "11:00"), state: "held", hold: new Date(Date.now() - 60_000) });
    expect(await reason(as(MGR, (db) => addClosure(db, A.b1, { date: D, reason: "Libur" })))).toBe("ok");
    const E = localDay(23);
    await appt(A, { start: at(E, "11:00"), state: "held", hold: new Date(Date.now() + 600_000) });
    expect(await reason(as(MGR, (db) => addClosure(db, A.b1, { date: E, reason: "Libur" })))).toBe("ERR_VERSION_CONFLICT:appointment_conflict");
    const J = localDay(24, "Asia/Jayapura"); // 08:00 WIT is still the day before in UTC
    const before = localDay(23, "Asia/Jayapura");
    await appt(A, { branch: A.wit, start: at(J, "08:00", "+09:00") });
    expect(await reason(as(OWN, (db) => addClosure(db, A.wit, { date: before, reason: "Libur" })))).toBe("ok");
    expect(await reason(as(OWN, (db) => addClosure(db, A.wit, { date: J, reason: "Libur" })))).toBe("ERR_VERSION_CONFLICT:appointment_conflict");
  });

  it("the Cabang action lists the appointments inside the closed hours and keeps the form; tetap=1 saves", async () => {
    const D = localDay(25);
    const inside = await appt(A, { start: at(D, "10:00"), patient: await patient(A, "Pasien Terdampak") });
    await appt(A, { start: at(D, "15:00") });
    const fields = { branch: A.b1, date: D, from: "09:00", until: "12:00", reason: "Listrik padam" };
    const s = await addClosureAction({}, await form(MGR, fields));
    expect(s.error).toMatch(/Masih ada janji temu/);
    expect(s.values).toMatchObject({ date: D, reason: "Listrik padam" });
    expect(s.conflicts).toEqual([expect.objectContaining({ id: inside, time: "10.00–10.30 WIB", patient: "Pasien Terdampak", service: "Konsultasi" })]);
    // booked while the list was open, or the list could not be read: the new list first, nothing is saved
    const later = await appt(A, { start: at(D, "11:00"), patient: await patient(A, "Baru Dipesan") });
    for (const shown of [inside, ""]) {
      const again = await addClosureAction(s, await form(MGR, { ...fields, tetap: "1", shown }));
      expect(again.ok).toBeUndefined();
      expect(again.conflicts?.map((c) => c.id)).toEqual([inside, later]);
    }
    expect((await h.admin.query(`select 1 from branch_closures where branch_id = $1 and closed_on = $2::date`, [A.b1, D])).rowCount).toBe(0);
    expect((await addClosureAction(s, await form(MGR, { ...fields, tetap: "1", shown: `${inside},${later}` }))).ok).toMatch(/^Libur ditambahkan\. Janji temu/);
  });

  it("lists what the database refused for: the midnight hour, and appointments that cross midnight into or out of the closure", async () => {
    const D = localDay(27);
    const pt = (name: string) => patient(A, name);
    await appt(A, { start: at(localDay(26), "23:30"), minutes: 60, patient: await pt("Lintas Masuk") }); // until 00:30 on D
    await appt(A, { start: at(D, "00:30"), patient: await pt("Tengah Malam") });
    await appt(A, { start: at(D, "23:30"), minutes: 60, patient: await pt("Lintas Keluar") }); // until 00:30 the day after
    const names = async (fields: Record<string, string>) =>
      ((await addClosureAction({}, await form(MGR, { branch: A.b1, date: D, reason: "Listrik padam", ...fields }))).conflicts ?? []).map((c) => c.patient);
    expect(await names({ from: "00:00", until: "12:00" })).toEqual(["Lintas Masuk", "Tengah Malam"]);
    expect(await names({ from: "23:00", until: "23:59" })).toEqual(["Lintas Keluar"]);
    expect(await names({})).toEqual(["Lintas Masuk", "Tengah Malam", "Lintas Keluar"]);
    expect(await names({ from: "12:00", until: "13:00" })).toEqual([]);
    // an appointment that has ended never blocks a closure, so it is not listed either
    const past = localDay(-2);
    await appt(A, { start: at(past, "10:00") });
    expect(await as(MGR, (db) => conflictsOf(db, { branch: A.b1, from: past, to: past, closed: { from: null, until: null } }))).toEqual([]);
    expect(await as(MGR, (db) => conflictsOf(db, { branch: A.b1, from: past, to: past }))).toEqual([]); // nor under a roster or a leave
  });

  it("a leave longer than the calendar's 62 days still names the appointment that blocks it", async () => {
    await appt(A, { start: at(localDay(95), "10:00"), patient: await patient(A, "Cuti Panjang") });
    const list = await as(MGR, (db) => conflictsOf(db, { branch: A.b1, from: localDay(31), to: localDay(120) }));
    expect(list.map((c) => c.patient)).toContain("Cuti Panjang");
  });

  it("Selesai 24.00, which the time picker offers, closes until midnight; no other field or minute takes it", async () => {
    const D = localDay(28);
    await appt(A, { start: at(D, "23:30"), patient: await patient(A, "Janji Malam") }); // until 24:00
    await appt(A, { start: at(localDay(29), "00:00"), patient: await patient(A, "Hari Berikutnya") });
    const fields = { branch: A.b1, date: D, from: "20:00", until: "24:00", reason: "Listrik padam" };
    const s = await addClosureAction({}, await form(MGR, fields));
    expect(s.conflicts?.map((c) => c.patient)).toEqual(["Janji Malam"]);
    expect((await addClosureAction(s, await form(MGR, { ...fields, tetap: "1", shown: s.conflicts!.map((c) => c.id).join(",") }))).ok).toMatch(/^Libur ditambahkan/);
    expect((await h.admin.query(`select until_time::text as u from branch_closures where branch_id = $1 and closed_on = $2::date`, [A.b1, D])).rows).toEqual([{ u: "24:00:00" }]);
    for (const bad of [{ from: "24:00", until: "24:00" }, { from: "20:00", until: "24:30" }]) {
      expect((await addClosureAction({}, await form(MGR, { ...fields, ...bad }))).error).toMatch(/^Tulis jam/);
    }
  });

  it("a saved Jam Buka names the live appointments it leaves outside, and moves none; hours that hold them all say nothing", async () => {
    const D = localDay(30);
    const branch = A.b2; // another case has a booking here now, so the count is not pinned
    const early = await appt(A, { branch, start: at(D, "08:00"), patient: await patient(A, "Janji Pagi") });
    await appt(A, { branch, start: at(D, "10:00"), patient: await patient(A, "Janji Siang") });
    await appt(A, { branch, start: at(D, "07:00"), state: "cancelled" });
    const week = (open: string, close: string) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].flatMap((d) => [[`h_${d}_0_open`, open], [`h_${d}_0_close`, close]]));
    const s = await hoursAction({}, await form(MGR2, { branch, ...week("09:00", "17:00") }));
    expect(s.error).toBeUndefined();
    expect(s.conflicts?.filter((c) => ["Janji Pagi", "Janji Siang"].includes(c.patient))).toEqual([expect.objectContaining({ id: early, time: "08.00–08.30 WIB", href: `/jadwal/${early}?aksi=ubah` })]);
    expect(s.ok).toMatch(/^Jam buka tersimpan\. Ada \d+ janji temu dalam 60 hari ke depan di luar jam buka ini\./);
    expect((await h.admin.query(`select state from appointments where id = $1`, [early])).rows[0].state).toBe("booked");
    expect(await hoursAction({}, await form(MGR2, { branch, ...week("00:00", "24:00") }))).toMatchObject({ ok: "Jam buka tersimpan." });
  });

  it("two people at once: Jam Buka saved over somebody else's change is refused; the same sending twice is not", async () => {
    const week = (open: string, close: string) => Object.fromEntries([1, 2, 3].flatMap((d) => [[`h_${d}_0_open`, open], [`h_${d}_0_close`, close]]));
    const now = async () => JSON.stringify(await as(MGR2, (db) => weeklyHours(db, A.b2)));
    const seen = await now();
    const mine = async () => form(MGR2, { branch: A.b2, seen, ...week("10:00", "19:00") });
    expect((await hoursAction({}, await mine())).ok).toMatch(/^Jam buka tersimpan/);
    expect((await hoursAction({}, await mine())).ok).toMatch(/^Jam buka tersimpan/);
    const stands = await now();
    expect((await hoursAction({}, await form(MGR2, { branch: A.b2, seen, ...week("08:00", "12:00") }))).error).toMatch(/baru saja diubah orang lain/);
    expect(await now()).toBe(stands);
    expect((await hoursAction({}, await form(MGR2, { branch: A.b2, seen: stands, ...week("00:00", "24:00") }))).ok).toMatch(/^Jam buka tersimpan/);
  });

  it("the override gives no one more authority: another branch's manager, the front office and another tenant stay refused", async () => {
    const D = localDay(26);
    const c = { date: D, reason: "Libur", overAppointments: true };
    expect(await reason(as(MGR2, (db) => addClosure(db, A.b1, c)))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await reason(as(FO, (db) => addClosure(db, A.b1, c)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await reason(as(BOWN, (db) => addClosure(db, A.b1, c)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await closuresOn(A.b1, D)).toBe(0);
  });
});

describe("sick on a day with booked patients (0472)", () => {
  const leaves = async (staff: string) => (await h.admin.query(`select kind from staff_leave where staff_id = $1 and cancelled_at is null`, [staff])).rows.map((r) => r.kind as string);
  it("Catat lists the patients first; Tetap Catat records it, audited, moves nobody, and the patients stand in Janji Terdampak", async () => {
    const D = localDay(40);
    const doc = await person(A, "doctor", A.b1);
    const first = await appt(A, { start: at(D, "10:00"), staff: doc.staffId, reserved: true, patient: await patient(A, "Pasien Dokter Sakit") });
    const fields = { branch: A.b1, staff: doc.staffId, kind: "sick", from: D, to: D, reason: "Demam" };
    const s = await addLeaveAction({}, await form(MGR, fields));
    expect(s.error).toMatch(/Tetap/);
    expect(s.conflicts?.map((c) => c.id)).toEqual([first]);
    expect(await leaves(doc.staffId)).toEqual([]);
    // booked while the list was open: the new list first, nothing is saved
    const later = await appt(A, { start: at(D, "11:00"), staff: doc.staffId, reserved: true, patient: await patient(A, "Baru Dipesan") });
    for (const shown of [first, ""]) {
      const again = await addLeaveAction(s, await form(MGR, { ...fields, tetap: "1", shown }));
      expect(again.conflicts?.map((c) => c.id)).toEqual([first, later]);
      expect(await leaves(doc.staffId)).toEqual([]);
    }
    const ok = await addLeaveAction(s, await form(MGR, { ...fields, tetap: "1", shown: `${first},${later}` }));
    expect(ok.ok).toMatch(/Janji pasiennya belum berubah/);
    expect(ok.affected).toContain("/jadwal/terdampak?");
    expect(await leaves(doc.staffId)).toEqual(["sick"]);
    const id = (await h.admin.query(`select id from staff_leave where staff_id = $1`, [doc.staffId])).rows[0].id as string;
    expect(await audit(id)).toEqual(["leave_added", "leave_over_appointments"]);
    expect((await h.admin.query(`select state from appointments where id = any($1)`, [[first, later]])).rows.map((r) => r.state)).toEqual(["booked", "booked"]);
    expect((await as(FO, (db) => resourcesDown(db, A.b1))).find((x) => x.id === doc.staffId)).toMatchObject({ kind: "staff", cause: "away", count: 2 });
    expect(await as(MGR2, (db) => resourcesDown(db, A.b2))).toEqual([]);
    // the second press: said once, stored once
    expect((await addLeaveAction(ok, await form(MGR, { ...fields, tetap: "1", shown: `${first},${later}` }))).error).toMatch(/sudah tercatat/);
    expect(await leaves(doc.staffId)).toEqual(["sick"]);
  });
  it("a planned Cuti is still refused, also with the answer; without booked patients nothing extra is audited", async () => {
    const D = localDay(41);
    const doc = await person(A, "doctor", A.b1);
    const id = await appt(A, { start: at(D, "10:00"), staff: doc.staffId });
    const s = await addLeaveAction({}, await form(MGR, { branch: A.b1, staff: doc.staffId, kind: "leave", from: D, to: D, reason: "Liburan", tetap: "1", shown: id }));
    expect(s.error).toMatch(/Pindahkan atau batalkan/);
    expect(await leaves(doc.staffId)).toEqual([]);
    const free = await as(MGR, (db) => addLeave(db, { branchId: A.b1, staffId: doc.staffId, kind: "sick", from: localDay(42), to: localDay(42), reason: "Demam", overAppointments: true }));
    expect(await audit(free)).toEqual(["leave_added"]);
  });
  it("Tetap Setujui does the same for a leave the staff member asked for", async () => {
    const D = localDay(43);
    const doc = await person(A, "doctor", A.b1);
    const booked = await appt(A, { start: at(D, "10:00"), staff: doc.staffId });
    const id = await as(doc, (db) => sendLeaveRequest(db, { branchId: A.b1, kind: "sick", from: D, to: D, note: null }));
    const s = await decideRequestAction({}, await form(MGR, { id, branch: A.b1, answer: "setuju" }));
    expect(s.conflicts?.map((c) => c.id)).toEqual([booked]);
    expect((await decideRequestAction(s, await form(MGR, { id, branch: A.b1, answer: "setuju", tetap: "1", shown: "" }))).conflicts).toHaveLength(1);
    expect((await decideRequestAction(s, await form(MGR, { id, branch: A.b1, answer: "setuju", tetap: "1", shown: booked }))).ok).toMatch(/disetujui.*Janji Terdampak/);
    expect(await leaves(doc.staffId)).toEqual(["sick"]);
  });
  it("the answer gives no one more authority: another branch's manager, the front office and another clinic stay refused", async () => {
    const D = localDay(44);
    const doc = await person(A, "doctor", A.b1);
    await appt(A, { start: at(D, "10:00"), staff: doc.staffId });
    const id = await as(doc, (db) => sendLeaveRequest(db, { branchId: A.b1, kind: "sick", from: D, to: D, note: null }));
    for (const p of [MGR2, FO, BOWN]) {
      expect(await reason(as(p, (db) => addLeave(db, { branchId: A.b1, staffId: doc.staffId, kind: "sick", from: D, to: D, reason: "Demam", overAppointments: true })))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
      expect(await reason(as(p, (db) => decideLeaveRequest(db, id, true, null, true)))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    }
    expect(await leaves(doc.staffId)).toEqual([]);
  });
});

describe("ending access with appointments left behind", () => {
  it("Akhiri Keanggotaan goes through and names them; without any, the plain answer", async () => {
    const doc = await person(A, "doctor", A.b1);
    await appt(A, { staff: doc.staffId, start: at(localDay(11), "10:00") });
    await appt(A, { staff: doc.staffId, start: at(localDay(10), "10:00") });
    await appt(A, { staff: doc.staffId, start: at(localDay(9), "10:00"), state: "cancelled" });
    expect(await as(OWN, (db) => leftNow(db, doc.staffId))).toEqual({ counts: [], appointments: 0, first: null }); // still working there
    const s = await endMembershipAction({}, await form(OWN, { key: key(), staff: doc.staffId }));
    expect(s.ok).toMatch(/^Keanggotaan diakhiri\. Semua sesinya dicabut\. Masih ada 2 janji temu mendatang .* di K1\. Buka Pekerjaan yang Ditinggalkan di halaman staf ini untuk mengganti petugasnya\.$/);
    expect((await h.admin.query(`select 1 from memberships m join staff s on s.membership_id = m.id where s.id = $1 and m.effective_to is not null`, [doc.staffId])).rowCount).toBe(1);
    const idle = await person(A, "doctor", A.b1);
    expect((await endMembershipAction({}, await form(OWN, { key: key(), staff: idle.staffId }))).ok).toBe("Keanggotaan diakhiri. Semua sesinya dicabut.");
    // another tenant's owner sees none of it
    await expect(as(BOWN, (db) => leftNow(db, doc.staffId))).rejects.toMatchObject({ code: "ERR_NOT_FOUND" });
  });

  it("Cabut Peran names them once no clinical role is left at that branch", async () => {
    const doc = await person(A, "doctor", A.b1);
    const bc = await assignRole(h.admin, { tenantId: A.tenantId, staffId: doc.staffId, role: "bc" });
    await assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: bc, branchId: A.b1 });
    await appt(A, { staff: doc.staffId, start: at(localDay(12), "10:00") });
    expect((await removeRoleAction({}, await form(OWN, { key: key(), staff: doc.staffId, role: "bc" }))).ok).toBe("Peran dicabut.");
    expect((await removeRoleAction({}, await form(OWN, { key: key(), staff: doc.staffId, role: "doctor" }))).ok).toMatch(/^Peran dicabut\. Masih ada 1 janji temu/);
  });
});
