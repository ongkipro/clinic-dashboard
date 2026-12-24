// Migration 0325 at the front desk: a performer who was replaced and the DP (P28 c), a replacement while the booking still waits for its DP (P28-5), the permit
// that is not in force on the day of a booking (question 33), and the DP amount that Central CS does not read (N10). Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { forfeitTerms } from "../cashier/dp-forfeit";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { receiveDeposit } from "../../src/modules/cashier/deposits/deposits";
import { lateOptions } from "../../src/modules/cashier/deposits/holds";
import { publish } from "../../src/modules/catalog/catalog";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { replaceStaff } from "../../src/modules/org/staff/leaving";
import { appointmentDetail, cancelAppointment, markNoShow, noShowResults, permitsExpired, permitsNotValid } from "../../src/modules/scheduling/appointments/appointments";
import { setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { changeSetting } from "../../src/modules/settings/settings";
import { addDays, code, dayAt, key, type P, packageWorld, type PackageWorld } from "../packages/package-world";

let w: PackageWorld;
let CS: P;
let svc: { itemId: string; versionId: string };
const DP = 200_000;
const MIN = 60_000;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
async function off<T>(table: string, fn: () => Promise<T>): Promise<T> {
  await w.h.admin.query(`alter table ${table} disable trigger ${table}_guard`);
  try { return await fn(); } finally { await w.h.admin.query(`alter table ${table} enable always trigger ${table}_guard`); }
}
const monday = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
async function doctor() {
  const d = await w.person(w.A, "doctor", w.A.b1);
  for (const week of new Set([0, 7].map((n) => monday(dayAt(n))))) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(week, i)).filter((x) => x >= dayAt());
    await w.as(w.OWN, (db) => setWeek(db, w.A.b1, week, [d.staffId], days.map((date) => ({ staffId: d.staffId, date, starts: "00:00", ends: "23:45", kind: "work" as const }))));
  }
  return d;
}
const leaves = (p: P) => q(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [p.staffId]);
/** A booking with this doctor, at that time; the guard is off for the insert only. */
async function booking(doc: P, start: Date, state: "booked" | "held" = "booked") {
  const pid = await w.patient(w.A, w.A.b1);
  await w.h.admin.query(`select set_config('app.tenant_id', $1, false)`, [w.A.tenantId]); // the terms trigger reads the clinic
  const id = await off("appointments", async () => (await q(
    `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until, channel, created_by, created_as, created_at)
     values ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '30 minutes', $7, case when $7 = 'held' then now() + interval '30 minutes' end, 'phone', $8, 'fo_cashier', now() - interval '3 days') returning id`,
    [w.A.tenantId, w.A.b1, pid, svc.versionId, doc.staffId, start, state, w.FO.staffId]))[0].id as string)
    .finally(() => w.h.admin.query(`select set_config('app.tenant_id', '', false)`));
  return { id, pid };
}
const pay = async (id: string) => (await w.as(w.FO, (db) => receiveDeposit(db, key(), id, { method: "cash", cashTendered: DP }))).deposit_id;
const dep = async (id: string) => (await q(`select state from booking_deposits where id = $1`, [id]))[0].state as string;
const claims = async (id: string) => (await q(`select state, cause from deposit_claims where deposit_id = $1`, [id]));
const noonTomorrow = () => new Date(`${dayAt(1)}T12:00:00+07:00`);

beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs");
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "SB-KONS" }, {
    name: "Layanan Sebab Klinik", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    resources: [{ kind: "room", code: "consultation" }], booking_dp_enabled: true, booking_dp_amount: DP,
  } as never, "Layanan baru"));
  if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
  svc = { itemId: v.itemId, versionId: v.versionId };
  await w.as(w.OWN, (db) => setHours(db, w.A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "23:45" }))));
  await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Konsul", kind: "consultation" }));
  await w.as(w.OWN, (db) => setServices(db, w.A.b1, [svc.itemId]));
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 48 }, reason: "Uji DP" }));
  await w.as(w.OWN, forfeitTerms);
}, 300_000);
afterAll(() => w?.close());

describe("the clinic put somebody else in the place of the performer", () => {
  it("she does not want the other one: front office cancels inside the limit and nothing is forfeited", async () => {
    const [x, y] = [await doctor(), await doctor()];
    const b = await booking(x, noonTomorrow());
    const d = await pay(b.id);
    await leaves(x);
    await w.as(w.FO, (db) => replaceStaff(db, b.id, y.staffId));
    expect((await w.as(w.FO, (db) => appointmentDetail(db, b.id))).deposit?.resultNow).toBe("waiting");
    await w.as(w.FO, (db) => cancelAppointment(db, key(), b.id, "Pasien tidak mau diganti"));
    expect([await dep(d), await claims(d)]).toEqual(["held", [{ state: "waiting", cause: "clinic" }]]);
  });
  it("she kept the booking and did not come: the ordinary rule", async () => {
    const [x, y] = [await doctor(), await doctor()];
    const b = await booking(x, noonTomorrow());
    const d = await pay(b.id);
    await leaves(x);
    await w.as(w.FO, (db) => replaceStaff(db, b.id, y.staffId));
    await off("appointments", () => q(`update appointments set starts_at = starts_at - interval '2 days', ends_at = ends_at - interval '2 days' where id = $1`, [b.id]));
    expect((await w.as(w.FO, (db) => noShowResults(db, w.A.b1, dayAt(-2), dayAt(1))))[b.id]).toBe("forfeited");
    await w.as(w.FO, (db) => markNoShow(db, key(), b.id));
    expect([await dep(d), await claims(d)]).toEqual(["forfeited", []]);
  });
  it("while the booking waits for its DP: replaced, the deadline stays, and a DP paid after that is one for the new performer", async () => {
    const [x, y] = [await doctor(), await doctor()];
    const b = await booking(x, noonTomorrow(), "held");
    const until = async () => (await q(`select state, hold_until, performer_staff_id p from appointments where id = $1`, [b.id]))[0];
    const before = await until();
    await leaves(x);
    await w.as(w.FO, (db) => replaceStaff(db, b.id, y.staffId));
    expect(await until()).toEqual({ ...before, p: y.staffId });
    const d = await pay(b.id);
    expect((await w.as(w.FO, (db) => appointmentDetail(db, b.id))).deposit?.resultNow).toBe("forfeited");
    expect(await dep(d)).toBe("held");
  });
});

describe("a permit that is not in force on the day (33)", () => {
  const add = async (p: P, kind: "str" | "sip", branch: string | null, o: { state?: string; until?: string } = {}) => {
    const id = (await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
      values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`, [w.A.tenantId, p.staffId, kind, `UJI-${crypto.randomUUID().slice(0, 8)}`, branch, o.until ?? (branch ? "2099-12-31" : null), w.OWN.staffId]))[0].id as string;
    if (o.state !== "pending") await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, w.FH.staffId]);
    if (o.state === "suspended" || o.state === "revoked") await off("staff_credentials", () => q(`update staff_credentials set state = $2, ended_at = now(), ended_by = $3, end_reason = 'Uji izin' where id = $1`, [id, o.state, w.FH.staffId]));
  };
  it("not recorded, not checked, suspended, withdrawn or for another branch give the same answer; in force and run out are not in it", async () => {
    const made: Record<string, P> = {};
    for (const n of ["none", "pending", "suspended", "revoked", "elsewhere", "good", "expired"]) made[n] = await w.person(w.A, "doctor", w.A.b1, w.A.b2);
    for (const [n, p] of Object.entries(made)) if (n !== "none") {
      await add(p, "str", null);
      await add(p, "sip", n === "elsewhere" ? w.A.b2 : w.A.b1, { state: n, until: n === "expired" ? dayAt(-3) : undefined });
    }
    const names = (ids: string[]) => Object.entries(made).filter(([, p]) => ids.includes(p.staffId)).map(([n]) => n).sort();
    for (const p of [w.FO, CS, w.MGR, w.OWN]) {
      const ids = await w.as(p, (db) => permitsNotValid(db, w.A.b1, dayAt(1)));
      expect(names(ids), p.role).toEqual(["elsewhere", "none", "pending", "revoked", "suspended"]);
      expect(ids.every((x) => typeof x === "string"), "ids only, never which reason").toBe(true);
    }
    expect(names(await w.as(w.FO, (db) => permitsExpired(db, w.A.b1, dayAt(1))))).toEqual(["expired"]);
  });
  it("another branch, another clinic and a role that does not book are refused", async () => {
    for (const p of [w.FO2, w.MGR2, w.BOWN, w.BMGR]) expect(await code(w.as(p, (db) => permitsNotValid(db, w.A.b1, dayAt(1)))), p.role).toBe("ERR_NOT_FOUND");
    for (const p of [w.NUR, w.FIN, w.DOC]) expect(await code(w.as(p, (db) => permitsNotValid(db, w.A.b1, dayAt(1)))), p.role).toBe("ERR_FORBIDDEN");
  });
});

it("Central CS reads that a DP is held, not how much (N10)", async () => {
  const b = await booking(await doctor(), new Date(Math.floor(Date.now() / MIN) * MIN + 5 * MIN));
  await pay(b.id);
  const raw = async (p: P) => (await w.as(p, (db) => db.query(`select appointment_late_options($1) as r`, [b.id]))).rows[0].r as { deposit_held: boolean; deposit: number | null };
  expect(await raw(CS)).toMatchObject({ deposit_held: true, deposit: null });
  expect(await raw(w.FO)).toMatchObject({ deposit_held: true, deposit: DP });
  expect(JSON.stringify(await w.as(CS, (db) => lateOptions(db, b.id)))).not.toContain(String(DP));
});
