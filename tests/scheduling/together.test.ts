// FF-3 (PR-6, PR-83, UX-5; 0520): several services in one visit. They are found, booked, moved, cancelled and let arrive together or not at all; each
// keeps its own person, place and DP.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { receiveDeposit } from "../../src/modules/cashier/deposits/deposits";
import { publish } from "../../src/modules/catalog/catalog";
import { setHours, setServices, upsertDevice, upsertRoom } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { changeSetting } from "../../src/modules/settings/settings";
import { appointmentDetail, rescheduleShown } from "../../src/modules/scheduling/appointments/appointments";
import { book } from "../../src/modules/scheduling/booking/booking";
import { setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters";
import { type Fit, fits, orders } from "../../src/modules/scheduling/together/fit";
import { bookTogether, cancelTogether, companions, lastWith, linkMarks, moveTogether, together } from "../../src/modules/scheduling/together/together";
import { checkIn } from "../../src/modules/visits/visits";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Bersama Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`bersama${++n}@klinik-sintetis.test`])).rows[0].id as string;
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
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`);
async function patient(t: T, name = "Pasien Bersama"): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`, [t.tenantId, t.b1, name])).rows[0].id as string;
}

let A: T; let B: T;
let OWN: P; let FH: P; let MGR: P; let FO: P; let FO2: P; let CS: P; let FIN: P; let NUR: P; let NUR2: P; let DOC: P; let BOWN: P;
let facial: string; let laser: string; let peel: string; let facialItem: string; let peelItem: string;
let W: string; // the Monday of the week after next
const D = (k: number) => plus(W, k);
async function service(sku: string, f: Record<string, unknown>) {
  const v = await as(OWN, (db) => publish(db, { kind: "service", code: sku }, {
    name: `Layanan ${sku}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", booking_dp_enabled: true, booking_dp_amount: 200_000,
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter",
    aftercare_text: "Perawatan", eligibility: [{ role: "nurse", mode: "performs" }], resources: [{ kind: "room", code: "treatment" }], ...f,
  } as never, "Layanan baru"));
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  return { itemId: v.itemId, versionId: v.versionId };
}
const hhmm = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
const plan = (versions: string[], d: string, by = FO, more: { staff?: (string | null)[]; moving?: string[]; keep?: boolean } = {}) =>
  as(by, (db) => together(db, { branchId: A.b1, wishes: versions.map((versionId, i) => ({ versionId, staffId: more.staff?.[i] ?? null })), from: d, to: d, moving: more.moving, keep: more.keep }), by.branch ?? A.b1);
const items = (f: Fit, versions: string[]) => f.parts.map((p) => ({ versionId: versions[p.i], startsAt: p.startsAt, staffId: p.staff[0] }));
const save = (pt: string, list: { versionId: string; startsAt: Date; staffId: string | null }[], k = key(), by = FO, branchId = A.b1) =>
  as(by, (db) => bookTogether(db, k, { branchId, patientId: pt, items: list, channel: "phone" }), by.branch);
const standing = async (pt: string) => (await h.admin.query(`select starts_at from appointments where patient_id = $1 and state in ('booked','confirmed') order by 1`, [pt])).rows.map((x) => hhmm(x.starts_at));
const pay = (id: string, ref: string) => as(FO, (db) => receiveDeposit(db, key(), id, { method: "transfer", details: { bank: "BCA", reference: ref } }));

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); MGR = await person(A, "manager", A.b1); FO = await person(A, "fo_cashier", A.b1); FO2 = await person(A, "fo_cashier", A.b2);
  CS = await person(A, "central_cs"); FIN = await person(A, "finance"); NUR = await person(A, "nurse", A.b1); NUR2 = await person(A, "nurse", A.b1); DOC = await person(A, "doctor", A.b1);
  BOWN = await person(B, "owner");
  const all = [0, 1, 2, 3, 4, 5, 6];
  await as(OWN, (db) => setHours(db, A.b1, all.map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
  await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Tindakan 1", kind: "treatment" }));
  await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Tindakan 2", kind: "treatment" }));
  await as(OWN, (db) => upsertDevice(db, A.b1, { type: "laser", label: "Laser 1" }));
  const f = await service("FACIAL", { treatment_min: 45 });
  const l = await service("LASER", { category: "laser_non_ablative", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "device", code: "laser" }] });
  const p = await service("PEELING", {});
  facial = f.versionId; laser = l.versionId; peel = p.versionId; facialItem = f.itemId; peelItem = p.itemId;
  await as(OWN, (db) => setServices(db, A.b1, [f.itemId, l.itemId, p.itemId]));
  W = plus(monday(day(0)), 14);
  const shift = (q: P, d: string, starts: string, ends: string): ShiftRow => ({ staffId: q.staffId, date: d, starts, ends, kind: "work" });
  await as(OWN, (db) => setWeek(db, A.b1, W, [NUR.staffId, NUR2.staffId, DOC.staffId], all.flatMap((i) => [shift(NUR, D(i), "08:00", "16:00"), shift(NUR2, D(i), "08:00", "12:00"), shift(DOC, D(i), "10:00", "14:00")])));
  const t0 = monday(day(0));
  await as(OWN, (db) => setWeek(db, A.b1, t0, [NUR.staffId, DOC.staffId], all.map((i) => plus(t0, i)).filter((d) => d >= day(0)).flatMap((d) => [shift(NUR, d, "00:00", "24:00"), shift(DOC, d, "00:00", "24:00")])));
  await as(OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("the search", () => {
  const free = (from: number, n: number, len: number, staff = ["a"]) => Array.from({ length: n }, (_, i) => ({ startsAt: new Date((from + i * 15) * 60_000), endsAt: new Date((from + i * 15 + len) * 60_000), staff }));
  it("tries every order but a forbidden one, waits at most half an hour, and keeps one person where it can", () => {
    expect(orders(3, new Set(["0>1", "2>1"]))).toEqual([[1, 0, 2], [1, 2, 0]]);
    expect(orders(2, new Set(["0>1", "1>0"]))).toEqual([]);
    // the first service is only free from 60, the second only at 0: so the second goes first
    const f = fits([free(60, 1, 45, ["x", "y"]), free(0, 1, 60, ["y"])]);
    expect(f).toHaveLength(1);
    expect(f[0].parts.map((p) => p.i)).toEqual([1, 0]);
    expect(f[0].parts[1].staff[0]).toBe("y");
    expect(fits([free(0, 1, 30), free(60, 1, 30)])).toHaveLength(1); // half an hour of waiting
    expect(fits([free(0, 1, 30), free(75, 1, 30)])).toHaveLength(0); // more is no one visit
    // the middle one has to wait a little so that the last one fits
    expect(fits([free(0, 1, 30), free(30, 3, 30), free(75, 1, 30)], new Set(["1>0", "2>0", "2>1"]))).toHaveLength(1);
  });
  it("offers only times that booking accepts, with the named person", async () => {
    const p = await plan([facial, laser], D(0));
    expect(p.fits.length).toBeGreaterThan(5);
    expect(p.fits.every((f) => f.parts[1].startsAt >= f.parts[0].endsAt)).toBe(true);
    expect(hhmm(p.fits[0].startsAt)).toBe("08:45"); // the doctor comes at 10.00: 08.45 to 09.30, half an hour of waiting, laser
    const named = await plan([facial, laser], D(0), CS, { staff: [NUR2.staffId, null] });
    expect(named.fits.every((f) => f.parts.find((x) => x.i === 0)!.staff.join() === NUR2.staffId)).toBe(true);
    expect(named.fits.every((f) => hhmm(f.parts.find((x) => x.i === 0)!.endsAt) <= "12:00")).toBe(true);
  });
});

describe("book, move, cancel", () => {
  let pt: string; let ids: string[];
  it("books both with one press, also a double one, and ties them", async () => {
    pt = await patient(A, "Pasien Dua Layanan");
    const p = await plan([facial, laser], D(0));
    const f = p.fits.find((x) => hhmm(x.startsAt) === "10:00")!;
    const k = key();
    const [a, b] = await Promise.all([save(pt, items(f, [facial, laser]), k), save(pt, items(f, [facial, laser]), k)]);
    expect(a.appointmentIds).toEqual(b.appointmentIds);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    ids = a.appointmentIds;
    expect(await standing(pt)).toHaveLength(2);
    const mates = await as(FO, (db) => companions(db, ids[0]));
    expect(mates).toMatchObject([{ kind: "visit", id: ids[1], patientName: "Pasien Dua Layanan" }]);
    const marks = await as(NUR, (db) => linkMarks(db, A.b1, D(0), D(0)));
    expect(marks[ids[0]]).toEqual([{ kind: "visit", link: a.linkId, n: 2 }]);
    expect(Object.keys(marks).sort()).toEqual([...ids].sort());
  });
  it("saves nothing when one place was taken meanwhile", async () => {
    const p2 = await patient(A);
    const f = (await plan([facial, laser], D(1))).fits.find((x) => hhmm(x.startsAt) === "11:00")!;
    const l = f.parts.find((x) => x.i === 1)!;
    await as(CS, async (db) => book(db, key(), { branchId: A.b1, patientId: await patient(A), versionId: laser, startsAt: l.startsAt, channel: "whatsapp" }));
    expect(await why(save(p2, items(f, [facial, laser])))).toBe("ERR_VERSION_CONFLICT:slot_taken");
    expect(await standing(p2)).toEqual([]);
    expect((await plan([facial, laser], D(1))).fits.some((x) => x.parts.some((q) => q.i === 1 && q.startsAt.getTime() === l.startsAt.getTime()))).toBe(false);
  });
  it("moves both by half an hour over their own old places, both ways, and the DP by the rule of each", async () => {
    await pay(ids[0], "REF-1");
    for (const [d, time] of [[D(0), "10:30"], [D(0), "10:00"]] as const) {
      const now = await Promise.all(ids.map((id) => as(FO, (db) => appointmentDetail(db, id))));
      const versions = now.map((x) => x.moveVersionId);
      const p = await plan(versions, d, FO, { moving: ids, keep: true });
      const f = p.fits.find((x) => hhmm(x.startsAt) === time)!;
      expect(f.parts.map((x) => x.i)).toEqual([0, 1]); // their order stays
      const moves = f.parts.map((x) => ({ id: ids[x.i], startsAt: x.startsAt, staffId: null, shown: now[x.i].deposit?.resultNow ?? "none" as const }));
      expect(await why(as(FO, (db) => moveTogether(db, key(), moves.map((m) => ({ ...m, shown: "forfeited" as const })))))).toBe("ERR_VERSION_CONFLICT:deposit_result_changed");
      const k = key();
      const [a, b] = await Promise.all([as(FO, (db) => moveTogether(db, k, moves)), as(FO, (db) => moveTogether(db, k, moves))]);
      expect(a.to).toEqual(b.to);
      expect([...a.deposits].sort()).toEqual(time === "10:30" ? ["moved_to_balance", "none"] : ["none", "none"]);
      ids = ids.map((x) => a.to[x]);
      expect((await standing(pt))[0]).toBe(time);
      expect((await as(FO, (db) => companions(db, ids[0]))).map((x) => x.id)).toEqual([ids[1]]); // still together
    }
  });
  it("moves one alone: on its day still together, on another day no more", async () => {
    const one = await as(CS, (db) => rescheduleShown(db, key(), ids[1], at(D(0), "13:00"), null, "none"));
    expect((await as(FO, (db) => companions(db, ids[0]))).map((x) => x.id)).toEqual([one.appointmentId]);
    const away = await as(CS, (db) => rescheduleShown(db, key(), one.appointmentId, at(D(2), "13:00"), null, "none"));
    expect(await as(FO, (db) => companions(db, ids[0]))).toEqual([]);
    const back = await as(CS, (db) => rescheduleShown(db, key(), away.appointmentId, at(D(0), "11:00"), null, "none"));
    ids = [ids[0], back.appointmentId];
    expect((await as(FO, (db) => companions(db, ids[1]))).map((x) => x.id)).toEqual([ids[0]]);
  });
  it("cancels both or neither", async () => {
    await pay(ids[1], "REF-2");
    const all = ids.map((id, i) => ({ id, shown: i ? "moved_to_balance" as const : "none" as const }));
    expect(await why(as(FO, (db) => cancelTogether(db, key(), ids[0], all.map((x) => ({ ...x, shown: "none" as const })), "Pasien berhalangan", "patient")))).toBe("ERR_VERSION_CONFLICT:deposit_result_changed");
    expect(await standing(pt)).toHaveLength(2);
    expect(await why(as(FO, (db) => cancelTogether(db, key(), ids[0], all.map((x, i) => ({ ...x, shown: i ? "waiting" as const : "none" as const })), "Dokter sakit", "clinic")))).toMatch(/^ERR_FORBIDDEN/); // owner and manager
    const k = key();
    await as(FO, (db) => cancelTogether(db, k, ids[0], all, "Pasien berhalangan", "patient"));
    expect((await as(FO, (db) => cancelTogether(db, k, ids[0], all, "Pasien berhalangan", "patient"))).replayed).toBe(true);
    expect(await standing(pt)).toEqual([]);
  });
  it("lets the clinic move both: the DP waits for the patient", async () => {
    const p3 = await patient(A);
    const f = (await plan([facial, laser], D(3))).fits[0];
    const made = await save(p3, items(f, [facial, laser]));
    await pay(made.appointmentIds[0], "REF-3");
    const to = (await plan([facial, laser], D(4))).fits[0];
    const moves = to.parts.map((x) => ({ id: made.appointmentIds[f.parts.findIndex((q) => q.i === x.i)], startsAt: x.startsAt, staffId: null, shown: f.parts.findIndex((q) => q.i === x.i) === 0 ? "waiting" as const : "none" as const }));
    expect(await why(as(FO, (db) => moveTogether(db, key(), moves, "Listrik padam")))).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(MGR, (db) => moveTogether(db, key(), moves, "Listrik padam"))).deposits.sort()).toEqual(["none", "waiting"]);
    expect(await standing(p3)).toHaveLength(2);
  });
});

describe("what is refused", () => {
  it("two treatments that need days between them, in that order or at all", async () => {
    const rule = (item: string, sort: string) => h.admin.query(`insert into service_interval_rules (tenant_id, item_id, moments, effective_from, confirmed_by, confirmed_as, sort, branch_id, everywhere) values ($1, $2, '[]', $3, $4, 'facility_head', $5, $6, true)`, [A.tenantId, item, day(0), FH.staffId, sort, A.b1]);
    await rule(facialItem, "facial"); await rule(peelItem, "peel_light");
    const pairs = (p: Record<string, number>) => h.admin.query(`insert into treatment_pair_rules (tenant_id, branch_id, pairs, source, effective_from, confirmed_by, confirmed_as) values ($1, $2, $3, 'Uji jarak', $4, $5, 'facility_head')`, [A.tenantId, A.b1, p, day(0), FH.staffId]);
    await pairs({ "light>facial": 7, "facial>light": 0 });
    const p = await plan([peel, facial], D(5));
    expect(p.fits.length).toBeGreaterThan(0);
    expect(p.fits.every((f) => f.parts[0].i === 1)).toBe(true); // facial first
    const wrong = [{ versionId: peel, startsAt: at(D(5), "10:00"), staffId: null }, { versionId: facial, startsAt: at(D(5), "10:30"), staffId: null }];
    const pt = await patient(A);
    expect(await why(save(pt, wrong))).toBe("ERR_INVALID_INPUT:pair_order");
    expect(await standing(pt)).toEqual([]);
    expect(await why(save(pt, items(p.fits[0], [peel, facial])))).toBe("ok");
    await pairs({ "light>facial": 7, "facial>light": 3 });
    expect(await plan([peel, facial], D(5))).toMatchObject({ fits: [], days: 7 });
  });
  it("one service, five, two days, another role, branch or clinic", async () => {
    const pt = await patient(A);
    const x = (versionId: string, d: string, t: string) => ({ versionId, startsAt: at(d, t), staffId: null });
    expect(await why(save(pt, [x(facial, D(6), "10:00")]))).toBe("ERR_INVALID_INPUT:services");
    expect(await why(save(pt, ["08:00", "09:00", "10:00", "11:00", "12:00"].map((t) => x(facial, D(6), t))))).toBe("ERR_INVALID_INPUT:services");
    expect(await why(save(pt, [x(facial, D(5), "13:00"), x(laser, D(6), "13:00")]))).toBe("ERR_INVALID_INPUT:one_day");
    const two = [x(facial, D(6), "10:00"), x(laser, D(6), "11:00")];
    expect(await why(save(pt, two, key(), FIN))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(save(pt, two, key(), FO2))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(save(pt, two, key(), BOWN))).toMatch(/^ERR_NOT_FOUND/);
    expect(await standing(pt)).toEqual([]);
    const made = await save(pt, two);
    const move = (by: P, list = made.appointmentIds) => why(as(by, (db) => moveTogether(db, key(), list.map((id, i) => ({ id, startsAt: at(D(6), i ? "12:30" : "11:30"), staffId: null, shown: "none" })))));
    for (const by of [FO2, BOWN]) {
      expect(await move(by)).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(as(by, (db) => companions(db, made.appointmentIds[0])))).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(as(by, (db) => linkMarks(db, A.b1, D(6), D(6))))).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(as(by, (db) => lastWith(db, pt, A.b1, facial)))).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(as(by, (db) => together(db, { branchId: A.b1, wishes: [{ versionId: facial, staffId: null }, { versionId: laser, staffId: null }], from: D(6), to: D(6) })))).toMatch(/^ERR_NOT_FOUND/);
    }
    const other = (await as(FO, async (db) => book(db, key(), { branchId: A.b1, patientId: await patient(A), versionId: facial, startsAt: at(D(6), "14:00"), channel: "phone" }))).appointmentId;
    expect(await move(FO, [made.appointmentIds[0], other])).toBe("ERR_VERSION_CONFLICT:not_together");
    expect(await standing(pt)).toEqual(["10:00", "11:00"]); // nothing of the refused moves stayed
    expect(await as(FO, (db) => lastWith(db, pt, A.b1, facial))).toBeNull();
    await expect(h.admin.query(`delete from appointment_links where appointment_id = $1`, [made.appointmentIds[0]])).rejects.toThrow(/never changed or deleted/);
  });
});

describe("the arrival", () => {
  it("one press lets all services of the day arrive with one number", async () => {
    const soon = (await plan([facial, laser], day(0))).fits.find((f) => f.startsAt.getTime() < Date.now() + 100 * 60_000);
    if (!soon) return; // the last hour before midnight: nothing fits today any more
    const pt = await patient(A);
    const made = await save(pt, items(soon, [facial, laser]));
    const k = key();
    const [a, b] = await Promise.all([as(FO, (db) => checkIn(db, k, made.appointmentIds[0])), as(FO, (db) => checkIn(db, k, made.appointmentIds[0]))]);
    expect(a.visitId).toBe(b.visitId);
    expect((await h.admin.query(`select state from appointments where id = any($1)`, [made.appointmentIds])).rows.map((x) => x.state)).toEqual(["arrived", "arrived"]);
    expect((await h.admin.query(`select count(*)::int as n from visits where patient_id = $1`, [pt])).rows[0].n).toBe(1);
    expect((await h.admin.query(`select count(*)::int as n from queue_tickets q join visits v on v.id = q.visit_id where v.patient_id = $1`, [pt])).rows[0].n).toBe(1);
  });
});
