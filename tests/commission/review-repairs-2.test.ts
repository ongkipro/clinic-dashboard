// Repairs after the second look at the commission review: every case failed before it. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { attributeSale, createRule, decideRuleVersion, type RuleValue } from "../../src/modules/commission/commission";
import { decideSubstitution, requestSubstitution, reserveSession } from "../../src/modules/packages/packages";
import { mergePatients, unmergePatients } from "../../src/modules/patients/merge/merge";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { key, type P, type PackageWorld, packageWorld } from "../packages/package-world";

let w: PackageWorld;
let REG: P; let RO: P;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const rule = async (contributionType: "closing_bc" | "new_patient" | "performer", v: RuleValue) => {
  const r = await w.as(w.FIN, (db) => createRule(db, key(), { ...v, contributionType, name: `Aturan ${contributionType}` }));
  await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
};
beforeAll(async () => {
  w = await packageWorld();
  REG = await w.person(w.A, "fo_cashier", w.A.b1); RO = await w.person(w.A, "records_officer", w.A.b1);
  await rule("closing_bc", { kind: "percent", basisPoints: 1000 }); await rule("new_patient", { kind: "percent", basisPoints: 100 }); await rule("performer", { kind: "percent", basisPoints: 9000 });
}, 300_000);
afterAll(() => w?.close());

const person = async (by: P, name: string) => {
  const pid = await w.patient(w.A, w.A.b1, name);
  await sql(`alter table patients disable trigger user`);
  try { await sql(`update patients set created_by = $2 where id = $1`, [pid, by.staffId]); } finally { await sql(`alter table patients enable trigger user`); }
  return pid;
};
const closed = (v: string) => sql(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
const net = async (staff: P, type: string, where: string, id: string) =>
  Number((await sql(`select coalesce(sum(commission_net(c.tenant_id, c.id)), 0) n from commission_contributions c left join invoice_lines l on l.id = c.invoice_line_id
                      where c.staff_id = $1 and c.contribution_type = $2 and ${where} = $3`, [staff.staffId, type, id]))[0].n);
const pay = (invoice: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), invoice, [{ method: "transfer", amount, details: { bank: "BCA", reference: "TRF-12" } }]));
const merge = (one: string, other: string) => w.as(RO, (db) => mergePatients(db, key(), one, other, "Orang yang sama"));
const apart = (id: string) => w.as(RO, (db) => unmergePatients(db, key(), id, "Ternyata dua orang"));
async function sale(pid: string, visitId: string, line: Record<string, unknown>, paid: number) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ quantity: 1, ...line } as never]));
  await w.as(w.FO, (db) => attributeSale(db, key(), invoiceId, { closingBcId: w.BC.staffId }));
  await pay(invoiceId, paid);
  return invoiceId;
}

describe("a merge of two patients and its undo", () => {
  it("a bill nobody has paid yet: a merge after an undo pays whoever a merge without one would pay", async () => {
    const old = await person(w.FO, "Pasien Lama"); const dup = await person(REG, "Pasien Ganda");
    const { v, items } = await w.visitWith(dup, w.A.b1, [w.facialV]);
    await w.as(w.FO, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }], closingBcId: null, guidingBcId: null }));
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: dup, visitId: v }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
    const first = await merge(old, dup);
    await closed(v);
    await apart(first.mergeId);
    await merge(old, dup);
    await pay(invoiceId, 600_000);
    expect([await net(w.FO, "new_patient", "l.invoice_id", invoiceId), await net(REG, "new_patient", "l.invoice_id", invoiceId)]).toEqual([6_000, 0]);
  });

  it("a dearer session, its package and the difference sold on the first visit: the performer follows both bills", async () => {
    const item = await w.packageItem("RW-1", 1_000_000, [{ serviceItemId: w.facial, count: 1 }]);
    const old = await person(w.FO, "Pasien Lama Dua"); const dup = await person(REG, "Pasien Ganda Dua");
    await w.visit(old, w.A.b1, "now() - interval '40 days'").then(closed);
    const { v, items } = await w.visitWith(dup, w.A.b1, [w.laserV]);
    const one = await sale(dup, v, { itemId: item }, 1_000_000);
    const [{ id: pkg }] = await sql(`select id from packages where invoice_id = $1`, [one]);
    const [session] = await w.sessions(pkg);
    const { substitutionId } = await w.as(w.FO, (db) => requestSubstitution(db, key(), session.id, w.laser, "Kondisi kulit berubah"));
    await w.as({ ...w.DOC, branch: w.A.b1 }, (db) => decideSubstitution(db, key(), substitutionId, true, null));
    await sale(dup, v, { itemId: w.laser, substitutionId }, 200_000);
    await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v));
    const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    const done = () => net(w.DOC, "performer", "c.source_id", e.executionId);
    expect(await done()).toBe(1_068_000); // 1.200.000 less 10 % closing and 1 % new patient on both bills
    const m = await merge(old, dup);
    expect(await done()).toBe(1_080_000); // no new patient any more: 90 % fits
    await closed(v);
    await apart(m.mergeId);
    expect(await done()).toBe(1_068_000);
  });
});
