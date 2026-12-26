// Repairs after the second look at the commission review: every case failed before it. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { createRule, decideRuleVersion, markBatchPaid, newRuleVersion, openBatch, type RuleValue, simulateRule, submitBatch } from "../../src/modules/commission/commission";
import { mergePatients, unmergePatients } from "../../src/modules/patients/merge/merge";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";
import { signGate } from "../support/gate";

let w: PackageWorld;
let REG: P; let RO: P; let version: string;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const rule = async (contributionType: "new_patient", v: RuleValue) => {
  const r = await w.as(w.FIN, (db) => createRule(db, key(), { ...v, contributionType, name: `Aturan ${contributionType}` }));
  await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
  return r.versionId;
};
beforeAll(async () => {
  w = await packageWorld();
  REG = await w.person(w.A, "fo_cashier", w.A.b1); RO = await w.person(w.A, "records_officer", w.A.b1);
  version = await rule("new_patient", { kind: "percent", basisPoints: 100 });
}, 300_000);
afterAll(() => w?.close());

const person = async (by: P, name: string) => {
  const pid = await w.patient(w.A, w.A.b1, name);
  await sql(`alter table patients disable trigger user`);
  try { await sql(`update patients set created_by = $2 where id = $1`, [pid, by.staffId]); } finally { await sql(`alter table patients enable trigger user`); }
  return pid;
};
const net = async (staff: P, type: string, where: string, id: string) =>
  Number((await sql(`select coalesce(sum(commission_net(c.tenant_id, c.id)), 0) n from commission_contributions c left join invoice_lines l on l.id = c.invoice_line_id
                      where c.staff_id = $1 and c.contribution_type = $2 and ${where} = $3`, [staff.staffId, type, id]))[0].n);
const pay = (invoice: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), invoice, [{ method: "transfer", amount, details: { bank: "BCA", reference: "TRF-12" } }]));
const merge = (one: string, other: string) => w.as(RO, (db) => mergePatients(db, key(), one, other, "Orang yang sama"));
const apart = (id: string) => w.as(RO, (db) => unmergePatients(db, key(), id, "Ternyata dua orang"));

describe("a merge of two patients and its undo", () => {
  it("a bill nobody has paid yet: a merge after an undo pays whoever a merge without one would pay", async () => {
    const old = await person(w.FO, "Pasien Lama"); const dup = await person(REG, "Pasien Ganda");
    const { v, items } = await w.visitWith(dup, w.A.b1, [w.facialV]);
    await w.as(w.FO, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }], closingBcId: null, guidingBcId: null }));
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: dup, visitId: v }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
    await apart((await merge(old, dup)).mergeId);
    await merge(old, dup);
    await pay(invoiceId, 600_000);
    expect([await net(w.FO, "new_patient", "l.invoice_id", invoiceId), await net(REG, "new_patient", "l.invoice_id", invoiceId)]).toEqual([6_000, 0]);
  });
});

// ── batches ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const AGO = (m: number) => `(date_trunc('month', now() at time zone 'Asia/Jakarta') - make_interval(months => ${m}) + interval '10 days') at time zone 'Asia/Jakarta'`;
const month = async (m: number) => (await sql(`select to_char(date_trunc('month', now() at time zone 'Asia/Jakarta') - make_interval(months => $1), 'YYYY-MM') k`, [m]))[0].k as string;
async function earn(who: P, amount: number, m: number) {
  const c = (await sql(`insert into commission_contributions (tenant_id, branch_id, staff_id, contribution_type, source_kind, source_id, rule_version_id, sale_at)
    values ($1, $2, $3, 'performer', 'treatment_execution', gen_random_uuid(), $4, ${AGO(m)}) returning id`, [w.A.tenantId, w.A.b1, who.staffId, version]))[0].id as string;
  await sql(`insert into commission_entitlements (tenant_id, branch_id, contribution_id, staff_id, amount, basis, fact_kind, fact_id, accrued_at)
    values ($1, $2, $3, $4, $5, 0, 'execution', gen_random_uuid(), ${AGO(m)})`, [w.A.tenantId, w.A.b1, c, who.staffId, amount]);
  return c;
}
async function takeBack(contribution: string, amount: number, m: number) {
  const fact = crypto.randomUUID();
  await sql(`select commission_reduce($1, $2, $3, 'refund', 'refund', $4)`, [w.A.tenantId, contribution, amount, fact]);
  await sql(`alter table commission_adjustments disable trigger commission_adjustments_insert_only`);
  try { await sql(`update commission_adjustments set adjusted_at = ${AGO(m)} where fact_id = $1`, [fact]); }
  finally { await sql(`alter table commission_adjustments enable always trigger commission_adjustments_insert_only`); }
}
async function approved(m: number) {
  const k = await month(m);
  const { batchId } = await w.as(w.FIN, (db) => openBatch(db, key(), k));
  const approval = await w.as(w.FIN, (db) => submitBatch(db, key(), batchId));
  await w.as(w.OWN, (db) => decideApproval(db, approval, true));
  return batchId;
}
const paid = (batch: string, taxes?: Record<string, number>) => w.as(w.FIN, (db) => markBatchPaid(db, key(), batch, "transfer", taxes));

describe("the key of a sale", () => {
  it("covers the BC named in the same form: added, changed or taken off, the same key is refused", async () => {
    const pid = await person(w.FO, "Pasien Kunci");
    const open = (k: string, closingBcId: string | null) => why(w.as(w.FO, (db) => openKasirInvoice(db, k, { patientId: pid, closingBcId })));
    const [k1, k2] = [key(), key()];
    expect([await open(k1, w.BC.staffId), await open(k1, w.BC.staffId), await open(k1, null), await open(k1, w.FO.staffId)]).toEqual(["ok", "ok", "ERR_IDEMPOTENCY_CONFLICT:", "ERR_IDEMPOTENCY_CONFLICT:"]);
    expect([await open(k2, null), await open(k2, w.BC.staffId)]).toEqual(["ok", "ERR_IDEMPOTENCY_CONFLICT:"]);
  });
});

describe("batches", () => {
  it("a month opened late carries the debt of somebody who left: the owner gets the case, although a later month was paid before", async () => {
    const s = await w.person(w.A, "nurse", w.A.b1);
    const c = await earn(s, 1_000_000, 4); await earn(s, 200_000, 2);
    const first = await approved(4);
    await takeBack(c, 1_000_000, 3);
    await paid(await approved(2));
    await paid(first);
    await sql(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [s.staffId]);
    const late = await approved(3);
    expect(await sql(`select 1 from staff_commission_receivables where staff_id = $1`, [s.staffId])).toEqual([]);
    await paid(late);
    expect(await sql(`select r.amount::int a, r.state, l.batch_id = $2 as late from staff_commission_receivables r join payout_batch_lines l on l.id = r.source_batch_line_id where r.staff_id = $1`, [s.staffId, late]))
      .toEqual([{ a: 1_000_000, state: "open", late: true }]);
  });

  it("a paid batch answers a second click only for the tax that was recorded", async () => {
    await signGate(w.as, "commission_tax_advice", w.FIN, w.OWN);
    const s = await w.person(w.A, "nurse", w.A.b1);
    await earn(s, 500_000, 1);
    const b = await approved(1);
    await paid(b, { [s.staffId]: 25_000 });
    expect([await why(paid(b)), await why(paid(b, { [s.staffId]: 24_000 })), await why(paid(b, { [s.staffId]: 25_000 }))])
      .toEqual(["ERR_VERSION_CONFLICT:already_paid", "ERR_VERSION_CONFLICT:already_paid", "ok"]);
    expect(await sql(`select withheld::int w from payout_batch_taxes where batch_id = $1`, [b])).toEqual([{ w: 25_000 }]);
  });
});

describe("ending a rule with more than one value", () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  const make = (over: object = {}) => w.as(w.FIN, (db) => createRule(db, key(), { kind: "percent", basisPoints: 1000, contributionType: "closing_bc", name: "Aturan uji", ...over }));
  const value = (ruleId: string, basisPoints: number, effectiveFrom?: string) => w.as(w.FIN, (db) => newRuleVersion(db, key(), ruleId, { kind: "percent", basisPoints, ...(effectiveFrom ? { effectiveFrom } : {}) }));
  const act = (version: string, a: "activate" | "end") => why(w.as(w.OWN, (db) => decideRuleVersion(db, key(), version, a)));
  const pays = async (at?: string) => (await w.as(w.FIN, (db) => simulateRule(db, { itemId: w.facial, price: 1_000_000, closingBcId: w.BC.staffId, at }))).contributions.find((c) => c.type === "closing_bc")!.amount;

  it("an older value does not come back when the newest one is ended", async () => {
    const r = await make();
    expect(await act(r.versionId, "activate")).toBe("ok");
    expect(await act((await value(r.ruleId, 2000, day(20))).versionId, "activate")).toBe("ok");
    const now = await value(r.ruleId, 500);
    expect([await act(now.versionId, "activate"), await pays()]).toEqual(["ok", 50_000]);
    expect([await act(now.versionId, "end"), await pays(), await pays(day(21))]).toEqual(["ok", 0, 0]);
  });
  it("with a planned value the one in force can still be ended, and until then no other rule takes its place", async () => {
    const r = await make(); const other = await make({ basisPoints: 300 });
    await act(r.versionId, "activate");
    const plan = await value(r.ruleId, 2000, day(20));
    await act(plan.versionId, "activate");
    expect([await act(plan.versionId, "end"), await pays(), await pays(day(21))]).toEqual(["ok", 100_000, 0]);
    expect(await act(other.versionId, "activate")).toBe("ERR_VERSION_CONFLICT:same_scope");
    expect([await act(r.versionId, "end"), await pays(), await act(r.versionId, "end")]).toEqual(["ok", 0, "ERR_VERSION_CONFLICT:not_active"]);
    expect([await act(other.versionId, "activate"), await pays(), await act(other.versionId, "end")]).toEqual(["ok", 30_000, "ok"]);
  });
  it("an ended value is not lengthened, reopened or given to somebody else", async () => {
    const r = await make({ priority: 9 });
    await act(r.versionId, "activate"); await act((await value(r.ruleId, 2000, day(20))).versionId, "activate");
    for (const set of ["ended_at = ended_at + interval '1 day'", "state = 'active', ended_at = null", "ended_at = now(), activated_by = prepared_by", "ended_at = effective_from - interval '1 day'"])
      expect(await why(sql(`update commission_rule_versions set ${set} where id = $1`, [r.versionId])), set).toMatch(/^raw:42501/);
  });
});
