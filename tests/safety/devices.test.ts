// Kartu Alat and Laporkan Alat Bermasalah (migration 0367): a report "cannot be used" and the repair that closes it move the state Janji Terdampak reads and leave the
// schedule alone; the manager is told; a report that came in between stops the closing; the card has one writer and a version; the warranty reminder goes once per end
// date. Each with refusals for role, branch and another clinic, and the same key twice. Synthetic data.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { closeDeviceReports, deviceCard, deviceCards, reportDevice, saveDeviceCard, unscheduled, warranty } from "../../src/modules/safety/devices";
import { recordEntry, runDueScan, SafetyError, setSchedule } from "../../src/modules/safety/safety";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "auditor", "finance"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Alat Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("A1"), b2: await br("A2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`alat${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Petugas Alat ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const device = async (t: T, label: string, branch = t.b1) =>
  (await h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'laser', $3) returning id`, [t.tenantId, branch, `${label} ${++n}`])).rows[0].id as string;
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof SafetyError && e.reason ? `${e.code}:${e.reason}` : e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const plus = (days: number) => new Date(Date.parse(`${today()}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const get = (p: P, id: string) => as(p, (db) => deviceCard(db, id));
const inbox = async (p: P, subject: string) => (await as(p, (db) => notifications(db))).filter((x) => x.subjectId === subject).map((x) => x.type);

let A: T; let B: T; let MGR: P; let MGR2: P; let NUR: P; let OWN: P; let PH: P; let FO: P; let BMGR: P;
const report = (p: P, d: string, usable: boolean, k = key(), branch = p.branch ?? A.b1) => as(p, (db) => reportDevice(db, k, branch, { deviceId: d, usable, problem: "Layar mati" }));
const repair = (p: P, d: string, seen: string[], k = key(), branch = p.branch ?? A.b1) => as(p, (db) => closeDeviceReports(db, k, branch, { deviceId: d, seen, repairedBy: "Teknisi Uji", adjusted: false }));

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  MGR = await person(A, "manager"); MGR2 = await person(A, "manager", A.b2); NUR = await person(A, "nurse"); OWN = await person(A, "owner"); PH = await person(A, "pharmacist");
  FO = await person(A, "fo_cashier"); BMGR = await person(B, "manager");
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

describe("a problem and its repair", () => {
  it("cannot be used: the state turns, the manager is told, the schedule stays; the repair turns it back and closes the reports", async () => {
    const d = await device(A, "Laser");
    await as(MGR, (db) => setSchedule(db, key(), A.b1, { deviceId: d, kind: "maintenance", intervalDays: 30, nextDueOn: plus(3) }));
    const first = await report(NUR, d, true);
    expect((await get(OWN, d)).device).toMatchObject({ down: false, open: 1 });
    const second = await report(NUR, d, false);
    expect((await get(OWN, d)).device).toMatchObject({ down: true, open: 2 });
    expect(await inbox(MGR, d)).toEqual(["device_problem", "device_problem"]);
    expect(await inbox(MGR2, d)).toEqual([]);
    await repair(NUR, d, [first.reportId, second.reportId]);
    const p = await get(OWN, d);
    expect(p.device).toMatchObject({ down: false, open: 0 });
    expect(p.device.schedules[0].next_due_on).toBe(plus(3));
    expect(p.reports.map((r) => r.repaired_by)).toEqual(["Teknisi Uji", "Teknisi Uji"]);
    expect(p.entries.map((e) => e.result)).toEqual(["ok", "out_of_service"]);
  });
  it("the same key twice records once", async () => {
    const d = await device(A, "Laser"); const k = key();
    const one = await report(NUR, d, false, k); const two = await report(NUR, d, false, k);
    expect([two.reportId, two.replayed]).toEqual([one.reportId, true]);
    const k2 = key();
    const r1 = await repair(NUR, d, [one.reportId], k2); const r2 = await repair(NUR, d, [one.reportId], k2);
    expect(r2.entryId).toBe(r1.entryId);
    expect((await get(OWN, d)).entries).toHaveLength(2);
  });
  it("a report that came in between, or nothing to close, stops the closing", async () => {
    const d = await device(A, "Laser"); const { reportId } = await report(NUR, d, true);
    await report(MGR, d, false);
    expect(await why(repair(NUR, d, [reportId]))).toBe("ERR_VERSION_CONFLICT:reports_changed");
    expect((await get(OWN, d)).device).toMatchObject({ down: true, open: 2 });
    expect(await why(repair(NUR, await device(A, "Laser"), []))).toBe("ERR_VERSION_CONFLICT:nothing_open");
  });
  it("a device put out of use in the logbook itself is closed the same way", async () => {
    const d = await device(A, "Laser");
    await as(MGR, (db) => recordEntry(db, key(), A.b1, { kind: "calibration", performedOn: today(), deviceId: d, result: "out_of_service", performerName: "Vendor" }));
    expect((await get(NUR, d)).device.down).toBe(true);
    await repair(MGR, d, []);
    expect((await get(NUR, d)).device.down).toBe(false);
  });
  it("a correction of an earlier entry of the same day never stands after what happened since; Janji Terdampak reads the same state", async () => {
    const d = await device(A, "Laser");
    const fix = (corrects: string, result: "ok" | "out_of_service", performerName: string) =>
      as(MGR, (db) => recordEntry(db, key(), A.b1, { kind: "maintenance", performedOn: today(), deviceId: d, result, performerName, corrects }));
    const down = async () => (await get(OWN, d)).device.down;
    const { reportId } = await report(NUR, d, false);
    const { entryId } = await repair(NUR, d, [reportId]);
    const broken = (await h.admin.query(`select entry_id as id from device_reports where id = $1`, [reportId])).rows[0].id as string;
    await fix(broken, "out_of_service", "Perawat Satu"); // a typo in the report, after the repair
    expect(await down()).toBe(false);
    await report(NUR, d, false);
    await fix(entryId, "ok", "Budi Santoso"); // a typo in the first repair, after the second breakdown
    expect(await down()).toBe(true);
    expect((await get(OWN, d)).reports.find((r) => r.id === reportId)?.repaired_by).toBe("Budi Santoso"); // the card says what the logbook says now
    // Janji Terdampak: booking_resources_down reads resources_down, which asks device_closed; that one says what the card says.
    const closed = async () => (await h.admin.query(`select device_closed(tenant_id, id) as r from branch_devices where id = $1`, [d])).rows[0].r;
    expect((await h.admin.query(`select prosrc from pg_proc where proname = 'resources_down'`)).rows[0].prosrc).toContain("public.device_closed(d.tenant_id, d.id)");
    expect(await closed()).toBe(true);
    await repair(NUR, d, (await get(NUR, d)).reports.filter((r) => !r.closed_at).map((r) => r.id));
    expect(await closed()).toBe(false);
  });
  it("more open reports than one page of history can still be closed", async () => {
    const d = await device(A, "Laser");
    for (let i = 0; i < 51; i++) await report(NUR, d, true);
    const open = (await get(NUR, d)).reports.filter((r) => !r.closed_at).map((r) => r.id);
    expect(open).toHaveLength(51);
    await repair(NUR, d, open);
    expect((await get(NUR, d)).device.open).toBe(0);
  });
  it("refuses the wrong role, another branch, another clinic and an inactive device", async () => {
    const d = await device(A, "Laser");
    for (const p of [OWN, PH, FO]) expect(await why(report(p, d, true)), p.role).toBe("ERR_FORBIDDEN:role may not use this safety action");
    expect(await why(report(MGR2, d, true))).toBe("ERR_NOT_FOUND:device not found");
    expect(await why(report(NUR, d, true, key(), A.b2))).toBe("ERR_FORBIDDEN:not your active branch");
    expect(await why(report(BMGR, d, true))).toBe("ERR_NOT_FOUND:device not found");
    expect(await why(repair(BMGR, d, []))).toBe("ERR_NOT_FOUND:device not found");
    expect(await why(get(BMGR, d))).toBe("ERR_NOT_FOUND:device not found");
    expect(await why(get(MGR2, d))).toBe("ERR_NOT_FOUND:device not found");
    expect(await why(get(FO, d))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(BMGR, (db) => deviceCards(db, A.b1)))).toBe("ERR_NOT_FOUND:branch not found");
    await h.admin.query(`update branch_devices set is_active = false where id = $1`, [d]);
    expect(await why(report(NUR, d, true))).toBe("ERR_VERSION_CONFLICT:device_inactive");
  });
  it("the tables are closed to the app and keep their rows", async () => {
    const d = await device(A, "Laser"); const { reportId } = await report(NUR, d, true);
    expect(await why(as(MGR, (db) => db.query(`select 1 from device_reports`)))).toBe("raw:42501");
    expect(await why(h.admin.query(`update device_reports set problem = 'lain' where id = $1`, [reportId]))).toBe("raw:42501");
    expect(await why(h.admin.query(`delete from device_reports where id = $1`, [reportId]))).toBe("raw:42501");
  });
});

describe("the card", () => {
  it("only the manager of the branch writes it; a stale version is refused; every field may be empty", async () => {
    const d = await device(A, "Laser");
    const save = (p: P, version: number, more: object = {}) => as(p, (db) => saveDeviceCard(db, key(), p.branch ?? A.b1, { deviceId: d, version, ...more }));
    await save(MGR, 0);
    await save(MGR, 1, { serialNo: "SN-1", warrantyUntil: plus(10), technicianPhone: "0812 3456 789" });
    expect((await get(OWN, d)).device.card).toMatchObject({ serial_no: "SN-1", version: 2 });
    expect(await why(save(MGR, 1, { serialNo: "SN-2" }))).toBe("ERR_VERSION_CONFLICT:card_changed");
    expect(await why(save(MGR, 2, { boughtOn: plus(1) }))).toBe("ERR_INVALID_INPUT:bought_on");
    expect(await why(save(MGR, 2, { boughtOn: plus(-1), warrantyUntil: plus(-2) }))).toBe("ERR_INVALID_INPUT:warranty_until");
    expect(await why(save(MGR, 2, { technicianPhone: "telepon saja" }))).toBe("ERR_INVALID_INPUT:technician_phone");
    expect(await why(save(NUR, 2))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(save(MGR2, 2))).toBe("ERR_NOT_FOUND:device not found");
    expect(await why(save(BMGR, 2))).toBe("ERR_NOT_FOUND:device not found");
  });
  it("lists what needs somebody first and names the active devices without a schedule", async () => {
    const t = await tenant(); const mgr = await person(t, "manager");
    const [ok, down, off] = [await device(t, "A"), await device(t, "Z"), await device(t, "B")];
    await h.admin.query(`update branch_devices set is_active = false where id = $1`, [off]);
    await as(mgr, (db) => reportDevice(db, key(), t.b1, { deviceId: down, usable: false, problem: "Rusak" }));
    await as(mgr, (db) => setSchedule(db, key(), t.b1, { deviceId: ok, kind: "calibration", intervalDays: 90, nextDueOn: plus(9) }));
    const l = await as(mgr, (db) => deviceCards(db, t.b1));
    expect(l.devices.map((x) => x.id)).toEqual([down, ok, off]);
    expect(unscheduled(l.devices).map((x) => x.id)).toEqual([down]);
  });
  it("reminds of a warranty within 30 days once, and again when the end date changes", async () => {
    const t = await tenant(); const mgr = await person(t, "manager"); const d = await device(t, "Laser");
    const save = (version: number, until: string) => as(mgr, (db) => saveDeviceCard(db, key(), t.b1, { deviceId: d, version, warrantyUntil: until }));
    await save(0, plus(31));
    await runDueScan(app); expect(await inbox(mgr, d)).toEqual([]);
    await save(1, plus(30));
    await runDueScan(app); await runDueScan(app); expect(await inbox(mgr, d)).toEqual(["device_warranty_ending"]);
    await save(2, plus(12));
    await runDueScan(app); expect(await inbox(mgr, d)).toHaveLength(2);
  });
  it("words of the warranty", () => {
    const w = (until: string | null) => warranty({ card: { warranty_until: until } as never }, "2026-12-24");
    expect([w(null), w("2026-12-23")?.state, w("2026-12-24")?.state, w("2027-01-23")?.state, w("2027-01-24")?.state]).toEqual([null, "ended", "soon", "soon", "running"]);
  });
});
