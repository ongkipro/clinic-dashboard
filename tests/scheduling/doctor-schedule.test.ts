// Jadwal Dokter (q-market-1, 0323): a doctor who works at two branches is found with both, for the desk, Central CS and BC. Leave and the last working day
// read as "Tidak praktik" and never say why; a branch without any hours says that they are not entered; Buat Janji only where the role may book.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { doctorSchedule } from "../../src/modules/scheduling/rosters/doctors";
import { addDays, code, type P, type PackageWorld, packageWorld } from "../packages/package-world";

vi.mock("server-only", () => ({}));
const { doctorDay, doctorPlaces, doctorText, branchText, branchDays } = await import("../../src/app/(app)/jadwal/dokter/schedule");

let w: PackageWorld;
let CS: P;
let today: string;
const shift = (p: P, branch: string, date: string, starts: string, ends: string, kind = "work") => w.h.admin.query(
  `insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [w.A.tenantId, branch, p.staffId, date, starts, ends, kind, w.OWN.staffId]);

beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs");
  today = (await w.h.admin.query(`select to_char(clock_timestamp() at time zone timezone, 'YYYY-MM-DD') as d from branches where id = $1`, [w.A.b1])).rows[0].d;
  await w.h.admin.query(`delete from staff_shifts where tenant_id = $1 and staff_id = $2`, [w.A.tenantId, w.DOC.staffId]);
  const role = (await w.h.admin.query(`select staff_role_id from staff_branches where tenant_id = $1 and staff_id = $2 and role = 'doctor'`, [w.A.tenantId, w.DOC.staffId])).rows[0].staff_role_id;
  await w.h.admin.query(`insert into staff_branches (tenant_id, staff_id, role, branch_id, staff_role_id) values ($1,$2,'doctor',$3,$4) on conflict do nothing`, [w.A.tenantId, w.DOC.staffId, w.A.b2, role]);
  await shift(w.DOC, w.A.b1, addDays(today, 1), "09:00", "17:00");
  await shift(w.DOC, w.A.b1, addDays(today, 1), "12:00", "13:00", "break");
  await shift(w.DOC, w.A.b2, addDays(today, 2), "10:00", "15:00");
  await shift(w.DOC, w.A.b1, addDays(today, 3), "09:00", "17:00"); // a day of leave
  await shift(w.DOC, w.A.b1, addDays(today, 14), "09:00", "17:00"); // outside the 14 days
  await w.h.admin.query(`insert into staff_leave (tenant_id, branch_id, staff_id, kind, from_date, to_date, reason, created_by) values ($1,$2,$3,'sick',$4,$4,'Demam tinggi',$5)`,
    [w.A.tenantId, w.A.b1, w.DOC.staffId, addDays(today, 3), w.OWN.staffId]);
}, 300_000);
afterAll(async () => { await w?.close(); });

const read = (p: P) => w.as(p, (db) => doctorSchedule(db));

describe("doctor_schedule", () => {
  it("lists both branches of the doctor, cuts the break, and never says that a day is leave", async () => {
    const s = await read(w.FO);
    const d = s.doctors.find((x) => x.id === w.DOC.staffId)!;
    const [b1, b2] = [w.A.b1, w.A.b2].map((id) => s.branches.find((b) => b.id === id)!);
    expect(doctorDay(d, b1, addDays(today, 1))).toMatchObject({ state: "work", hours: "09.00–12.00, 13.00–17.00 WIB" });
    expect(doctorDay(d, b2, addDays(today, 2)).state).toBe("work");
    expect(doctorDay(d, b1, addDays(today, 3))).toMatchObject({ state: "off", hours: "Tidak praktik" });
    expect(doctorDay(d, b2, addDays(today, 5))).toMatchObject({ state: "unknown", hours: "Jadwal belum diisi" });
    expect(d.shifts.every((x) => x.date <= addDays(today, 13))).toBe(true);
    expect(JSON.stringify(s)).not.toMatch(/sick|Demam/);
    const text = doctorText(d, doctorPlaces(s, d));
    expect(text).toContain("09.00–12.00, 13.00–17.00 WIB");
    expect(text).not.toMatch(/Tidak praktik|belum diisi|cuti|sakit/i);
    expect(branchText(b2, [d], branchDays(b2, s.days))).toContain(`${d.name} 10.00–15.00`);
  });

  it("closes with the branch and ends with the last working day", async () => {
    await w.h.admin.query(`insert into branch_closures (tenant_id, branch_id, closed_on, reason, created_by) values ($1,$2,$3,'Libur bersama',$4)`, [w.A.tenantId, w.A.b2, addDays(today, 2), w.OWN.staffId]);
    let s = await read(CS);
    const doc = (x: typeof s) => x.doctors.find((y) => y.id === w.DOC.staffId)!;
    expect(doctorDay(doc(s), s.branches.find((b) => b.id === w.A.b2)!, addDays(today, 2)).state).toBe("closed");
    await w.h.admin.query(`update memberships m set effective_to = (($2::date + 1)::timestamp at time zone 'Asia/Jakarta') from staff s where s.id = $1 and m.id = s.membership_id`, [w.DOC.staffId, today]);
    s = await read(CS);
    expect(doc(s).shifts).toEqual([]);
    await w.h.admin.query(`update memberships m set effective_to = null from staff s where s.id = $1 and m.id = s.membership_id`, [w.DOC.staffId]);
  });

  it("an absence is cut by the days of the branch that reads it, in its own time zone (outside review 014 of 25 December)", async () => {
    await w.h.admin.query(`update branches set timezone = 'Asia/Jayapura' where id = $1`, [w.A.b2]); // two hours ahead
    const d = addDays(today, 6), at = (t: string) => `${d}T${t}:00+07:00`;
    await w.h.admin.query(`insert into resource_outages (tenant_id, branch_id, kind, resource_id, starts_at, ends_at, recorded_by, recorded_as) values ($1, $2, 'staff', $3, $4, $5, $6, 'manager')`,
      [w.A.tenantId, w.A.b1, w.DOC.staffId, at("20:00"), at("23:59"), w.OWN.staffId]);
    const cuts = async (branch: string) => (await read(CS)).doctors.find((x) => x.id === w.DOC.staffId)!.shifts.filter((x) => x.branch === branch && x.kind === "break" && x.date >= d).map((x) => [x.date, x.starts, x.ends]);
    try {
      expect(await cuts(w.A.b1)).toEqual([[d, "20:00", "23:59"]]);
      expect(await cuts(w.A.b2)).toEqual([[d, "22:00", "24:00"], [addDays(d, 1), "00:00", "01:59"]]);
    } finally { await w.h.admin.query(`update branches set timezone = 'Asia/Jakarta' where id = $1`, [w.A.b2]); }
  });

  it("lets the desk book at its own branch only, Central CS everywhere, BC nowhere", async () => {
    const book = async (p: P) => Object.fromEntries((await read(p)).branches.map((b) => [b.id, b.book]));
    expect(await book(w.FO)).toMatchObject({ [w.A.b1]: true, [w.A.b2]: false });
    expect(Object.values(await book(CS)).every(Boolean)).toBe(true);
    expect(Object.values(await book(w.BC)).some(Boolean)).toBe(false);
  });

  it("refuses the roles with Jadwal Staf or without a reason to know, and shows nothing of another clinic", async () => {
    for (const p of [w.OWN, w.MGR, w.DOC, w.NUR, w.PH, w.FIN, w.AU]) expect(await code(read(p)), p.role).toBe("ERR_FORBIDDEN");
    const other = await read(await w.person(w.B, "central_cs"));
    expect(JSON.stringify(other)).not.toContain(w.DOC.staffId);
    expect(other.branches.map((b) => b.id)).not.toContain(w.A.b1);
  });
});
