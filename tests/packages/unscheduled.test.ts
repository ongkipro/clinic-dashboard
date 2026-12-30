// Packages without a next appointment: the task of the BC (package_stage in followup_scan_tenant) and the list Belum Dijadwalkan. The clinic's own
// interval counts, 30 days without one; a package never started is due 14 days after the sale; an appointment to come of the patient, for any
// service, takes the package from both at once; other roles, branches and clinics. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unscheduledPackages } from "../../src/modules/packages/extension";
import { runFollowupScan } from "../../src/modules/crm/followups/scan";
import { addDays, code, dayAt, type P, packageWorld, type PackageWorld } from "./package-world";

let w: PackageWorld;
let CS: P; let BC2: P;
let item = "";
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs"); BC2 = await w.person(w.A, "bc", w.A.b2);
  item = await w.packageItem("JADWAL", 1_800_000, [{ serviceItemId: w.facial, count: 3 }]);
}, 300_000);
afterAll(() => w?.close());

const sold = async (name: string, days = 0) => {
  const pid = await w.patient(w.A, w.A.b1, name);
  const { pkg } = await w.sell(w.FO, pid, item, 1_800_000);
  if (days) await w.backdate(pkg, days);
  return { pid, pkg };
};
const tasks = (pkg: string) => q(`select step, state, outcome, due_on::text due from followups where rule_code = 'package_stage' and source_id = $1 order by created_at, step`, [pkg]);
const scan = (day = 0) => runFollowupScan(w.worker, dayAt(day));
const list = (p: P) => w.as(p, unscheduledPackages);
const mine = async (pkg: string, p = w.FO) => (await list(p)).rows.find((x) => x.id === pkg);
async function guardOff<T>(table: string, fn: () => Promise<T>): Promise<T> {
  await q(`alter table ${table} disable trigger ${table}_guard`);
  try { return await fn(); } finally { await q(`alter table ${table} enable always trigger ${table}_guard`); }
}
const book = (pid: string, days: number) => guardOff("appointments", async () => (await q(
  `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
   values ($1, $2, $3, $4, $5, now() + make_interval(days => $6), now() + make_interval(days => $6, mins => 30), 'booked', 'phone', $7, 'fo_cashier') returning id`,
  [w.A.tenantId, w.A.b1, pid, w.laserV, w.DOC.staffId, days, w.FO.staffId]))[0].id as string);
const cancel = (id: string) => guardOff("appointments", () => q(`update appointments set state = 'cancelled', state_reason = 'Uji', state_changed_at = now(), state_changed_by = created_by where id = $1`, [id]));

describe("a package without a next appointment", () => {
  it("never started: due 14 days after the sale, one task, however often the scan runs", async () => {
    const a = await sold("Pasien Belum Mulai", 13);
    expect(await mine(a.pkg)).toMatchObject({ left: 3, last_on: null, not_started: true, due: false, due_on: dayAt(1) });
    await scan();
    expect(await tasks(a.pkg)).toEqual([]);
    await scan(1); await scan(1);
    expect(await tasks(a.pkg)).toEqual([{ step: "not_started", state: "open", outcome: null, due: dayAt(1) }]);
  });
  it("after a session: 30 days, or the interval the clinic confirmed; the task of the earlier step is closed", async () => {
    const a = await sold("Pasien Jarak Sesi", 20);
    await scan();
    expect((await tasks(a.pkg)).map((x) => [x.step, x.state])).toEqual([["not_started", "open"]]);
    await w.perform(a.pid, a.pkg);
    await scan();
    expect((await tasks(a.pkg)).map((x) => [x.step, x.state, x.outcome])).toEqual([["not_started", "dismissed", "diganti"]]);
    expect(await mine(a.pkg)).toMatchObject({ left: 2, last_on: dayAt(), due_on: dayAt(30), not_started: false });
    await q(`insert into service_interval_rules (tenant_id, item_id, min_days, source, effective_from, confirmed_by, confirmed_as, everywhere) values ($1, $2, 21, 'Manual alat', $3, $4, 'facility_head', true)`,
      [w.A.tenantId, w.facial, addDays(dayAt(), -30), w.FH.staffId]);
    expect(await mine(a.pkg)).toMatchObject({ due_on: dayAt(21) });
    await scan(20);
    expect((await tasks(a.pkg)).filter((x) => x.state === "open")).toEqual([]);
    await scan(21);
    expect((await tasks(a.pkg)).filter((x) => x.state === "open")).toMatchObject([{ step: "stage_2", due: dayAt(21) }]);
  });
  it("an appointment of the patient for any service closes the task at once; cancelled, the package comes back", async () => {
    const a = await sold("Pasien Sudah Janji", 20);
    await scan();
    expect((await tasks(a.pkg)).map((x) => x.state)).toEqual(["open"]);
    const apt = await book(a.pid, 5);
    expect((await tasks(a.pkg)).map((x) => [x.state, x.outcome])).toEqual([["dismissed", "diganti"]]);
    expect(await mine(a.pkg)).toBeUndefined();
    await scan();
    expect(await tasks(a.pkg)).toHaveLength(1);
    await cancel(apt);
    expect(await mine(a.pkg)).toMatchObject({ due: true });
    await scan(); await scan();
    expect((await tasks(a.pkg)).map((x) => [x.step, x.state])).toEqual([["not_started", "dismissed"], ["not_started_2", "open"]]);
  });
  it("read by owner, manager, front desk, Central CS and BC of the branch, without amounts; nobody else, no other branch or clinic", async () => {
    const a = await sold("Pasien Hak Baca", 20);
    for (const p of [w.OWN, w.MGR, w.FO, CS, w.BC]) {
      const r = await mine(a.pkg, p);
      expect(r, p.role).toMatchObject({ due: true, patient: { id: a.pid } });
      expect(Object.keys(r!).sort(), p.role).toEqual(["branch", "branch_id", "due", "due_on", "id", "last_day", "last_on", "left", "name", "not_started", "patient"]);
    }
    for (const p of [w.MGR2, w.FO2, BC2]) expect(await mine(a.pkg, p), p.role).toBeUndefined();
    for (const p of [w.BOWN, w.BMGR]) expect((await list(p)).rows, p.role).toEqual([]);
    for (const p of [w.DOC, w.NUR, w.PH]) expect(await code(list(p)), p.role).toBe("ERR_FORBIDDEN");
  });
  it("0669: counts ending packages over all rows and orders ending-early before due before later", async () => {
    const before = await list(w.FO);
    const dueSoon = await sold("Pasien Sudah Waktunya", 20);
    const later = await sold("Pasien Masih Lama", 10);
    const endingEarly = await sold("Pasien Habis Duluan", 0);
    await w.setEnd(endingEarly.pkg, `${dayAt(5)} 23:00:00`);
    const after = await list(w.FO);
    expect(after.ending).toBe(before.ending + 1);
    const three = new Set([endingEarly.pkg, dueSoon.pkg, later.pkg]);
    expect(after.rows.filter((x) => three.has(x.id)).map((x) => x.id)).toEqual([endingEarly.pkg, dueSoon.pkg, later.pkg]);
  });
});
