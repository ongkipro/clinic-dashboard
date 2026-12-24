// Attack on GAPS N02 (0229): merged records, two people at once, several units, a refund, a package shared with a relative, a skipped number and
// the day at midnight. Companion of arrival.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { upsertRoom } from "../../src/modules/org/branches/branches";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { addBeneficiary, setPackageSharing } from "../../src/modules/packages/sharing/sharing";
import { dutyToday } from "../../src/modules/scheduling/rosters/duty";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { beingServed, callTicket, listOf, queueBoard, skipTicket, walkIn } from "../../src/modules/visits/queue/queue";
import { arrivalFacts, closeVisit, closingOpen, today } from "../../src/modules/visits/visits";
import { addDays, dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
beforeAll(async () => { w = await packageWorld(); }, 300_000);
afterAll(async () => { await w?.close(); });

const facts = (p: P, branch = w.A.b1) => w.as(p, (db) => arrivalFacts(db, branch));
const left = (p: P, v: string) => w.as(p, (db) => closingOpen(db, v));
async function bill(pid: string, visit: string, lines: { itemId: string; quantity: number }[], amount: number) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: visit }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, lines));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
  return invoiceId;
}
const merge = (survivor: string, merged: string) => w.h.admin.query(
  `insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Rekam ganda sintetis', $4, 'records_officer')`,
  [w.A.tenantId, survivor, merged, w.OWN.staffId]);

describe("closing question", () => {
  it("counts units: three paid and one done leaves two; a very large number stays a number", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await bill(pid, v, [{ itemId: w.facial, quantity: 3 }], 1_800_000);
    const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    expect((await left(w.FO, v)).undone).toEqual([{ name: "Facial Paket", quantity: 2, package: false }]);
  }, 60_000);

  it("a service whose money went back is no longer named", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const v = await w.visit(pid, w.A.b1);
    const inv = await bill(pid, v, [{ itemId: w.facial, quantity: 1 }], 600_000);
    expect((await left(w.FO, v)).undone).toHaveLength(1);
    const line = (await w.h.admin.query(`select id from invoice_lines where invoice_id = $1`, [inv])).rows[0].id as string;
    const r = await w.as(w.MGR, (db) => requestRefund(db, key(), line, { amount: 600_000, destination: "balance", reason: "Pasien batal" }));
    expect(r.state).toBe("paid");
    expect((await left(w.FO, v)).undone).toEqual([]);
  }, 60_000);

  it("a visit under a merged record is read like the surviving one, on the board too", async () => {
    const old = await w.patient(w.A, w.A.b1, "Rekam Lama");
    const kept = await w.patient(w.A, w.A.b1, "Rekam Utama");
    const v = await w.visit(old, w.A.b1);
    await bill(old, v, [{ itemId: w.facial, quantity: 1 }], 600_000);
    await merge(kept, old);
    expect((await left(w.FO, v)).undone).toEqual([{ name: "Facial Paket", quantity: 1, package: false }]);
    const f = await facts(w.FO);
    const row = (await w.as(w.FO, (db) => today(db, w.A.b1))).visits.find((x) => x.id === v)!;
    expect(row.patientId).toBe(kept);
    expect(f.missing[row.patientId]).toEqual([]);
  }, 60_000);

  it("two people close at once: one closes, the other hears that it is closed; the question still answers afterwards", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const v = await w.visit(pid, w.A.b1);
    await w.as(w.DOC, (db) => openExam(db, key(), v));
    const out = await Promise.all([w.FO, w.MGR].map((p) => why(w.as(p, (db) => closeVisit(db, key(), v)))));
    expect(out.sort()).toEqual(["ERR_VERSION_CONFLICT:already_closed", "ok"]);
    expect((await left(w.FO, v)).doctor).not.toBeNull();
  }, 60_000);
});

describe("walk-in and the board", () => {
  it("two people register the same patient at once: one visit, one number, the other hears why", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const out = await Promise.all([w.FO, w.MGR].map((p) => why(w.as(p, (db) => walkIn(db, key(), pid, null, false, "produk")))));
    expect(out.sort()).toEqual(["ERR_VERSION_CONFLICT:already_open", "ok"]);
  });

  it("a patient called on after the intake who does not come is Dilewati, not Sedang dilayani", async () => {
    await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Ruang Serang", kind: "consultation" }));
    const room = (await w.h.admin.query(`select id from rooms where branch_id = $1 and name = 'Ruang Serang'`, [w.A.b1])).rows[0].id as string;
    const v = await w.as(w.FO, async (db) => walkIn(db, key(), await w.patient(w.A, w.A.b1), null));
    const look = async () => {
      const t = (await w.as(w.FO, (db) => queueBoard(db, null))).tickets.find((x) => x.visitId === v.visitId)!;
      return { id: t.id, state: t.state, served: beingServed(t, (await facts(w.FO)).visits[v.visitId].servedAt) };
    };
    await w.as(w.DOC, (db) => openExam(db, key(), v.visitId));
    const { id } = await look();
    await w.as(w.FO, (db) => callTicket(db, key(), id, room));
    await w.as(w.FO, (db) => skipTicket(db, key(), id));
    expect(await look()).toMatchObject({ state: "skipped", served: false });
    await w.as(w.FO, (db) => callTicket(db, key(), id, room));
    expect(await look()).toMatchObject({ state: "called", served: false });
  }, 60_000);

  it("the four lists of the board, one per number", () => {
    const at = new Date("2026-12-24T03:00:00Z");
    const later = new Date(at.getTime() + 60_000);
    expect(([["waiting", null], ["called", later], ["skipped", later], ["done", later]] as const).map(([state, calledAt]) => [listOf({ state, calledAt }, null), listOf({ state, calledAt }, at)]))
      .toEqual([["menunggu", "dilayani"], ["dipanggil", "dipanggil"], ["dilewati", "dilewati"], ["selesai", "selesai"]]);
  });

  it("Paket aktif stands beside a relative who may use the package, not beside another patient", async () => {
    const item = await w.packageItem("N02S", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    await w.as(w.OWN, (db) => setPackageSharing(db, key(), item, true, "Paket keluarga"));
    const holder = await w.patient(w.A, w.A.b1);
    const child = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, holder, item, 1_000_000);
    const v = await w.visit(child, w.A.b1);
    expect((await facts(w.FO)).visits[v].package).toBeNull();
    await w.as(w.FO, (db) => addBeneficiary(db, key(), pkg, child, "Anak pemilik paket"));
    expect((await facts(w.FO)).visits[v].package).toBe("active");
  }, 60_000);

  it("a visit left open since yesterday has its facts and no number of today; an old row has no purpose", async () => {
    const v = await w.visit(await w.patient(w.A, w.A.b1), w.A.b1, "now() - interval '1 day'");
    expect((await facts(w.FO)).visits[v]).toMatchObject({ purpose: null, service: null, servedAt: null, package: null });
    expect((await w.as(w.FO, (db) => queueBoard(db, null))).tickets.some((t) => t.visitId === v)).toBe(false);
  });
});

describe("Bertugas hari ini", () => {
  it("the day is the branch's own day; a cancelled leave does not count", async () => {
    const day = dayAt(0, "Asia/Jayapura");
    const add = (date: string, starts: string, ends: string) => w.h.admin.query(
      `insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, $4, $5, $6, 'work', $7)`,
      [w.A.tenantId, w.A.b3, w.FO3.staffId, date, starts, ends, w.OWN.staffId]);
    await w.h.admin.query(`alter table staff_shifts disable trigger user`); // yesterday's row was written yesterday
    try { await add(addDays(day, -1), "08:00", "09:00"); } finally { await w.h.admin.query(`alter table staff_shifts enable trigger user`); }
    await add(addDays(day, 1), "08:00", "09:00");
    const ask = () => w.as(w.FO3, (db) => dutyToday(db, w.A.b3));
    expect(await ask()).toEqual({ today: day, staff: [] });
    await add(day, "10:00", "18:00");
    await w.h.admin.query(`insert into staff_leave (tenant_id, branch_id, staff_id, kind, from_date, to_date, reason, created_by) values ($1, $2, $3, 'leave', $4, $4, 'Cuti sintetis', $5)`,
      [w.A.tenantId, w.A.b3, w.FO3.staffId, day, w.OWN.staffId]);
    expect((await ask()).staff.map((x) => x.away)).toEqual([true]);
    await w.h.admin.query(`update staff_leave set cancelled_at = clock_timestamp(), cancelled_by = $2, cancel_reason = 'Tidak jadi' where staff_id = $1`, [w.FO3.staffId, w.OWN.staffId]);
    expect((await ask()).staff).toMatchObject([{ id: w.FO3.staffId, roles: ["fo_cashier"], hours: [{ starts: "10:00", ends: "18:00" }], away: false }]);
  });
});
