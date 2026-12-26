// The appointment pages (0201; PLAN ranks 17, 18, 19; UX-5, PR-6, PR-22, PR-83, PR-48, BILL-13). Done when:
// 17: another branch's id is not found; the DP result shown is the one that happens, else nothing changes; a repeated submit is one booking.
// 18: requesting leave with 3 bookings lists those 3; nothing moves or is sent without a click.
// 19: an expired permit shows a warning at booking (the booking stays possible); the treatment block is unchanged.
// Plus roles, tenants, idempotency, and that the migration only adds the declared functions. Synthetic data (MIG-2).
import { forfeitTerms } from "../cashier/dp-forfeit";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { MIGRATIONS_FOLDER, runMigrations } from "../../src/db/migrate";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { receiveDeposit } from "../../src/modules/cashier/deposits/deposits";
import { publish } from "../../src/modules/catalog/catalog";
import { setDeviceActive, setHours, setRoomActive, setServices, upsertDevice, upsertRoom } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { recordEntry } from "../../src/modules/safety/safety";
import {
  affectedAppointments, appointmentDetail, cancelAppointmentShown, cancelByClinicShown, confirmAttendance, markNoShow, permitsExpired, permitsNotValid, rescheduleShown, resourcesDown,
} from "../../src/modules/scheduling/appointments/appointments";
import { book, slots } from "../../src/modules/scheduling/booking/booking";
import { addLeave, setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { changeSetting } from "../../src/modules/settings/settings";
import { migrationsUpTo } from "../db/migrations-up-to";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(name = "PT Janji Sintetis", tz = "Asia/Jakarta"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, c, tz])).rows[0].id as string;
  return { tenantId, b1: await br("DP1"), b2: await br("DP2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`jp${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Janji ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const bs = TENANT_WIDE.includes(role) ? [] : branches.length ? branches : [t.b1];
  for (const b of bs) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: bs[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const localDay = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + days * 86_400_000));
const monday = (d: string) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
};

async function patient(t: T, name = "Pasien DP"): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`,
    [t.tenantId, name, t.b1],
  )).rows[0].id as string;
}

let A: T; let B: T;
let OWN: P; let FH: P; let MGR: P; let FO: P; let FO2: P; let FIN: P; let CS: P; let BC: P; let DOC: P; let DOC2: P; let DOC3: P; let BFO: P; let AP: P; let NUR: P; let THE: P; let MGR2: P;
let svc: { itemId: string; versionId: string }; // DP Rp200,000 on a Rp500,000 exempt consultation
let nodp: { itemId: string; versionId: string };

async function service(t: { own: P; fh: P }, code: string, f: Record<string, unknown>) {
  const v = await as(t.own, (db) => publish(db, { kind: "service", code }, {
    name: `Layanan ${code}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation",
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter",
    aftercare_text: "Perawatan setelah tindakan", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }], ...f,
  } as never, "Layanan baru"));
  if (v.approvalId) await as(t.fh, (db) => decideApproval(db, v.approvalId!, true));
  return { itemId: v.itemId, versionId: v.versionId };
}
async function setupBranch(t: T, own: P, doctors: string[], services: string[], branch = t.b1, today = localDay(0)) {
  await as(own, (db) => setHours(db, branch, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "23:45" }))));
  await as(own, (db) => upsertRoom(db, branch, { name: `Konsul ${branch.slice(0, 4)}`, kind: "consultation" }));
  await as(own, (db) => setServices(db, branch, services));
  for (const week of [...new Set([0, 1, 2, 7, 8].map((d) => monday(localDay(d))))]) {
    // Only today and later can be rostered (roster_set_week refuses a past shift).
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => { const x = new Date(`${week}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + i); return x.toISOString().slice(0, 10); })
      .filter((d) => d >= today);
    if (!days.length) continue;
    await as(own, (db) => setWeek(db, branch, week, doctors, days.flatMap((d) => doctors.map((s) => ({ staffId: s, date: d, starts: "00:00", ends: "23:45", kind: "work" as const })))));
  }
}
const dpOn = (own: P, on = true, hours = 24) => as(own, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: on, batas_ubah: hours }, reason: "Uji DP" }));

// A booked appointment starting at `start` (the admin connection; resources reserved so reschedule and release work).
async function appointment(t: T, pt: string, start: Date, doc: P, versionId = svc.versionId, state = "booked", branch = t.b1) {
  const e = new Date(start.getTime() + 30 * 60_000);
  const room = (await h.admin.query(`select id from rooms where tenant_id = $1 and branch_id = $2 order by created_at, id limit 1`, [t.tenantId, branch])).rows[0].id as string;
  await h.admin.query(`alter table appointments disable trigger appointments_guard`);
  await h.admin.query(`alter table resource_reservations disable trigger resource_reservations_guard`);
  try {
    const id = (await h.admin.query(
      `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until, channel, created_by, created_as, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, case when $8 = 'held' then $6::timestamptz - interval '1 day' end, 'phone', $5, 'fo_cashier', now() - interval '4 days') returning id`,
      [t.tenantId, branch, pt, versionId, doc.staffId, start, e, state])).rows[0].id as string;
    for (const [k, r] of [["staff", doc.staffId], ["room", room]])
      await h.admin.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, $4, $5, $6, $7)`,
        [t.tenantId, branch, id, k, r, start, e]);
    return id;
  } finally {
    await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
    await h.admin.query(`alter table resource_reservations enable always trigger resource_reservations_guard`);
  }
}
const quarter = (ms: number) => new Date(Math.ceil((Date.now() + ms) / 900_000) * 900_000);
const H = 3_600_000;
const at = (d: string, t: string) => new Date(`${d}T${t}:00+07:00`);
const stateOf = async (id: string) => (await h.admin.query(`select state, state_reason, rescheduled_to from appointments where id = $1`, [id])).rows[0];
const dpState = async (apt: string) => (await h.admin.query(`select state from booking_deposits where appointment_id = $1`, [apt])).rows[0]?.state as string | undefined;
const dp = (apt: string) => as(FO, (db) => receiveDeposit(db, key(), apt, { method: "transfer", details: { bank: "BCA", reference: `REF-${++n}` } }));
// Everything a change, a message or an event would add or alter for a tenant.
const trace = async (t: T) => JSON.stringify((await h.admin.query(
  `select (select jsonb_agg(to_jsonb(a) order by a.id) from appointments a where a.tenant_id = $1) as appts,
          (select count(*) from domain_events where tenant_id = $1) as events, (select count(*) from messages where tenant_id = $1) as messages,
          (select count(*) from notifications where tenant_id = $1) as notes, (select count(*) from staff_leave where tenant_id = $1) as leave,
          (select jsonb_agg(r.active order by r.id) from resource_reservations r where r.tenant_id = $1) as held`, [t.tenantId])).rows[0]);
async function credential(p: P, branch: string, until: string | null, kind: "str" | "sip" = "sip", from = "2024-01-01", replaces: string | null = null) {
  const id = (await h.admin.query(
    `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by, replaces)
     values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, $6, $7, $8, $9) returning id`,
    [p.tenantId, p.staffId, kind, `NO-${++n}`, kind === "sip" ? branch : null, from, until, OWN.staffId, replaces])).rows[0].id as string;
  await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  return id;
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant("PT Janji Lain");
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); MGR = await person(A, "manager", A.b1); FO = await person(A, "fo_cashier", A.b1);
  FO2 = await person(A, "fo_cashier", A.b2); FIN = await person(A, "finance"); CS = await person(A, "central_cs"); AP = await person(A, "admin_pusat"); BC = await person(A, "bc", A.b1);
  NUR = await person(A, "nurse", A.b1); THE = await person(A, "therapist", A.b1); MGR2 = await person(A, "manager", A.b1, A.b2);
  DOC = await person(A, "doctor", A.b1); DOC3 = await person(A, "doctor", A.b1); DOC2 = await person(A, "doctor", A.b2);
  BFO = await person(B, "fo_cashier", B.b1);
  svc = await service({ own: OWN, fh: FH }, "JP-KONS", { booking_dp_enabled: true, booking_dp_amount: 200_000 });
  nodp = await service({ own: OWN, fh: FH }, "JP-NODP", {});
  await setupBranch(A, OWN, [DOC.staffId, DOC3.staffId], [svc.itemId, nodp.itemId]);
  await setupBranch(A, OWN, [DOC2.staffId], [svc.itemId, nodp.itemId], A.b2);
  await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Konsul Dua", kind: "consultation" }));
  await dpOn(OWN);
  await as(OWN, forfeitTerms);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("rank 17: the appointment's page", () => {
  it("the nine calendar roles read it at their branches; another branch, another clinic and an unknown id are not found", async () => {
    const id = await appointment(A, await patient(A, "Rahasia Satu"), quarter(30 * H), DOC);
    for (const p of [OWN, AP, MGR, FO, CS, BC, DOC, NUR, THE]) expect((await as(p, (db) => appointmentDetail(db, id))).patientName).toBe("Rahasia Satu");
    expect(await why(as(FO2, (db) => appointmentDetail(db, id)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BFO, (db) => appointmentDetail(db, id)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(FO, (db) => appointmentDetail(db, crypto.randomUUID())))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(FIN, (db) => appointmentDetail(db, id)))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("the DP result is shown before cancelling; the amount only to the Kasir readers; a reader without write rights sees no DP, note or reason", async () => {
    const id = await appointment(A, await patient(A), quarter(31 * H), DOC);
    expect((await as(FO, (db) => appointmentDetail(db, id))).deposit).toBeNull();
    await dp(id);
    const fo = await as(FO, (db) => appointmentDetail(db, id));
    expect(fo.deposit).toMatchObject({ state: "held", amount: 200_000, cutoffHours: 24, resultNow: "moved_to_balance" });
    expect(fo.deposit!.cutoffAt.getTime()).toBe(fo.startsAt.getTime() - 24 * H);
    const [s] = await as(FO, (db) => slots(db, { branchId: A.b1, versionId: nodp.versionId, date: localDay(3) }));
    const noted = (await as(FO, async (db) => book(db, key(), { branchId: A.b1, patientId: await patient(A), versionId: nodp.versionId, startsAt: s.startsAt, channel: "phone", note: "Minta ruang dekat pintu" }))).appointmentId;
    expect((await as(FO, (db) => appointmentDetail(db, noted))).note).toBe("Minta ruang dekat pintu");
    expect((await as(DOC, (db) => appointmentDetail(db, noted))).note).toBeNull();
    for (const p of [CS, AP]) expect((await as(p, (db) => appointmentDetail(db, id))).deposit).toMatchObject({ id: null, amount: null, resultNow: "moved_to_balance" });
    for (const p of [BC, DOC]) expect(await as(p, (db) => appointmentDetail(db, id))).toMatchObject({ deposit: null, note: null, reason: null, permitExpired: false });
    const late = await appointment(A, await patient(A), quarter(5 * H), DOC);
    await dp(late);
    expect((await as(FO, (db) => appointmentDetail(db, late))).deposit?.resultNow).toBe("forfeited");
  });
  it("Batalkan does what was shown: to the balance before the cutoff, forfeited after it", async () => {
    const [early, late, none] = [await appointment(A, await patient(A), quarter(32 * H), DOC), await appointment(A, await patient(A), quarter(6 * H), DOC), await appointment(A, await patient(A), quarter(33 * H), DOC)];
    await dp(early); await dp(late);
    await as(FO, (db) => cancelAppointmentShown(db, key(), early, "Pasien berhalangan", "moved_to_balance"));
    await as(CS, (db) => cancelAppointmentShown(db, key(), late, "Pasien berhalangan", "forfeited"));
    await as(FO, (db) => cancelAppointmentShown(db, key(), none, "Pasien berhalangan", "none"));
    expect([await dpState(early), await dpState(late), await dpState(none)]).toEqual(["moved_to_balance", "forfeited", undefined]);
    for (const x of [early, late, none]) expect((await stateOf(x)).state).toBe("cancelled");
    expect(await as(FO, (db) => appointmentDetail(db, late))).toMatchObject({ state: "cancelled", reason: "Pasien berhalangan", deposit: { state: "forfeited", resultNow: null } });
  });
  it("a different result than the one shown is refused and nothing changes; the key stays free for the retry", async () => {
    const id = await appointment(A, await patient(A), quarter(7 * H), DOC);
    await dp(id);
    const before = await trace(A);
    const k = key();
    for (const shown of ["none", "moved_to_balance"] as const) {
      expect(await why(as(FO, (db) => cancelAppointmentShown(db, k, id, "Pasien berhalangan", shown)))).toBe("ERR_VERSION_CONFLICT:deposit_result_changed");
      const [s] = await as(FO, (db) => slots(db, { branchId: A.b1, versionId: svc.versionId, date: localDay(7) }));
      expect(await why(as(FO, (db) => rescheduleShown(db, key(), id, s.startsAt, s.staffId, shown)))).toBe("ERR_VERSION_CONFLICT:deposit_result_changed");
    }
    expect(await trace(A)).toBe(before);
    expect(await dpState(id)).toBe("held");
    await as(FO, (db) => cancelAppointmentShown(db, k, id, "Pasien berhalangan", "forfeited"));
    expect((await as(FO, (db) => cancelAppointmentShown(db, k, id, "Pasien berhalangan", "forfeited"))).replayed).toBe(true); // the same submit twice is one change
    expect(await why(as(FO, (db) => cancelAppointmentShown(db, key(), id, "Pasien berhalangan", "none")))).toBe("ERR_VERSION_CONFLICT:not_scheduled");
  });
  it("Ubah Jadwal ends on the new appointment, which says where it came from and what happened to the DP", async () => {
    const id = await appointment(A, await patient(A), quarter(34 * H), DOC);
    await dp(id);
    const free = (await as(FO, (db) => slots(db, { branchId: A.b1, versionId: svc.versionId, date: localDay(7), staffId: DOC3.staffId })))[4];
    const k = key();
    const go = () => as(FO, (db) => rescheduleShown(db, k, id, free.startsAt, DOC3.staffId, "moved_to_balance"));
    const r = await go();
    expect(r.deposit).toBe("moved_to_balance");
    expect(await go()).toMatchObject({ appointmentId: r.appointmentId, replayed: true });
    expect(await as(FO, (db) => appointmentDetail(db, r.appointmentId))).toMatchObject({ state: "booked", performerId: DOC3.staffId, deposit: null, movedFrom: { id, deposit: "moved_to_balance" } });
    expect(await as(FO, (db) => appointmentDetail(db, id))).toMatchObject({ state: "rescheduled", movedTo: r.appointmentId });
    expect((await as(DOC, (db) => appointmentDetail(db, r.appointmentId))).movedFrom).toMatchObject({ id, deposit: null });
  });
  it("roles, branches and clinics: only the five writers at the branch may change it", async () => {
    const id = await appointment(A, await patient(A), quarter(35 * H), DOC);
    for (const [p, c] of [[BC, "ERR_FORBIDDEN"], [DOC, "ERR_FORBIDDEN"], [FIN, "ERR_FORBIDDEN"], [FO2, "ERR_NOT_FOUND"], [BFO, "ERR_NOT_FOUND"]] as const) {
      expect(await why(as(p, (db) => cancelAppointmentShown(db, key(), id, "Uji peran", "none")))).toMatch(new RegExp(`^${c}`));
      expect(await why(as(p, (db) => rescheduleShown(db, key(), id, quarter(60 * H), null, "none")))).toMatch(new RegExp(`^${c}`));
    }
    expect((await stateOf(id)).state).toBe("booked");
    // Kendala klinik: owner and manager only (0159).
    for (const [p, c] of [[FO, "ERR_FORBIDDEN"], [CS, "ERR_FORBIDDEN"], [AP, "ERR_FORBIDDEN"], [DOC, "ERR_FORBIDDEN"], [FO2, "ERR_NOT_FOUND"], [BFO, "ERR_NOT_FOUND"]] as const)
      expect(await why(as(p, (db) => cancelByClinicShown(db, key(), id, "Uji peran", "none")))).toMatch(new RegExp(`^${c}`));
    expect((await stateOf(id)).state).toBe("booked");
    await as(MGR, (db) => cancelByClinicShown(db, key(), id, "Dokter berhalangan", "none"));
    expect((await as(MGR, (db) => appointmentDetail(db, id))).state).toBe("cancelled");
    // The writers not used above (FO, CS) may move and cancel too.
    for (const [i, p] of [OWN, AP, MGR, CS].entries()) {
      const x = await appointment(A, await patient(A), quarter((36 + i) * H), DOC);
      const free = (await as(p, (db) => slots(db, { branchId: A.b1, versionId: svc.versionId, date: localDay(7), staffId: DOC3.staffId })))[60 + i * 2];
      const moved = await as(p, (db) => rescheduleShown(db, key(), x, free.startsAt, DOC3.staffId, "none"));
      expect(moved.deposit).toBe("none");
      await as(p, (db) => cancelAppointmentShown(db, key(), moved.appointmentId, "Pasien berhalangan", "none"));
      expect((await stateOf(moved.appointmentId)).state).toBe("cancelled");
    }
  });
  it("Kendala klinik: the DP waits for the patient's choice past the limit (0262); one received or decided while the page was open is refused, nothing changes", async () => {
    const id = await appointment(A, await patient(A), quarter(8 * H), DOC);
    await dp(id); // received after the page said "none"
    const before = await trace(A);
    expect(await why(as(MGR, (db) => cancelByClinicShown(db, key(), id, "Dokter berhalangan", "none")))).toBe("ERR_VERSION_CONFLICT:deposit_result_changed");
    expect(await why(as(FO, (db) => cancelAppointmentShown(db, key(), id, "Pasien berhalangan", "none")))).toBe("ERR_VERSION_CONFLICT:deposit_result_changed");
    expect(await trace(A)).toBe(before);
    const k = key();
    await as(MGR, (db) => cancelByClinicShown(db, k, id, "Dokter berhalangan", "waiting"));
    expect((await as(MGR, (db) => cancelByClinicShown(db, k, id, "Dokter berhalangan", "waiting"))).replayed).toBe(true);
    expect([await dpState(id), (await stateOf(id)).state]).toEqual(["held", "cancelled"]);
    // the image before 0262 shows "to the balance" for it: accepted. Keputusan dokter (0235): the DP is as safe, and the appointment says which of the two it was
    const byDoctor = await appointment(A, await patient(A), quarter(8 * H + 1_800_000), DOC);
    await dp(byDoctor);
    await as(MGR, (db) => cancelByClinicShown(db, key(), byDoctor, "Dokter menunda", "moved_to_balance", "doctor"));
    expect(await dpState(byDoctor)).toBe("held");
    expect((await h.admin.query(`select id, cancel_cause from appointments where id = any($1)`, [[id, byDoctor]])).rows.map((x) => [x.id === id, x.cancel_cause]).sort()).toEqual([[false, "doctor"], [true, "clinic"]]);
    const bare = await appointment(A, await patient(A), quarter(9 * H), DOC); // shown a DP that is not there
    expect(await why(as(MGR, (db) => cancelByClinicShown(db, key(), bare, "Dokter berhalangan", "moved_to_balance")))).toBe("ERR_VERSION_CONFLICT:deposit_result_changed");
    expect((await stateOf(bare)).state).toBe("booked");
  });
  it("Ubah Jadwal past the limit forfeits only when that was shown; a refusal keeps the key free", async () => {
    const id = await appointment(A, await patient(A), quarter(10 * H), DOC);
    await dp(id);
    const free = (await as(FO, (db) => slots(db, { branchId: A.b1, versionId: svc.versionId, date: localDay(7), staffId: DOC3.staffId })))[80];
    const k = key();
    expect(await why(as(FO, (db) => rescheduleShown(db, k, id, free.startsAt, DOC3.staffId, "moved_to_balance")))).toBe("ERR_VERSION_CONFLICT:deposit_result_changed");
    expect((await as(FO, (db) => rescheduleShown(db, k, id, free.startsAt, DOC3.staffId, "forfeited"))).deposit).toBe("forfeited");
    expect(await dpState(id)).toBe("forfeited");
  });
  it("two submits at the same moment make one change; a DP received at the moment of a cancel is never lost unseen", async () => {
    const pt = await patient(A);
    const s = (await as(FO, (db) => slots(db, { branchId: A.b1, versionId: nodp.versionId, date: localDay(7), staffId: DOC3.staffId })))[10];
    const k = key();
    const go = () => as(FO, (db) => book(db, k, { branchId: A.b1, patientId: pt, versionId: nodp.versionId, startsAt: s.startsAt, staffId: DOC3.staffId, channel: "phone" }));
    const both = await Promise.all([go(), go()]);
    expect(both[0].appointmentId).toBe(both[1].appointmentId);
    const ck = key();
    const cancel = () => as(FO, (db) => cancelAppointmentShown(db, ck, both[0].appointmentId, "Pasien berhalangan", "none"));
    expect((await Promise.all([cancel(), cancel()])).map((x) => x.replayed).sort()).toEqual([false, true]);
    for (let i = 0; i < 4; i++) {
      const id = await appointment(A, await patient(A), quarter((11 + i) * H), DOC);
      const [c, d] = await Promise.all([why(as(FO, (db) => cancelAppointmentShown(db, key(), id, "Pasien berhalangan", "none"))), why(dp(id))]);
      // Either the cancel came first and the DP was refused, or the DP came first and the cancel was refused.
      expect([[c, d], await dpState(id), (await stateOf(id)).state]).toEqual(
        c === "ok" ? [["ok", "ERR_VERSION_CONFLICT:not_scheduled"], undefined, "cancelled"] : [["ERR_VERSION_CONFLICT:deposit_result_changed", "ok"], "held", "booked"]);
    }
  });
  it("a service with a newer version can be moved and then books that version (P09); one no longer offered here cannot, and the page is told", async () => {
    const old = await service({ own: OWN, fh: FH }, "JP-VERSI", {});
    await as(OWN, (db) => setServices(db, A.b1, [svc.itemId, nodp.itemId, old.itemId]));
    const id = await appointment(A, await patient(A), at(localDay(16), "10:00"), DOC, old.versionId);
    const movable = async () => (await as(FO, (db) => appointmentDetail(db, id))).movable;
    expect(await movable()).toBe(true);
    await as(OWN, (db) => setServices(db, A.b1, [svc.itemId, nodp.itemId]));
    expect(await movable()).toBe(false);
    expect(await why(as(FO, (db) => rescheduleShown(db, key(), id, at(localDay(7), "10:00"), DOC3.staffId, "none")))).toBe("ERR_VERSION_CONFLICT:service_gone");
    await as(OWN, (db) => setServices(db, A.b1, [svc.itemId, nodp.itemId, old.itemId]));
    const now = await as(OWN, (db) => publish(db, { itemId: old.itemId }, { name: "Layanan JP-VERSI", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 550_000 } as never, "Harga baru"));
    if (now.approvalId) await as(FH, (db) => decideApproval(db, now.approvalId!, true));
    expect(now.versionId).not.toBe(old.versionId);
    expect(await as(FO, (db) => appointmentDetail(db, id))).toMatchObject({ movable: true, versionId: old.versionId, moveVersionId: now.versionId });
    expect(await why(as(FO, (db) => slots(db, { branchId: A.b1, versionId: old.versionId, date: localDay(7) })))).toBe("ERR_NOT_FOUND:service not found");
    const [s] = await as(FO, (db) => slots(db, { branchId: A.b1, versionId: now.versionId, date: localDay(7), staffId: DOC3.staffId }));
    const { appointmentId: next } = await as(FO, (db) => rescheduleShown(db, key(), id, s.startsAt, DOC3.staffId, "none"));
    expect((await as(FO, (db) => appointmentDetail(db, next))).versionId).toBe(now.versionId);
    expect((await stateOf(id)).state).toBe("rescheduled");
  });
  it("a repeated submit and a second form for the same hour never book twice", async () => {
    const pt = await patient(A);
    const [s] = await as(FO, (db) => slots(db, { branchId: A.b1, versionId: nodp.versionId, date: localDay(7) }));
    const k = key();
    const go = (kk: string) => as(FO, (db) => book(db, kk, { branchId: A.b1, patientId: pt, versionId: nodp.versionId, startsAt: s.startsAt, staffId: s.staffId, channel: "phone" }));
    const first = await go(k);
    expect(await go(k)).toMatchObject({ appointmentId: first.appointmentId, replayed: true });
    expect(await why(go(key()))).toMatch(/^ERR_VERSION_CONFLICT:(patient_overlap|slot_taken)$/);
    expect((await h.admin.query(`select count(*)::int as n from appointments where patient_id = $1`, [pt])).rows[0].n).toBe(1);
  });
});

describe("rank 18: Janji Terdampak", () => {
  it("requesting leave with 3 bookings lists those 3; nothing moves or is sent", async () => {
    const L = await person(A, "doctor", A.b1);
    const d = [localDay(12), localDay(13), localDay(14)];
    const mine = [await appointment(A, await patient(A, "Cuti A"), at(d[0], "09:00"), L), await appointment(A, await patient(A, "Cuti B"), at(d[1], "09:00"), L, nodp.versionId),
      await appointment(A, await patient(A, "Cuti C"), at(d[2], "09:00"), L)];
    await as(FO, (db) => confirmAttendance(db, key(), mine[1]));
    await appointment(A, await patient(A, "Bukan"), at(d[0], "11:00"), DOC); // another performer
    const gone = await appointment(A, await patient(A, "Batal"), at(d[1], "11:00"), L);
    await as(FO, (db) => cancelAppointmentShown(db, key(), gone, "Pasien berhalangan", "none"));
    await appointment(A, await patient(A, "Nanti"), at(localDay(20), "09:00"), L); // after the leave
    const before = await trace(A);
    expect(await why(as(MGR, (db) => addLeave(db, { branchId: A.b1, staffId: L.staffId, kind: "leave", from: d[0], to: d[2], reason: "Cuti tahunan" })))).toBe("ERR_VERSION_CONFLICT:appointment_conflict");
    for (const p of [MGR, FO, CS]) {
      const rows = await as(p, (db) => affectedAppointments(db, A.b1, { kind: "staff", id: L.staffId }, d[0], d[2]));
      expect(rows.map((r) => r.id)).toEqual(mine);
    }
    expect(await trace(A)).toBe(before);
    // a range past the calendar reader's 62 days still finds them, once each
    expect((await as(FO, (db) => affectedAppointments(db, A.b1, { kind: "staff", id: L.staffId }, localDay(0), localDay(300)))).map((r) => r.patientName)).toEqual(["Cuti A", "Cuti B", "Cuti C", "Nanti"]);
    // a past appointment and a passed DP hold are not upcoming; a hold still in time is (as leave_add counts them)
    await appointment(A, await patient(A, "Lewat"), quarter(-30 * H), L);
    await appointment(A, await patient(A, "Tahan lewat"), quarter(20 * H), L, svc.versionId, "held"); // its hold ended 4 hours ago
    await appointment(A, await patient(A, "Tahan"), quarter(41 * H), L, svc.versionId, "held"); // its hold ends in 17 hours
    expect((await as(FO, (db) => affectedAppointments(db, A.b1, { kind: "staff", id: L.staffId }, localDay(-3), localDay(2)))).map((r) => r.patientName)).toEqual(["Tahan"]);
    // roles, branches and clinics; a reversed range is refused, not an unchecked empty list
    const ask = (p: P, from = d[0], to = d[2]) => why(as(p, (db) => affectedAppointments(db, A.b1, { kind: "staff", id: L.staffId }, from, to)));
    for (const [p, c] of [[FO2, "ERR_NOT_FOUND"], [BFO, "ERR_NOT_FOUND"], [FIN, "ERR_FORBIDDEN"]] as const) expect(await ask(p)).toMatch(new RegExp(`^${c}`));
    expect(await ask(BFO, d[2], d[0])).toBe("ERR_INVALID_INPUT:dates");
  });
  it("a performer who left the branch is named with the bookings still in their name", async () => {
    const G = await person(A, "doctor", A.b1);
    const id = await appointment(A, await patient(A, "Tertinggal"), at(localDay(17), "09:00"), G);
    const named = async () => (await as(FO, (db) => resourcesDown(db, A.b1))).find((x) => x.id === G.staffId);
    expect(await named()).toBeUndefined();
    await h.admin.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [G.staffId]);
    expect(await named()).toMatchObject({ kind: "staff", cause: "left", count: 1 });
    expect((await as(FO, (db) => affectedAppointments(db, A.b1, { kind: "staff", id: G.staffId }, localDay(0), localDay(20)))).map((x) => x.id)).toEqual([id]);
  });
  it("a manager of two branches reads the other branch's list and appointment while the first is active", async () => {
    const id = await appointment(A, await patient(A, "Cabang Dua"), at(localDay(15), "09:00"), DOC2, svc.versionId, "booked", A.b2);
    expect((await as(MGR2, (db) => affectedAppointments(db, A.b2, { kind: "staff", id: DOC2.staffId }, localDay(15), localDay(15)))).map((x) => x.id)).toEqual([id]);
    expect(await as(MGR2, (db) => resourcesDown(db, A.b2))).toEqual([]);
    expect((await as(MGR2, (db) => appointmentDetail(db, id))).branch.id).toBe(A.b2);
  });
  it("the days are the branch's own: near midnight in WITA the list matches the refused leave", async () => {
    const W = await tenant("PT Janji Makassar", "Asia/Makassar");
    const own = await person(W, "owner"); const doc = await person(W, "doctor", W.b1); const fo = await person(W, "fo_cashier", W.b1);
    const v = await service({ own, fh: await person(W, "facility_head", W.b1) }, "JP-WITA", {});
    await setupBranch(W, own, [doc.staffId], [v.itemId], W.b1, new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()));
    const D = localDay(12);
    const id = await appointment(W, await patient(W), new Date(`${D}T00:15:00+08:00`), doc, v.versionId); // still the day before in WIB
    const list = (d: string) => as(fo, (db) => affectedAppointments(db, W.b1, { kind: "staff", id: doc.staffId }, d, d));
    const leave = (d: string) => why(as(own, (db) => addLeave(db, { branchId: W.b1, staffId: doc.staffId, kind: "leave", from: d, to: d, reason: "Cuti" })));
    expect([(await list(localDay(11))).length, (await list(D)).map((x) => x.id)]).toEqual([0, [id]]);
    expect([await leave(D), await leave(localDay(11))]).toEqual(["ERR_VERSION_CONFLICT:appointment_conflict", "ok"]);
  });
  it("a room switched off and a device out of service are named with their bookings; a corrected entry is not", async () => {
    const [r1] = (await h.admin.query(`select id from rooms where branch_id = $1 order by created_at, id limit 1`, [A.b1])).rows.map((x) => x.id as string);
    const D = localDay(15);
    const [x1, x2] = [await appointment(A, await patient(A, "Ruang A"), at(D, "13:00"), DOC), await appointment(A, await patient(A, "Ruang B"), at(D, "14:00"), DOC)];
    await as(OWN, (db) => upsertDevice(db, A.b1, { type: "laser", label: "Laser Uji" }));
    const dev = (await h.admin.query(`select id from branch_devices where branch_id = $1 and label = 'Laser Uji'`, [A.b1])).rows[0].id as string;
    await h.admin.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) select tenant_id, branch_id, id, 'device', $2, starts_at, ends_at from appointments where id = $1`, [x1, dev]);
    expect((await as(FO, (db) => resourcesDown(db, A.b1))).some((x) => x.id === dev || x.id === r1)).toBe(false);
    await as(OWN, (db) => setRoomActive(db, r1, false));
    const bad = await as(MGR, (db) => recordEntry(db, key(), A.b1, { kind: "maintenance", performedOn: localDay(0), deviceId: dev, result: "out_of_service", performerName: "Teknisi Uji" }));
    const before = await trace(A);
    const down = await as(FO, (db) => resourcesDown(db, A.b1));
    expect(down.find((x) => x.id === dev)).toMatchObject({ kind: "device", name: "Laser Uji", cause: "out_of_service", count: 1 });
    expect(down.find((x) => x.id === r1)).toMatchObject({ kind: "room", cause: "inactive" });
    expect((await as(FO, (db) => affectedAppointments(db, A.b1, { kind: "device", id: dev }, D, D))).map((x) => x.id)).toEqual([x1]);
    expect((await as(FO, (db) => affectedAppointments(db, A.b1, { kind: "room", id: r1 }, D, D))).map((x) => x.id)).toEqual([x1, x2]);
    expect(await trace(A)).toBe(before);
    await as(MGR, (db) => recordEntry(db, key(), A.b1, { kind: "maintenance", performedOn: localDay(0), deviceId: dev, result: "ok", performerName: "Teknisi Uji", corrects: bad.entryId! }));
    expect((await as(FO, (db) => resourcesDown(db, A.b1))).some((x) => x.id === dev)).toBe(false);
    await as(OWN, (db) => setDeviceActive(db, dev, false));
    expect((await as(FO, (db) => resourcesDown(db, A.b1))).find((x) => x.id === dev)).toMatchObject({ cause: "inactive", count: 1 });
    await as(OWN, (db) => setRoomActive(db, r1, true));
    for (const [p, c] of [[FO2, "ERR_NOT_FOUND"], [BFO, "ERR_NOT_FOUND"], [BC, "ERR_FORBIDDEN"], [DOC, "ERR_FORBIDDEN"]] as const) expect(await why(as(p, (db) => resourcesDown(db, A.b1)))).toMatch(new RegExp(`^${c}`));
  });
});

describe("rank 19: the permit on the booking date", () => {
  it("an expired permit is named for its date only; the booking stays possible; a renewal in force clears it", async () => {
    const until = localDay(1);
    const pt = await patient(A);
    await credential(DOC, A.b1, null, "str");
    const old = await credential(DOC, A.b1, until);
    const D = localDay(2);
    expect(await as(FO, (db) => permitsExpired(db, A.b1, until))).toEqual([]); // the last day still counts
    for (const p of [OWN, AP, MGR, FO, CS]) expect(await as(p, (db) => permitsExpired(db, A.b1, D))).toEqual([DOC.staffId]); // DOC3 has no permit on record: not "expired"
    const [s] = await as(FO, (db) => slots(db, { branchId: A.b1, versionId: nodp.versionId, date: D, staffId: DOC.staffId }));
    const b = await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: nodp.versionId, startsAt: s.startsAt, staffId: DOC.staffId, channel: "phone" }));
    expect((await as(FO, (db) => appointmentDetail(db, b.appointmentId))).permitExpired).toBe(true);
    expect((await as(DOC, (db) => appointmentDetail(db, b.appointmentId))).permitExpired).toBe(false); // the writers' warning
    // The start gate reads the same rows and still refuses that date.
    const valid = async (d: string) => as(FO, async (db) => (await db.query(`select credential_valid($1, $2, $3) as v`, [DOC.staffId, A.b1, at(d, "12:00")])).rows[0].v as boolean);
    expect([await valid(until), await valid(D)]).toEqual([true, false]);
    await credential(DOC, A.b1, "2099-12-31", "sip", until, old);
    expect(await as(FO, (db) => permitsExpired(db, A.b1, D))).toEqual([]);
    expect((await as(FO, (db) => appointmentDetail(db, b.appointmentId))).permitExpired).toBe(false);
    expect(await valid(D)).toBe(true);
    for (const [p, c] of [[FO2, "ERR_NOT_FOUND"], [BFO, "ERR_NOT_FOUND"], [BC, "ERR_FORBIDDEN"], [FIN, "ERR_FORBIDDEN"]] as const) expect(await why(as(p, (db) => permitsExpired(db, A.b1, D)))).toMatch(new RegExp(`^${c}`));
  });
  it("which documents count: an expired STR, a permit recorded before the STR, a renewal not yet verified or not yet in force, another branch", async () => {
    const D = localDay(3);
    const flagged = async (p: P, d = D) => (await as(FO, (db) => permitsExpired(db, A.b1, d))).includes(p.staffId);
    const [str, only, renew, away] = [await person(A, "doctor", A.b1), await person(A, "doctor", A.b1), await person(A, "doctor", A.b1), await person(A, "doctor", A.b1)];
    await credential(str, A.b1, localDay(1), "str"); await credential(str, A.b1, "2099-12-31");
    await credential(only, A.b1, localDay(1)); // the clinic has not entered the STR yet
    await credential(renew, A.b1, null, "str");
    const old = await credential(renew, A.b1, localDay(1));
    await credential(away, A.b1, null, "str"); await credential(away, A.b2, localDay(1)); // only the other branch's permit ended
    expect([await flagged(str), await flagged(only), await flagged(renew), await flagged(away)]).toEqual([true, true, true, false]);
    expect(await flagged(only, localDay(1))).toBe(false);
    // recorded but not verified, then verified from the day after: neither covers D
    const next = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by, replaces)
       values ($1, $2, 'sip', $3, 'Konsil Kesehatan', 'dokter', $4, $5, '2099-12-31', $6, $7) returning id`, [A.tenantId, renew.staffId, `NO-${++n}`, A.b1, localDay(4), OWN.staffId, old])).rows[0].id as string;
    expect(await flagged(renew, localDay(4))).toBe(true);
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [next, FH.staffId]);
    expect([await flagged(renew), await flagged(renew, localDay(4))]).toEqual([true, false]);
  });
  it("a permit that does not hold for another reason than its end (question 33): the same test as the start of a treatment, and no reason is said", async () => {
    const D = localDay(2);
    const said = async (p: P, d = D) => (await as(FO, (db) => permitsNotValid(db, A.b1, d))).includes(p.staffId);
    const gate = async (p: P) => as(FO, async (db) => (await db.query(`select credential_valid($1, $2, $3) as v`, [p.staffId, A.b1, at(D, "12:00")])).rows[0].v as boolean);
    const [none, waits, later, away, good, ended] = [await person(A, "doctor", A.b1), await person(A, "doctor", A.b1), await person(A, "doctor", A.b1), await person(A, "doctor", A.b1), await person(A, "doctor", A.b1), await person(A, "doctor", A.b1)];
    for (const p of [waits, later, away, good, ended]) await credential(p, A.b1, null, "str");
    await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by) values ($1, $2, 'sip', $3, 'Dinas', 'dokter', $4, '2024-01-01', '2099-12-31', $5)`, [A.tenantId, waits.staffId, `NO-${++n}`, A.b1, OWN.staffId]);
    await credential(later, A.b1, "2099-12-31", "sip", localDay(3));
    await credential(away, A.b2, "2099-12-31");
    await credential(good, A.b1, "2099-12-31");
    await credential(ended, A.b1, localDay(1));
    for (const [p, bad] of [[none, true], [waits, true], [later, true], [away, true], [good, false], [ended, false]] as const) expect(await said(p)).toBe(bad); // ended has its own warning
    expect(await said(later, localDay(3))).toBe(false);
    for (const p of [none, waits, later, away]) expect(await gate(p)).toBe(false);
    expect(await gate(good)).toBe(true);
    for (const [p, c] of [[FO2, "ERR_NOT_FOUND"], [BFO, "ERR_NOT_FOUND"], [BC, "ERR_FORBIDDEN"], [FIN, "ERR_FORBIDDEN"]] as const) expect(await why(as(p, (db) => permitsNotValid(db, A.b1, D)))).toMatch(new RegExp(`^${c}`));
  });
  it("a no-show of an appointment read on its page ends as Tidak Datang", async () => {
    const id = await appointment(A, await patient(A), new Date(quarter(-2 * H).getTime()), DOC3);
    await as(FO, (db) => markNoShow(db, key(), id));
    expect((await as(FO, (db) => appointmentDetail(db, id))).state).toBe("no_show");
  });
});

it("migration 0201 adds the declared functions and changes no table and no existing function (the treatment gate included)", async () => {
  // From the migration right before it in the journal, whichever that is after the other lanes' files are merged.
  const tags = (JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
  const dirs = [migrationsUpTo(tags[tags.indexOf("0201_appointment_page") - 1]), migrationsUpTo("0201_appointment_page")];
  let url = "";
  const x = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  try {
    const db = x.admin;
    const read = async () => ({
      fns: new Map((await db.query(`select p.oid::regprocedure::text as k, md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') as v from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                                     where s.nspname = 'public' and p.prokind = 'f'`)).rows.map((r) => [r.k as string, r.v as string])),
      cols: (await db.query(`select md5(string_agg(table_name || column_name || data_type || is_nullable, ',' order by table_name, ordinal_position)) as c from information_schema.columns where table_schema = 'public'`)).rows[0].c as string,
    });
    const before = await read();
    await runMigrations(url, { folder: dirs[1] });
    const after = await read();
    expect(after.cols).toBe(before.cols);
    for (const [k, v] of before.fns) expect(after.fns.get(k), k).toBe(v);
    expect([...after.fns.keys()].filter((k) => !before.fns.has(k)).sort()).toEqual([
      "appointment_cancel_clinic_shown(uuid,text,text)", "appointment_cancel_shown(uuid,text,text)", "appointment_deposit_shown(appointments,uuid,text)", "appointment_detail(uuid)",
      "appointment_reschedule_shown(uuid,timestamp with time zone,uuid,text)", "booking_permit_expired(uuid,uuid,uuid,date)", "booking_permits_expired(uuid,date)",
      "booking_resources_down(uuid)"]);
  } finally {
    await x.close();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }
}, 300_000);
