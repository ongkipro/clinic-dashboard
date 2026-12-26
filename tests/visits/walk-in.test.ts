// FF-4 (PR-71, UX-6; 0530): a walk-in with a treatment gets a real time, person and room together with the number, or an honest "penuh".
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { book } from "../../src/modules/scheduling/booking/booking";
import { setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters";
import { walkIn } from "../../src/modules/visits/queue/queue";
import { offersOf, roomsBookedSoon, walkInBooked, walkInPlaces } from "../../src/modules/visits/walk-in/walk-in";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Datang Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`jalan${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Bersama ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  for (const b of branches) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: branches[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, branch?: string) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: branch ?? p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? [e.code, (e as { reason?: string }).reason].filter(Boolean).join(":") : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const TZ = "Asia/Jakarta";
const day = (k: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(Date.now() + k * 86_400_000));
const plus = (d: string, k: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
const monday = (d: string) => plus(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
async function patient(t: T, name = "Pasien Bersama"): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`, [t.tenantId, t.b1, name])).rows[0].id as string;
}

let A: T; let B: T;
let OWN: P; let FH: P; let FO: P; let FO2: P; let CS: P; let FIN: P; let NUR: P; let NUR2: P; let BFO: P;
let facial: string; let room1: string;
async function service(sku: string, f: Record<string, unknown>) {
  const v = await as(OWN, (db) => publish(db, { kind: "service", code: sku }, {
    name: `Layanan ${sku}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", booking_dp_enabled: true, booking_dp_amount: 200_000,
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter",
    aftercare_text: "Perawatan", eligibility: [{ role: "nurse", mode: "performs" }], resources: [{ kind: "room", code: "treatment" }], ...f,
  } as never, "Layanan baru"));
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  return { itemId: v.itemId, versionId: v.versionId };
}
const places = (by = FO, branch = A.b1) => as(by, (db) => walkInPlaces(db, branch, facial, TZ), branch);
const come = (pt: string, startsAt: Date, staffId: string, k = key(), by = FO, separate = false) =>
  as(by, (db) => walkInBooked(db, k, { patientId: pt, branchId: A.b1, versionId: facial, startsAt, staffId, separate }));
const count = async (sql: string, ...p: unknown[]) => Number((await h.admin.query(`select count(*) as n from ${sql}`, p)).rows[0].n);

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); FO = await person(A, "fo_cashier", A.b1); FO2 = await person(A, "fo_cashier", A.b2);
  CS = await person(A, "central_cs"); FIN = await person(A, "finance"); NUR = await person(A, "nurse", A.b1); NUR2 = await person(A, "nurse", A.b2);
  BFO = await person(B, "fo_cashier", B.b1);
  const all = [0, 1, 2, 3, 4, 5, 6];
  const f = await service("FACIAL", {});
  facial = f.versionId;
  const t0 = monday(day(0));
  for (const [b, who] of [[A.b1, NUR], [A.b2, NUR2]] as const) {
    await as(OWN, (db) => setHours(db, b, all.map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
    await as(OWN, (db) => upsertRoom(db, b, { name: "Ruang B", kind: "treatment" }));
    await as(OWN, (db) => setServices(db, b, [f.itemId]));
    for (const w of [t0, plus(t0, 7)]) await as(OWN, (db) => setWeek(db, b, w, [who.staffId], all.map((i) => plus(w, i)).filter((d) => d >= day(0)).map((d): ShiftRow => ({ staffId: who.staffId, date: d, starts: "00:00", ends: "24:00", kind: "work" }))));
  }
  room1 = (await h.admin.query(`select id from rooms where branch_id = $1`, [A.b1])).rows[0].id;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

// A walk-in is placed within today: late in the evening no half hour is left for the steps below, and the clinic would be closed.
const late = new Date(Date.now() + 7 * 3_600_000).getUTCHours() >= 21; // WIB

describe("a walk-in with a treatment", () => {
  it("names the first time of each person within two hours, at most four people", () => {
    const now = new Date("2026-12-25T05:00:00Z");
    const s = (min: number, staff: string[]) => ({ startsAt: new Date(now.getTime() + min * 60_000), endsAt: new Date(now.getTime() + (min + 30) * 60_000), staff, rooms: { treatment: ["r"] }, devices: {} });
    const o = { staff: { a: "Wulan", b: "Putri" }, rooms: { r: "Ruang B" }, devices: {}, starts: [s(15, ["a"]), s(30, ["a", "b"]), s(135, ["c"])] } as never;
    expect(offersOf(o, now).map((x) => [x.name, x.room, (x.startsAt.getTime() - now.getTime()) / 60_000])).toEqual([["Wulan", "Ruang B", 15], ["Putri", "Ruang B", 30]]);
  });
  it.skipIf(late)("one press gives the place, the arrival and one number; a double press gives the same", async () => {
    const p = await places();
    expect(p.offers).toHaveLength(1);
    expect(p.offers[0]).toMatchObject({ staffId: NUR.staffId, room: "Ruang B" });
    const pt = await patient(A, "Pasien Jalan"), k = key();
    const [a, b] = await Promise.all([come(pt, p.offers[0].startsAt, NUR.staffId, k), come(pt, p.offers[0].startsAt, NUR.staffId, k)]);
    expect(a.number).toBe(b.number);
    expect(a.visitId).toBe(b.visitId);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(await count("queue_tickets where visit_id = $1", a.visitId)).toBe(1);
    expect((await h.admin.query(`select state, channel from appointments where patient_id = $1`, [pt])).rows).toEqual([{ state: "arrived", channel: "walk_in" }]);
    // the place is reserved against a later booking, and the next offer is a later one
    const later = await patient(A, "Pasien Telepon");
    expect(await why(as(CS, (db) => book(db, key(), { branchId: A.b1, patientId: later, versionId: facial, startsAt: p.offers[0].startsAt, channel: "phone" })))).toBe("ERR_VERSION_CONFLICT:slot_taken");
    expect((await places()).offers[0].startsAt.getTime()).toBeGreaterThanOrEqual(p.offers[0].startsAt.getTime() + 30 * 60_000);
    // who is here is not let in twice, and nothing of the refused press stays
    const free = (await places()).offers[0];
    expect(await why(come(pt, free.startsAt, NUR.staffId))).toBe("ERR_VERSION_CONFLICT:already_open");
    expect(await why(come(later, p.offers[0].startsAt, NUR.staffId))).toBe("ERR_VERSION_CONFLICT:slot_taken");
    expect(await count("appointments where patient_id = $1", later)).toBe(0);
    expect(await count("visits where patient_id = $1", later)).toBe(0);
  });
  it.skipIf(late)("a patient with a booking of today is led to it first, or opens another visit", async () => {
    const pt = await patient(A, "Pasien Punya Janji");
    const ps = (await places()).offers[0];
    const later = new Date(ps.startsAt.getTime() + 60 * 60_000);
    await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: facial, startsAt: later, channel: "phone" }));
    expect(await why(come(pt, ps.startsAt, NUR.staffId))).toBe("ERR_VERSION_CONFLICT:has_appointment");
    // a room that is wanted for her soon is told in the room of the one before
    const other = await patient(A, "Pasien Di Ruang");
    const v = await as(FO, (db) => walkIn(db, key(), other, null, false, "konsultasi")); // the way without a service still works
    expect(v.number).toMatch(/\d/);
    const soon = await as(NUR, (db) => roomsBookedSoon(db, v.visitId, crypto.randomUUID())); // no plan item: no duration, so nothing is due
    expect(Object.keys(soon).every((r) => r === room1)).toBe(true);
    expect((await come(pt, ps.startsAt, NUR.staffId, key(), FO, true)).number).toBeTruthy();
  });
  it("full: the next time here and at the other branch, and never a place that is not there", async () => {
    // the only person here is taken for the coming two hours
    for (let i = 0; i < 9; i++) {
      const o = (await places()).offers[0];
      if (!o) break;
      await as(FO, async (db) => book(db, key(), { branchId: A.b1, patientId: await patient(A, `Pengisi ${i}`), versionId: facial, startsAt: o.startsAt, channel: "phone" }));
    }
    const p = await places();
    expect(p.offers).toEqual([]);
    expect(p.later.length).toBeGreaterThan(0);
    expect(p.elsewhere.map((x) => x.name)).toEqual(["K2"]);
    const far = await patient(A, "Pasien Nanti");
    expect(await why(come(far, p.later[p.later.length - 1], NUR.staffId))).toMatch(/^ERR_/); // not today, or more than two hours ahead: nothing is kept
    expect(await count("appointments where patient_id = $1", far)).toBe(0);
  });
  it("only who may open a visit here; another clinic reaches nothing", async () => {
    const o = new Date(Math.ceil(Date.now() / 900_000) * 900_000), pt = await patient(A, "Pasien Hak");
    expect(await why(come(pt, o, NUR.staffId, key(), CS))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(come(pt, o, NUR.staffId, key(), FIN))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(come(pt, o, NUR.staffId, key(), FO2))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await why(come(pt, o, NUR.staffId, key(), BFO))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await why(as(BFO, (db) => walkInPlaces(db, A.b1, facial, TZ)))).toMatch(/^ERR_/);
    expect(await why(as(FIN, (db) => db.query(`select booking_first_elsewhere($1, $2, $3::date)`, [A.b1, facial, day(1)])).catch((e) => { throw new CommandError("ERR_FORBIDDEN", String(e.message)); }))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(FO, (db) => roomsBookedSoon(db, crypto.randomUUID(), crypto.randomUUID())))).toMatch(/^ERR_FORBIDDEN/);
  });
});
