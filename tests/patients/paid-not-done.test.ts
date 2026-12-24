// GAPS N03.3 (0226): "Sudah dibayar, belum dikerjakan" on the profile for the money readers. A list of work without an amount: paid and not
// started appears; unpaid, started, refunded or a package session does not; a treatment at a later visit takes it off. Refusals: a role without
// money access, another branch's bill for front office and manager, another clinic.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { payRefund, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { paidNotDone } from "../../src/modules/patients/profile";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { code, key, type P, type PackageWorld, packageWorld } from "../packages/package-world";

let w: PackageWorld;
beforeAll(async () => { w = await packageWorld(); }, 300_000);
afterAll(async () => { await w?.close(); });

const list = (p: P, pid: string) => w.as(p, (db) => paidNotDone(db, pid));
async function bill(pid: string, visit: string, lines: { itemId: string; quantity: number }[], amount: number) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: visit }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, lines));
  if (amount) await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
  return invoiceId;
}
const treat = async (v: string, item: string) => {
  const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: item, performerId: w.DOC.staffId, identityConfirmed: true }));
  await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
};

describe("paid, not done yet", () => {
  it("a paid service stands there until its treatment starts; no amount is given", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.laserV]);
    expect(await list(w.FO, pid)).toEqual([]);
    await bill(pid, v, [{ itemId: w.facial, quantity: 1 }, { itemId: w.laser, quantity: 1 }], 1_800_000);
    const both = await list(w.FO, pid);
    expect(both.map((x) => [x.name, x.quantity, x.branch]).sort()).toEqual([["Facial Paket", 1, "PK1"], ["Laser Paket", 1, "PK1"]]);
    expect(Object.keys(both[0]).sort()).toEqual(["at", "branch", "name", "quantity"]);
    await treat(v, items[0]);
    for (const p of [w.FO, w.MGR, w.OWN, w.FIN]) expect((await list(p, pid)).map((x) => x.name), p.role).toEqual(["Laser Paket"]);
    await treat(v, items[1]);
    expect(await list(w.FO, pid)).toEqual([]);
  });

  it("an unpaid bill is not here; a package session is not here", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await bill(pid, v, [{ itemId: w.facial, quantity: 1 }], 0);
    expect(await list(w.FO, pid)).toEqual([]);
    const pkg = await w.packageItem("PND", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const other = await w.patient(w.A, w.A.b1);
    await w.sell(w.FO, other, pkg, 1_000_000);
    expect(await list(w.FO, other)).toEqual([]);
  });

  it("a refund that is paid takes it off", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const inv = await bill(pid, v, [{ itemId: w.facial, quantity: 1 }], 600_000);
    const line = (await w.h.admin.query(`select id, line_total::int as t from invoice_lines where invoice_id = $1`, [inv])).rows[0];
    const r = await w.as(w.FO, (db) => requestRefund(db, key(), line.id, { amount: line.t, destination: "cash", reason: "Pasien batal" }));
    expect(await list(w.FO, pid)).toHaveLength(1); // asked is not refunded
    if (r.approval_id) await w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, true));
    if (r.state !== "paid") await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "cash"));
    expect(await list(w.FO, pid)).toEqual([]);
  });

  it("refuses a role without money access, hides another branch's bill, and knows no patient of another clinic", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await bill(pid, v, [{ itemId: w.facial, quantity: 1 }], 600_000);
    for (const p of [w.BC, w.NUR, w.DOC, w.PH, w.FH]) expect(await code(list(p, pid)), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [w.FO2, w.MGR2]) expect(await list(p, pid), p.role).toEqual([]);
    for (const p of [w.BOWN, w.BMGR]) expect(await code(list(p, pid)), p.role).toBe("ERR_NOT_FOUND");
  });
});
