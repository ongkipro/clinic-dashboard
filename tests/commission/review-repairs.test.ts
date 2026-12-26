// Repairs after the outside review of the commission work (migrations commission_review, commission_review_2): every case failed before it. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { assignGuidingBc, attributeSale, createRule, decideRuleVersion, listRules, newRuleVersion, type RuleValue, simulateRule } from "../../src/modules/commission/commission";
import { decideSubstitution, requestSubstitution } from "../../src/modules/packages/packages";
import { mergePatients, unmergePatients } from "../../src/modules/patients/merge/merge";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let REG: P; let RO: P;
let small: { itemId: string; versionId: string };
const TRF = { bank: "BCA", reference: "TRF-12" };
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const paused = async <R>(tables: string[], fn: () => Promise<R>) => {
  for (const t of tables) await sql(`alter table ${t} disable trigger user`);
  try { return await fn(); } finally { for (const t of tables) await sql(`alter table ${t} enable trigger user`); }
};
const rule = async (contributionType: "closing_bc" | "new_patient" | "performer", v: RuleValue, catalogItemId?: string) => {
  const r = await w.as(w.FIN, (db) => createRule(db, key(), { ...v, contributionType, name: `Aturan ${contributionType}`, ...(catalogItemId ? { catalogItemId } : {}) }));
  await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
};
beforeAll(async () => {
  w = await packageWorld();
  REG = await w.person(w.A, "fo_cashier", w.A.b1); RO = await w.person(w.A, "records_officer", w.A.b1);
  small = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "RV-MIN" }, {
    name: "Perawatan Kecil", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru")).then(async (v) => { if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true)); return v; });
  await rule("closing_bc", { kind: "percent", basisPoints: 1000 }); await rule("new_patient", { kind: "percent", basisPoints: 100 }); await rule("performer", { kind: "percent", basisPoints: 9000 });
}, 300_000);
afterAll(() => w?.close());

const person = async (by: P = REG, name = "Pasien Komisi") => {
  const pid = await w.patient(w.A, w.A.b1, name);
  await paused(["patients"], () => sql(`update patients set created_by = $2 where id = $1`, [pid, by.staffId]));
  return pid;
};
const NET = `(select coalesce(sum(e.amount), 0) from commission_entitlements e where e.contribution_id = c.id)
  + (select coalesce(sum(a.amount), 0) from commission_adjustments a join commission_entitlements e on e.id = a.entitlement_id where e.contribution_id = c.id)`;
const net = async (staff: P, type: string, where: string, id: string) =>
  Number((await sql(`select coalesce(sum(${NET}), 0) n from commission_contributions c left join invoice_lines l on l.id = c.invoice_line_id where c.staff_id = $1 and c.contribution_type = $2 and ${where} = $3`, [staff.staffId, type, id]))[0].n);
const pay = (invoice: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), invoice, [{ method: "transfer", amount, details: TRF }]));
const swap = async (session: string, to: string) => {
  const { substitutionId } = await w.as(w.FO, (db) => requestSubstitution(db, key(), session, to, "Kondisi kulit berubah"));
  await w.as({ ...w.DOC, branch: w.A.b1 }, (db) => decideSubstitution(db, key(), substitutionId, true, null));
  return substitutionId;
};
async function bill(pid: string) {
  const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
  await w.as(w.FO, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }], closingBcId: null, guidingBcId: null }));
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
  return { v, invoiceId };
}

describe("a session swapped for a cheaper service", () => {
  it("twice: the sales commission follows both, not only the first", async () => {
    const item = await w.packageItem("RV-1", 2_000_000, [{ serviceItemId: w.laser, count: 2 }]);
    const s = await w.sell(w.FO, await person(w.OWN), item);
    await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId }));
    await pay(s.invoiceId, 2_000_000);
    const [one] = await w.sessions(s.pkg);
    expect(await net(w.BC, "closing_bc", "l.invoice_id", s.invoiceId)).toBe(200_000);
    await swap(one.id, w.facial); // 1.000.000 to 600.000
    expect(await net(w.BC, "closing_bc", "l.invoice_id", s.invoiceId)).toBe(160_000);
    await swap(one.id, small.itemId); // 600.000 to 300.000
    expect(await net(w.BC, "closing_bc", "l.invoice_id", s.invoiceId)).toBe(130_000);
  });
});

describe("a session swapped for a dearer service", () => {
  it("the performer keeps what is left after the sales commission of the package and of the difference", async () => {
    const item = await w.packageItem("RV-2", 1_000_000, [{ serviceItemId: w.facial, count: 1 }]);
    await rule("closing_bc", { kind: "fixed", fixedAmount: 600_000 }, item); // the difference earns no second amount
    const pid = await person(w.OWN);
    const s = await w.sell(w.FO, pid, item);
    await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId }));
    await pay(s.invoiceId, 1_000_000);
    const [one] = await w.sessions(s.pkg);
    const sub = await swap(one.id, w.laser); // 1.200.000: 200.000 more
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.laser, quantity: 1, substitutionId: sub } as never]));
    await pay(invoiceId, 200_000);
    const { reserveSession } = await import("../../src/modules/packages/packages");
    const { startTreatment, finishTreatment } = await import("../../src/modules/treatment/treatment");
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.laserV]);
    await w.as(w.FO, (db) => reserveSession(db, key(), s.pkg, v));
    const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    expect(await net(w.BC, "closing_bc", "l.invoice_id", s.invoiceId)).toBe(600_000);
    // 90 % of 1.200.000 is 1.080.000; 1.200.000 less 600.000 leaves 600.000
    expect(await net(w.DOC, "performer", "c.source_id", e.executionId)).toBe(600_000);
  });
});

describe("a merge that is undone", () => {
  it("a bill first paid while the patients were one gives its new-patient commission after the undo", async () => {
    const old = await person(w.FO, "Pasien Lama"); const dup = await person(REG, "Pasien Ganda");
    await w.visit(old, w.A.b1, "now() - interval '40 days'").then((v) => sql(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]));
    const s = await bill(dup);
    const merge = await w.as(RO, (db) => mergePatients(db, key(), old, dup, "Orang yang sama"));
    await pay(s.invoiceId, 600_000);
    expect(await net(REG, "new_patient", "l.invoice_id", s.invoiceId)).toBe(0);
    await sql(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [s.v]);
    await w.as(RO, (db) => unmergePatients(db, key(), merge.mergeId, "Ternyata dua orang"));
    expect(await net(REG, "new_patient", "l.invoice_id", s.invoiceId)).toBe(6_000);
    expect(await net(w.FO, "new_patient", "l.invoice_id", s.invoiceId)).toBe(0);
  });
  it("two patients merged into one, and one of the two taken out: the bill of the other is looked at too", async () => {
    const one = await person(w.FO, "Pasien Satu"); const early = await person(w.FO, "Pasien Awal"); const third = await person(REG, "Pasien Ketiga");
    await w.visit(early, w.A.b1, "now() - interval '40 days'").then((v) => sql(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]));
    const s = await bill(third);
    const merge = (b: string) => w.as(RO, (db) => mergePatients(db, key(), one, b, "Orang yang sama"));
    await merge(third);
    const m2 = await merge(early);
    await pay(s.invoiceId, 600_000);
    const first = (await sql(`select commission_new_patient_staff($1, $2) s`, [w.A.tenantId, s.invoiceId]))[0].s;
    expect(first).toBeNull();
    await sql(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [s.v]);
    await w.as(RO, (db) => unmergePatients(db, key(), m2.mergeId, "Ternyata orang lain"));
    // the oldest file of the two that stay one names who registered the patient
    expect(await net(w.FO, "new_patient", "l.invoice_id", s.invoiceId)).toBe(6_000);
  });
});

describe("the BC of a plan and of a bill", () => {
  it("a new guiding BC approved after the plan was closed ends with the plan", async () => {
    const pid = await person(w.OWN);
    const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const plan = (await sql(`select id from care_plans where patient_id = $1`, [pid]))[0].id as string;
    const G2 = await w.person(w.A, "bc", w.A.b1);
    await w.as(w.BC, (db) => assignGuidingBc(db, key(), plan, w.BC.staffId));
    const c = await w.as(w.MGR, (db) => assignGuidingBc(db, key(), plan, G2.staffId, "Ganti pendamping"));
    expect(c.state).toBe("pending_approval");
    await paused(["care_plans"], () => sql(`update care_plans set state = 'completed', closed_at = clock_timestamp(), closed_exam_id = (select id from examinations where visit_id = $2 limit 1) where id = $1`, [plan, v]));
    await sql(`update guiding_bc_assignments set effective_to = (select closed_at from care_plans where id = $1) where care_plan_id = $1 and state = 'active'`, [plan]); // as the trigger of the close does
    const ap = (await sql(`select approval_id a from guiding_bc_assignments where id = $1`, [c.assignmentId]))[0].a as string;
    await w.as(w.OWN, (db) => decideApproval(db, ap, true));
    expect((await sql(`select g.state, g.effective_to = p.closed_at as ends from guiding_bc_assignments g join care_plans p on p.id = g.care_plan_id where g.id = $1`, [c.assignmentId]))[0]).toEqual({ state: "active", ends: true });
    expect((await sql(`select commission_guiding_at($1, $2, now() + interval '30 days') s`, [w.A.tenantId, pid]))[0].s).toBeNull();
  });
  it("naming who is already named keeps the row and its approval; who left before the bill is not named as guiding", async () => {
    const s = await bill(await person(w.OWN));
    const one = await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId }));
    const same = await w.as(w.MGR, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId }));
    expect(same).toMatchObject({ attributionId: one.attributionId, state: "active" });
    const gone = await w.person(w.A, "bc", w.A.b1);
    await sql(`update memberships set effective_to = now() - interval '1 day', effective_from = now() - interval '30 days' where id = (select membership_id from staff where id = $1)`, [gone.staffId]);
    expect(await why(w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { guidingBcId: gone.staffId })))).toBe("ERR_INVALID_INPUT:not_a_bc");
  });
  it("what can still be earned on a bill follows the part that is left of it", async () => {
    const s = await bill(await person(w.OWN));
    const B3 = await w.person(w.A, "bc", w.A.b1);
    await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: B3.staffId }));
    const left = async () => (await sql(`select unpaid::int u, may_earn::int m from staff_open_instalments($1, $2)`, [w.A.tenantId, B3.staffId])).map((r) => [r.u, r.m]);
    expect(await left()).toEqual([[600_000, 60_000]]);
    await paused(["invoice_lines"], () => sql(`update invoice_lines set cancelled_amount = 300000 where invoice_id = $1`, [s.invoiceId]));
    expect(await left()).toEqual([[300_000, 30_000]]);
  });
});

describe("rules and the simulator", () => {
  it("a consultation is simulated under the consultation rules alone; who cannot earn is not shown as paid; a manager asks about his own branches", async () => {
    const consult = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "RV-KONS" }, {
      name: "Konsultasi Uji", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 200_000, category: "consultation", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (consult.approvalId) await w.as(w.FH, (db) => decideApproval(db, consult.approvalId!, true));
    const sim = async (by: P, itemId: string, closing: P) => (await w.as(by, (db) => simulateRule(db, { itemId, price: 200_000, closingBcId: closing.staffId }))).contributions[0];
    expect(await sim(w.FIN, consult.itemId, w.BC)).toMatchObject({ amount: 0, pays: false });
    expect(await sim(w.FIN, small.itemId, w.BC)).toMatchObject({ amount: 20_000, pays: true });
    expect(await sim(w.FIN, small.itemId, w.OWN)).toMatchObject({ amount: 0, pays: false });
    const far = await w.person(w.A, "bc", w.A.b2);
    expect(await why(sim({ ...w.MGR, branch: w.A.b1 }, small.itemId, far))).toBe("ERR_NOT_FOUND:staff not found");
    expect(await sim({ ...w.MGR, branch: w.A.b1 }, small.itemId, w.BC)).toMatchObject({ amount: 20_000 });
  });
  it("a value put in force with an earlier start than the one before: one version is shown as in force", async () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    // a rule starts today at the earliest (0464), so all is recorded ahead and then moved 20 days back
    const r = await w.as(w.FIN, (db) => createRule(db, key(), { kind: "percent", basisPoints: 100, effectiveFrom: day(0), contributionType: "guiding_bc", name: "Aturan mundur" }));
    await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
    for (const [bps, from] of [[200, -40], [300, -10]] as const) {
      const v = await w.as(w.FIN, (db) => newRuleVersion(db, key(), r.ruleId, { kind: "percent", basisPoints: bps, effectiveFrom: day(from) }));
      await w.as(w.OWN, (db) => decideRuleVersion(db, key(), typeof v === "string" ? v : (v as { versionId: string }).versionId, "activate"));
    }
    await paused(["commission_rule_versions"], () => sql(`update commission_rule_versions set effective_from = effective_from - interval '20 days' where rule_id = $1`, [r.ruleId]));
    const shown = (await w.as(w.FIN, (db) => listRules(db))).rules.find((x) => x.id === r.ruleId)!;
    expect(shown.versions.filter((v) => v.in_force).map((v) => v.basis_points)).toEqual([300]);
    const left = await w.person(w.A, "bc", w.A.b1);
    await sql(`update memberships set effective_to = now() - interval '1 day', effective_from = now() - interval '30 days' where id = (select membership_id from staff where id = $1)`, [left.staffId]);
    // who left before the sale is not its guiding BC, on the bill or here
    const guided = async (p: P) => (await w.as(w.FIN, (db) => simulateRule(db, { itemId: small.itemId, price: 200_000, guidingBcId: p.staffId }))).contributions[0].amount;
    expect([await guided(w.BC), await guided(left)]).toEqual([6_000, 0]);
  });
});
