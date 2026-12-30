// FF-5 (PR-71, UX-6; 0539): how long a patient still waits, from who is ahead for the same person; a late doctor; thin data; who may read it.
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
import { setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters";
import { walkInBooked, walkInPlaces } from "../../src/modules/visits/walk-in/walk-in";
import { estimateText, lateText, orderText, type Person, tone, type Waits, type WaitVisit, waitsOf } from "../../src/modules/visits/waiting/estimate";
import { setDelay, visitWaits } from "../../src/modules/visits/waiting/waiting";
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
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`tunggu${++n}@klinik-sintetis.test`])).rows[0].id as string;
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

let A: T; let B: T; let BC: P;
let OWN: P; let FH: P; let FO: P; let FO2: P; let CS: P; let FIN: P; let NUR: P; let NUR2: P; let BFO: P;
let facial: string;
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

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); FO = await person(A, "fo_cashier", A.b1); FO2 = await person(A, "fo_cashier", A.b2);
  CS = await person(A, "central_cs"); FIN = await person(A, "finance"); NUR = await person(A, "nurse", A.b1); NUR2 = await person(A, "nurse", A.b2);
  BC = await person(A, "bc", A.b1); BFO = await person(B, "fo_cashier", B.b1);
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
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const T0 = new Date("2026-12-25T03:00:00Z"); // 10.00
const m = (n: number) => new Date(T0.getTime() + n * 60_000);
const P1: Person = { id: "w", name: "Wulan Sari", doctor: false, late: 0 }, D1: Person = { id: "d", name: "dr. Maya", doctor: true, late: 0 };
const visit = (id: string, x: Partial<WaitVisit> = {}): WaitVisit => ({ id, patientId: `p${id}`, checkedInAt: m(-20), startsAt: null, since: m(-20), mine: false, assigned: null, intake: "not_started", doctor: "not_started",
  selection: "not_started", consent: "not_started", payment: "not_started", preparation: "not_started", treatment: "not_started", dispensing: "not_started", for: [{ staffId: "w", minutes: 40 }], with: [], ...x });
const all = (visits: WaitVisit[], x: Partial<Waits> = {}) => waitsOf({ now: T0, timezone: TZ, people: [P1, D1], visits, coming: [], ...x });

describe("the estimate", () => {
  it("counts who is ahead for the same person and what is left of the one inside", () => {
    const w = all([visit("a", { with: [{ staffId: "w", from: m(-10) }], startsAt: m(-10) }), visit("b", { startsAt: m(0) }), visit("c")]); // c came at 09.40 without a booking: before the one of 10.00
    expect(w.a).toMatchObject({ waiting: false, what: "Bersama Wulan Sari sejak 09.50", range: null });
    expect(w.c).toMatchObject({ waiting: true, what: "Menunggu Wulan Sari", ahead: 0, range: { from: 20, to: 50 }, minutes: 20 }); // 30 minutes left: 24 to 36, and ten
    expect(w.b).toMatchObject({ ahead: 1, range: { from: 55, to: 95 } });
    expect(orderText(w.b)).toBe("janji 10.00, 1 pasien lebih dulu");
    expect(orderText(w.c)).toBe("tanpa janji, datang 09.40");
    expect(estimateText(w.c)).toBe("Perkiraan 20 sampai 50 menit lagi");
  });
  it("keeps two queues apart, and calls nobody before the hour she booked", () => {
    const w = all([visit("a"), visit("b", { startsAt: m(30), for: [{ staffId: "d", minutes: 15 }] })]);
    expect(w.a.range).toEqual({ from: 0, to: 10 });
    expect(estimateText(w.a)).toBe("Perkiraan paling lama 10 menit lagi");
    expect(w.b).toMatchObject({ ahead: 0, what: "Menunggu dr. Maya", range: { from: 30, to: 40 } });
  });
  it("an early arrival still waits for her slot and the announced delay when the doctor has another patient", () => {
    const booked = { for: [{ staffId: "d", minutes: 15 }] };
    const early = visit("early", { ...booked, startsAt: m(60) });
    const other = visit("other", { ...booked, startsAt: m(0) });
    const people = [{ ...D1, late: 15 }];
    expect(all([other, early], { people }).early.range).toEqual({ from: 75, to: 85 });
    expect(all([{ ...other, with: [{ staffId: "d", from: m(-10) }] }, early], { people }).early.range).toEqual({ from: 75, to: 85 });
  });
  it("a late doctor moves everybody who waits for that doctor, and nobody else", () => {
    const visits = [visit("a", { startsAt: m(0), for: [{ staffId: "d", minutes: 20 }] }), visit("b", { startsAt: m(15), for: [{ staffId: "d", minutes: 20 }] }), visit("c")];
    const before = all(visits), after = all(visits, { people: [P1, { ...D1, late: 45 }] });
    expect(before.a.range).toEqual({ from: 0, to: 10 });
    expect(after.a.range).toEqual({ from: 45, to: 55 });
    expect(after.b.range!.from).toBeGreaterThanOrEqual(60);
    expect(after.c.range).toEqual(before.c.range);
    expect(lateText("Klinik Uji", { name: "dr. Maya", late: 45 })).toContain("mundur sekitar 45 menit");
  });
  it("thin data: nobody can say, never a made-up number", () => {
    const text = (x: Record<string, Parameters<typeof estimateText>[0]>, id: string) => estimateText(x[id]);
    expect(text(all([visit("a", { for: [] })], { people: [P1, D1, { ...D1, id: "e" }] }), "a")).toBe("belum bisa diperkirakan"); // two doctors: which one?
    expect(text(all([visit("a", { for: [{ staffId: "w", minutes: null }] }), visit("b", { startsAt: m(20) })]), "b")).toBe("belum bisa diperkirakan");
    expect(all([visit("a", { for: [] })]).a).toMatchObject({ what: "Menunggu dr. Maya" }); // the only doctor of today
    // booked before her and not here yet: only the end of the range moves
    const w = all([visit("a", { startsAt: m(0) })], { coming: [{ id: "x", staffId: "w", startsAt: m(-15), minutes: 40 }] }).a;
    expect(w.range).toEqual({ from: 0, to: 50 });
  });
  it("waits for her own doctor while the doctor is next, and for whoever serves her after that (0673)", () => {
    const w = all([visit("a", { doctorId: "d" }), visit("b", { doctorId: "d", doctor: "done" }), visit("c", { doctorId: "gone" }), visit("n", { doctorId: null }), visit("o")]);
    expect([w.a.what, w.b.what]).toEqual(["Menunggu dr. Maya", "Menunggu Wulan Sari"]);
    expect([w.c.what, w.n.what]).toEqual([w.o.what, w.o.what]); // somebody who is not at work today, or nobody: as before
  });
  it("after the person: pay, product, done; the colour follows the minutes", () => {
    const w = all([visit("a", { payment: "in_progress" }), visit("b", { dispensing: "in_progress" }), visit("c", { treatment: "done" }), visit("d", { since: m(-70) }), visit("e", { since: m(-35) })]);
    expect([w.a.what, w.b.what, w.c.what]).toEqual(["Menunggu pembayaran", "Menunggu produk diserahkan", "Selesai dilayani"]);
    expect([tone(w.a), tone(w.e), tone(w.d), tone(w.c)]).toEqual(["neutral", "warning", "danger", "neutral"]);
    expect(estimateText(w.a)).toBeNull();
  });
});

// A walk-in is placed within today: late in the evening no half hour is left for the steps below, and the clinic would be closed.
const late = new Date(Date.now() + 7 * 3_600_000).getUTCHours() >= 21; // WIB

describe("the reader and the delay", () => {
  it.skipIf(late)("front office, Central CS and BC read it; a delay is entered once, a double press is one row, 0 takes it back", async () => {
    const o = (await places()).offers[0], pt = await patient(A, "Pasien Tunggu");
    const v = await come(pt, o.startsAt, NUR.staffId);
    const w = await as(FO, (db) => visitWaits(db, A.b1));
    expect(w.visits).toHaveLength(1);
    expect(w.visits[0]).toMatchObject({ id: v.visitId, for: [{ staffId: NUR.staffId, minutes: 30 }], mine: false });
    expect(JSON.stringify(w)).not.toMatch(/Pasien Tunggu|FACIAL|Layanan/); // no patient name, no service
    expect(waitsOf(w)[v.visitId].range).not.toBeNull();
    const k = key();
    const [x, y] = await Promise.all([as(FO, (db) => setDelay(db, k, A.b1, NUR.staffId, 45)), as(FO, (db) => setDelay(db, k, A.b1, NUR.staffId, 45))]);
    expect(x.result).toBe(y.result);
    expect((await h.admin.query(`select count(*)::int as n from staff_delays where tenant_id = $1`, [A.tenantId])).rows[0].n).toBe(1);
    for (const p of [CS, BC]) expect((await as(p, (db) => visitWaits(db, A.b1), p.branch)).people.find((q) => q.id === NUR.staffId)?.late).toBe(45);
    expect(waitsOf(await as(FO, (db) => visitWaits(db, A.b1)))[v.visitId].range!.from).toBeGreaterThanOrEqual(45);
    await as(CS, (db) => setDelay(db, key(), A.b1, NUR.staffId, 0));
    expect((await as(FO, (db) => visitWaits(db, A.b1))).people[0].late).toBe(0);
  });
  it("refuses the others, a wrong number, somebody of another branch and another clinic", async () => {
    expect(await why(as(FIN, (db) => visitWaits(db, A.b1)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(NUR, (db) => setDelay(db, key(), A.b1, NUR.staffId, 10)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(BC, (db) => setDelay(db, key(), A.b1, NUR.staffId, 10)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(FO, (db) => setDelay(db, key(), A.b1, NUR.staffId, 241)))).toMatch(/^ERR_INVALID_INPUT/);
    expect(await why(as(FO, (db) => setDelay(db, key(), A.b1, NUR2.staffId, 10)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(FO2, (db) => visitWaits(db, A.b1)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BFO, (db) => visitWaits(db, A.b1)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BFO, (db) => setDelay(db, key(), A.b1, NUR.staffId, 10)))).toMatch(/^ERR_NOT_FOUND/);
  });
});
