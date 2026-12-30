// A treatment paid on an earlier visit and given on a later one: the money follows it (0622, REVIEW-batch-1225-b "Open, high").
// The start writes down which visit's bill lends the unit (treatment_executions.bill_visit_id); revenue, commission, refunds, the take-off,
// the cancelled payment, Saldo, the K figures, the sub-ledgers and the reconciliation read the bill through it. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { runOutboxBatch } from "../../src/workers/outbox";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { readRecon } from "../../src/modules/accounting/recon/report";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { payRefund, refundOptions, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { createRule, decideRuleVersion, markBatchPaid, openBatch, submitBatch } from "../../src/modules/commission/commission";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { interruptedToBalance } from "../../src/modules/packages/packages";
import { refundDetail } from "../../src/modules/cashier/refunds/refunds";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { blockersOf, finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance";
import { type PaidEarlier, paidEarlier } from "../../src/modules/treatment/paid-earlier";
import { setTaxProfile } from "../../src/modules/tax/tax";
import { closeVisit } from "../../src/modules/visits/visits";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let worker: pg.Pool;
let threads: string, threadsV: string;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
const STEP: StepUp = stepUpForTests();
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Dua Kunjungan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("LV1"), b2: await br("LV2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`lv${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Dua Kunjungan ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
async function patient(t: T, branch: string, name: string): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $5, '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t.tenantId, branch, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), name])).rows[0].id as string;
}
async function credential(t: T, p: P, kind: "str" | "sip", branch: string | null) {
  const id = (await h.admin.query(
    `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
     values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
    [t.tenantId, p.staffId, kind, `NO-${++n}`, branch, branch ? "2099-12-31" : null, OWN.staffId])).rows[0].id as string;
  await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
}
let A: T; let B: T;
let OWN: P; let FH: P; let DOC: P; let DOC2: P; let NUR: P; let BC: P; let FO: P; let FOB2: P; let FIN: P; let BFIN: P;
let facial: string; let facialV: string; let laser: string; let laserV: string;

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  const login = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: login, max: 6 });
  worker = await openAppPool({ connectionString: login, max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); DOC = await person(A, "doctor", A.b1, A.b2); DOC2 = { ...DOC, branch: A.b2 };
  NUR = await person(A, "nurse", A.b1); BC = await person(A, "bc", A.b1, A.b2); FO = await person(A, "fo_cashier", A.b1); FOB2 = await person(A, "fo_cashier", A.b2);
  FIN = await person(A, "finance"); BFIN = await person(B, "finance");
  await credential(A, DOC, "str", null); await credential(A, DOC, "sip", A.b1); await credential(A, DOC, "sip", A.b2);
  const svc = async (c: string, name: string, price: number, category = "facial") => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan",
      eligibility: [{ role: "doctor", mode: "performs" }, ...(category === "threads" ? [] : [{ role: "nurse", mode: "performs" }])],
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v;
  };
  const f = await svc("LV-FAC", "Facial Dua Kunjungan", 500_000); facial = f.itemId; facialV = f.versionId;
  const g = await svc("LV-LAS", "Laser Dua Kunjungan", 800_000); laser = g.itemId; laserV = g.versionId;
  const th = await svc("LV-BNG", "Benang Dua Kunjungan", 500_000, "threads"); threads = th.itemId; threadsV = th.versionId; // sold by the amount: two go in at one visit (0641)
  const r = await as(FIN, (db) => createRule(db, key(), { contributionType: "performer", name: "Pelaksana", kind: "percent", basisPoints: 1_000 }));
  await as(OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end();
  await worker?.end();
  await owner?.end();
  await h?.close();
});

// ── helpers ──
const consent = async (v: string, planId: string) => {
  const t = await as(DOC, (db) => consentText(db, v, planId));
  await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
};
const newVisit = async (pid: string, branch = A.b1) => (await h.admin.query(
  `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, branch, pid, FO.staffId])).rows[0].id as string;
async function bill(v: string, pid: string, lines: { itemId: string; quantity: number; planItemId?: string }[], pay = true) {
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, lines));
  const amount = Number((await h.admin.query(`select sum(line_total) t from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].t);
  if (pay) await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
  return { invoiceId, line: (await h.admin.query(`select id from invoice_lines where invoice_id = $1 order by created_at, id limit 1`, [invoiceId])).rows[0].id as string };
}
// Visit 1 at branch 1: exam, plan of `items`, consent, the choice (unless not), one paid line of the service.
async function firstVisit(o: { items?: number; qty?: number; select?: boolean; service?: "facial" | "laser"; pay?: boolean; pid?: string; lines?: { itemId: string; quantity: number }[]; planQty?: number; versions?: () => string[] } = {}) {
  const pid = o.pid ?? await patient(A, A.b1, "Pasien Dua Kunjungan");
  const v = await newVisit(pid);
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Dua Kunjungan", "Kondisi"));
  const itemIds: string[] = [];
  for (let i = 0; i < (o.items ?? 1); i++) itemIds.push((await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: o.versions?.()[i] ?? (o.service === "laser" ? laserV : facialV), qty: o.planQty ?? 1 }))).itemId);
  await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  await consent(v, planId);
  if (o.select !== false) await as(BC, (db) => confirmSelection(db, key(), v, { items: itemIds.map((planItemId) => ({ planItemId })) }));
  const b = await bill(v, pid, o.lines ?? [{ itemId: o.service === "laser" ? laser : facial, quantity: o.qty ?? itemIds.length }], o.pay !== false);
  return { pid, v, examId, planId, itemIds, itemId: itemIds[0], ...b };
}
// The next visit, at the same or another branch, with its own signed exam; the earlier plan and its consent stay in force.
async function later(s: { pid: string; v: string }, branch = A.b1) {
  await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1 and closed_at is null`, [s.v]);
  const v = await newVisit(s.pid, branch);
  const doc = branch === A.b2 ? DOC2 : DOC;
  const { examId } = await as(doc, (db) => openExam(db, key(), v));
  await as(doc, (db) => signRecord(db, key(), examId, STEP));
  return v;
}
const start = async (v: string, itemId: string, doc = DOC) =>
  (await as(doc, (db) => startTreatment(db, key(), v, { planItemId: itemId, performerId: doc.staffId, identityConfirmed: true }))).executionId;
const finish = (e: string, outcome: "completed" | "clinic_stop" = "completed", doc = DOC) =>
  as(doc, (db) => finishTreatment(db, key(), e, outcome === "completed" ? { outcome } : { outcome, reason: "Alasan berhenti uji" }));
const perform = async (v: string, itemId: string, doc = DOC) => { const e = await start(v, itemId, doc); await finish(e, "completed", doc); return e; };
const gate = (v: string, itemId: string, doc = DOC) => start(v, itemId, doc).then(() => [] as string[], (e) => blockersOf(e));
const toBalance = (line: string, amount: number) => as(OWN, (db) => requestRefund(db, key(), line, { amount, reason: "Dikembalikan ke pasien" }));
const lent = async (e: string) => (await h.admin.query(`select bill_visit_id v, unit_item_id i, unit_service_id s from treatment_executions where id = $1`, [e])).rows[0] as { v: string | null; i: string | null; s: string | null };
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "lv", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
const code = (b: string) => (b === A.b1 ? "b1" : "b2");
// [account, branch, debit − credit] of the entry of one treatment on one line
const entry = async (e: string, line: string) => (await h.admin.query(
  `select a.key, l.branch_id, (l.debit - l.credit)::int a from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
    where e.posting_key = 'treatment_finished:' || $1 || ':' || $2 order by a.key, l.debit desc`, [e, line])).rows.map((x) => [x.key, code(x.branch_id), x.a]);
// the journal and the sub-ledger agree per branch, on the undelivered money and on what crosses between branches
async function booksAgree() {
  await drain();
  const j = (await h.admin.query(`select a.key k, l.branch_id b, sum(l.credit - l.debit)::int a from journal_lines l join ledger_accounts a on a.id = l.account_id
    where a.tenant_id = $1 and a.key in ('liability_paid_not_delivered','inter_branch_clearing') group by 1, 2`, [A.tenantId])).rows;
  const s = (await h.admin.query(`select case ledger when 'inter_branch' then 'inter_branch_clearing' else 'liability_paid_not_delivered' end k, branch_id b, sum(amount)::int a
    from subledger_movements($1, array['paid_not_delivered','inter_branch']) where day is not null group by 1, 2`, [A.tenantId])).rows;
  const of = (r: { k: string; b: string; a: number }[]) => Object.fromEntries(r.filter((x) => x.a !== 0).map((x) => [`${x.k}:${code(x.b)}`, x.a]).sort());
  expect(of(s)).toEqual(of(j));
  const m = today();
  const roll = (await as(FIN, (db) => db.query(`select subledger_rollforward($1::date, $1::date, null) r`, [m]))).rows[0].r;
  expect(roll.checks.inter_branch.expected).toBe(roll.ledgers.inter_branch.closing);
  const rec = await as(FIN, (db) => readRecon(db, { from: m, to: m }));
  expect(rec.items.filter((i) => i.metric === "k2")).toEqual([]);
}
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const performed = async (line: string) => (await h.admin.query(`select x.branch_id b, (-x.amount)::int a from subledger_performance($1) x where line_id = $2 order by at`, [A.tenantId, line])).rows.map((r) => [code(r.b), r.a]);
const k2 = async (e: string) => (await h.admin.query(`select branch_id b, amount::int a from kpi_k2_facts($1, $2::date, $2::date) where source_id = $3`, [A.tenantId, today(), e])).rows.map((r) => [code(r.b), r.a]);
const commission = async (line: string) => (await h.admin.query(
  `select e.branch_id b, (e.amount + coalesce((select sum(x.amount) from commission_adjustments x where x.entitlement_id = e.id), 0))::int a
     from commission_entitlements e join commission_contributions c on c.id = e.contribution_id where c.invoice_line_id = $1 and c.contribution_type = 'performer' order by e.accrued_at`, [line])).rows.map((r) => [code(r.b), r.a]);
const refundLine = async (inv: string) => (await as(FO, (db) => refundOptions(db, inv))).lines[0];
const takeOff = async (line: string) => (await h.admin.query(`select line_take_off_blocker(l, i) b from invoice_lines l join invoices i on i.id = l.invoice_id where l.id = $1`, [line])).rows[0].b;
const cancelBlocker = async (inv: string) => (await h.admin.query(`select payment_cancel_blocker(tenant_id, id) b from receipts where invoice_id = $1`, [inv])).rows[0].b;

describe("a treatment paid on an earlier visit is given on a later one", () => {
  it("a chosen treatment: the earlier bill is written down; revenue, K2 and commission follow, the visit's own bill reads as before", async () => {
    const s = await firstVisit();
    const v2 = await later(s);
    const e = await perform(v2, s.itemId);
    expect(await lent(e)).toEqual({ v: s.v, i: null, s: facial });
    await drain();
    expect(await entry(e, s.line)).toEqual([["liability_paid_not_delivered", "b1", 500_000], ["revenue_treatment", "b1", -500_000]]);
    expect([await performed(s.line), await k2(e), await commission(s.line)]).toEqual([[["b1", 500_000]], [["b1", 500_000]], [["b1", 50_000]]]);
    const own = await firstVisit();
    const x = await perform(own.v, own.itemId);
    expect(await lent(x)).toEqual({ v: null, i: null, s: facial });
    await booksAgree();
  });

  it("refunded after it was given: the front desk waits for approval, and an approved one takes back revenue and commission", async () => {
    const s = await firstVisit();
    await perform(await later(s), s.itemId);
    expect((await refundLine(s.invoiceId)).delivered).toBe(true);
    const r = await as(FO, (db) => requestRefund(db, key(), s.line, { amount: 500_000, reason: "Pasien komplain hasil" }));
    expect([r.state, r.approval_id === null]).toEqual(["requested", false]);
    await as(OWN, (db) => decideApproval(db, r.approval_id!, true));
    if ((await h.admin.query(`select state from refunds where id = $1`, [r.refund_id])).rows[0].state === "approved") await as(FO, (db) => payRefund(db, key(), r.refund_id, "cash"));
    expect((await h.admin.query(`select state, delivered from refunds where id = $1`, [r.refund_id])).rows[0]).toEqual({ state: "paid", delivered: true });
    expect(await commission(s.line)).toEqual([["b1", 0]]);
    await booksAgree();
  });

  it("an addition with its own line, stopped by the clinic and redone on the next visit, is earned on its own line", async () => {
    const s = await firstVisit();
    const { requestId } = await as(NUR, (db) => createRequest(db, key(), s.v, { kind: "addition", planId: s.planId, catalogVersionId: laserV, stage: 1, qty: 1, reason: "Lipatan dalam" }));
    const itemId = ((await as(DOC, (db) => decideRequest(db, key(), requestId, true, null))) as { item_id: string }).item_id;
    await consent(s.v, s.planId);
    const add = await bill(s.v, s.pid, [{ itemId: laser, quantity: 1, planItemId: itemId }]);
    await finish(await start(s.v, itemId), "clinic_stop");
    const e = await perform(await later(s), itemId);
    expect(await lent(e)).toEqual({ v: s.v, i: itemId, s: null });
    expect([await performed(add.line), await performed(s.line), await commission(add.line)]).toEqual([[["b1", 800_000]], [], [["b1", 80_000]]]);
    await booksAgree();
  });

  it("a unit of the bill by service, without a choice", async () => {
    const s = await firstVisit({ select: false });
    const e = await perform(await later(s), s.itemId);
    expect(await lent(e)).toEqual({ v: s.v, i: null, s: facial });
    expect(await performed(s.line)).toEqual([["b1", 500_000]]);
    await booksAgree();
  });

  it("the earlier bill is of another branch: earned where the work was done, the money crosses through clearing; a refund of it too", async () => {
    const s = await firstVisit({ service: "laser" });
    const e = await perform(await later(s, A.b2), s.itemId, DOC2);
    await drain();
    expect(await entry(e, s.line)).toEqual([["inter_branch_clearing", "b2", 800_000], ["inter_branch_clearing", "b1", -800_000], ["liability_paid_not_delivered", "b1", 800_000], ["revenue_treatment", "b2", -800_000]]);
    expect([await k2(e), await commission(s.line)]).toEqual([[["b2", 800_000]], [["b2", 80_000]]]);
    await booksAgree();
    await toBalance(s.line, 300_000);
    await drain();
    const back = (await h.admin.query(`select a.key, l.branch_id, (l.debit - l.credit)::int a from journal_entries j join journal_lines l on l.entry_id = j.id join ledger_accounts a on a.id = l.account_id
      join balance_entries b on j.posting_key = 'balance_moved:' || b.id join refunds r on r.id = b.source_id where r.invoice_line_id = $1 and a.key like 'revenue%'`, [s.line])).rows.map((x) => [x.key, code(x.branch_id), x.a]);
    expect(back).toEqual([["revenue_treatment", "b2", 300_000]]);
    await booksAgree();
  });

  it("part of the price back before the work: what stayed is earned", async () => {
    const s = await firstVisit();
    await toBalance(s.line, 100_000);
    await perform(await later(s), s.itemId);
    expect(await performed(s.line)).toEqual([["b1", 400_000]]);
    await booksAgree();
  });

  it("a refund that waits when the treatment starts is paid as given", async () => {
    const s = await firstVisit();
    const c = await as(FO, (db) => requestRefund(db, key(), s.line, { amount: 50_000, destination: "cash", reason: "Pasien minta tunai" }));
    const v2 = await later(s);
    const e = await perform(v2, s.itemId);
    expect((await lent(e)).v).toBe(s.v);
    await as(OWN, (db) => decideApproval(db, c.approval_id!, true));
    await as(FO, (db) => payRefund(db, key(), c.refund_id, "cash"));
    expect((await h.admin.query(`select delivered d from refunds where id = $1`, [c.refund_id])).rows[0].d).toBe(true);
    await booksAgree();
  });

  it("the payment is not cancelled and the line not taken off once the treatment started on the later visit", async () => {
    const s = await firstVisit();
    expect(await cancelBlocker(s.invoiceId)).not.toBe("treatment_started");
    const v2 = await later(s);
    const e = await start(v2, s.itemId);
    expect(await cancelBlocker(s.invoiceId)).toBe("treatment_started");
    await finish(e);
    const units = (await h.admin.query(`select (line_group_state($1, $2, null, null, 'infinity')).units_left::int u`, [A.tenantId, s.line])).rows[0].u;
    expect(units).toBe(0);
    expect(await takeOff(s.line)).toBe("line_paid");
  });

  it("stopped by the clinic on the later visit: its money goes to Saldo from the earlier bill, once, at the branch that holds it", async () => {
    const s = await firstVisit();
    const v2 = await later(s, A.b2);
    const e = await start(v2, s.itemId, DOC2);
    await finish(e, "clinic_stop", DOC2);
    expect((await lent(e)).v).toBe(s.v);
    const r = await as(FOB2, (db) => interruptedToBalance(db, key(), e));
    expect(r.amount).toBe(500_000);
    expect((await h.admin.query(`select moved_to_balance::int m from invoice_lines where id = $1`, [s.line])).rows[0].m).toBe(500_000);
    expect(await why(as(FOB2, (db) => interruptedToBalance(db, key(), e)))).toBe("ERR_VERSION_CONFLICT:already_moved");
    expect(await gate(await later({ pid: s.pid, v: v2 }, A.b2), s.itemId, DOC2)).toEqual(["payment_unpaid"]); // the unit went back as money
    expect([await performed(s.line), await commission(s.line)]).toEqual([[], []]);
    await booksAgree();
  });

  it("commission of the later visit is paid out", async () => {
    const s = await firstVisit({ service: "laser" });
    await perform(await later(s), s.itemId);
    await h.admin.query(`alter table commission_entitlements disable trigger commission_entitlements_insert_only`);
    try {
      await h.admin.query(`update commission_entitlements set accrued_at = ((accrued_at at time zone 'Asia/Jakarta') - interval '1 month') at time zone 'Asia/Jakarta' where contribution_id in (select id from commission_contributions where invoice_line_id = $1)`, [s.line]);
    } finally {
      await h.admin.query(`alter table commission_entitlements enable always trigger commission_entitlements_insert_only`);
    }
    const period = (await h.admin.query(`select to_char((now() at time zone 'Asia/Jakarta') - interval '1 month', 'YYYY-MM') k`)).rows[0].k as string;
    const { batchId } = await as(FIN, (db) => openBatch(db, key(), period));
    const ap = await as(FIN, (db) => submitBatch(db, key(), batchId));
    await as(OWN, (db) => decideApproval(db, ap, true));
    await as(FIN, (db) => markBatchPaid(db, key(), batchId, "transfer"));
    expect((await h.admin.query(`select gross::int g, net_payable::int n from payout_batch_lines where batch_id = $1`, [batchId])).rows).toEqual([{ g: 80_000, n: 80_000 }]);
  });

  it("two units on one line, used on two visits: each is earned once, the refund of the second is of the undelivered one until it is given", async () => {
    const s = await firstVisit({ items: 2 });
    const e1 = await perform(s.v, s.itemIds[0]);
    const v2 = await later(s);
    const undelivered = await as(OWN, (db) => requestRefund(db, key(), s.line, { amount: 10_000, reason: "Potongan" }));
    expect((await h.admin.query(`select delivered d from refunds where id = $1`, [undelivered.refund_id])).rows[0].d).toBe(false);
    const e2 = await perform(v2, s.itemIds[1]);
    expect([(await lent(e1)).v, (await lent(e2)).v]).toEqual([null, s.v]);
    expect(await performed(s.line)).toEqual([["b1", 500_000], ["b1", 490_000]]);
    expect((await h.admin.query(`select execution_id from commission_line_executions($1, $2)`, [A.tenantId, s.line])).rows.map((r) => r.execution_id).sort()).toEqual([e1, e2].sort());
    const v3 = await later({ ...s, v: v2 });
    expect(await gate(v3, s.itemIds[1])).toEqual(["payment_unpaid"]);
    await booksAgree();
  });

  it("two units on one line, given at two branches: a refund after both takes back at the branch of the last one, and the books agree at each step", async () => {
    const s = await firstVisit({ items: 2, qty: 2 });
    const e1 = await perform(s.v, s.itemIds[0]);
    await booksAgree();
    const e2 = await perform(await later(s, A.b2), s.itemIds[1], DOC2);
    expect([await k2(e1), await k2(e2)]).toEqual([[["b1", 500_000]], [["b2", 500_000]]]);
    await booksAgree();
    await toBalance(s.line, 200_000);
    await booksAgree();
    expect((await commission(s.line)).reduce((x, c) => x + (c[1] as number), 0)).toBe(80_000);
  });

  it("two starts of the last unit at the same moment: one passes and holds the earlier bill, one is refused", async () => {
    const s = await firstVisit({ items: 2, qty: 1, select: false });
    const v2 = await later(s);
    const r = await Promise.all(s.itemIds.map((i) => gate(v2, i)));
    expect(r.filter((x) => x.length === 0)).toHaveLength(1);
    expect(r.filter((x) => x.length > 0)).toEqual([["payment_unpaid"]]);
    expect((await h.admin.query(`select bill_visit_id v from treatment_executions where visit_id = $1`, [v2])).rows).toEqual([{ v: s.v }]);
  });

  it("bought again on the later visit: its own paid bill gives the unit, and the first bill stays undelivered", async () => {
    const s = await firstVisit();
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [s.v]);
    const t = await firstVisit({ pid: s.pid });
    const e = await perform(t.v, t.itemId);
    expect((await lent(e)).v).toBeNull();
    expect([await performed(s.line), await performed(t.line)]).toEqual([[], [["b1", 500_000]]]);
    expect((await refundLine(s.invoiceId)).delivered).toBe(false);
    // the treatment of the first visit, given on the second, takes the unit of the first
    const e1 = await perform(t.v, s.itemId);
    expect((await lent(e1)).v).toBe(s.v);
    expect([await performed(s.line), await performed(t.line)]).toEqual([[["b1", 500_000]], [["b1", 500_000]]]);
    await booksAgree();
  });

  it("the later visit closes, and what was written at the start is never changed", async () => {
    const s = await firstVisit();
    const v2 = await later(s);
    const e = await perform(v2, s.itemId);
    expect(await why(as(FO, (db) => closeVisit(db, key(), v2)))).toBe("ok");
    expect(await h.admin.query(`update treatment_executions set bill_visit_id = null where id = $1`, [e]).then(() => "ok", () => "refused")).toBe("refused");
  });

  it("the later visit shows what was paid earlier and on which receipt, before and after the start, to its own branch only", async () => {
    const s = await firstVisit({ items: 2 });
    const v2 = await later(s, A.b2);
    const paid = (await h.admin.query(`select r.number from receipts r join payments p on p.receipt_id = r.id join payment_allocations a on a.payment_id = p.id where a.invoice_line_id = $1`, [s.line])).rows[0].number as string;
    const see = (p: P, v = v2) => as(p, (db) => paidEarlier(db, v));
    const row = (i: string, started: boolean): PaidEarlier => ({ plan_item_id: i, name: expect.any(String), started, receipt: paid, bill: expect.any(String), day: today() });
    const sorted = [...s.itemIds].sort();
    expect((await see(FOB2)).sort((a, b) => a.plan_item_id.localeCompare(b.plan_item_id))).toEqual(sorted.map((i) => row(i, false)));
    const e = await perform(v2, s.itemId, DOC2);
    expect(await see(DOC2)).toEqual(expect.arrayContaining([row(s.itemId, true), row(s.itemIds[1], false)]));
    expect(await lent(e)).toMatchObject({ v: s.v });
    expect(await see(FO, s.v)).toEqual([]); // the bill's own visit
    expect(await why(see(FO))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(see(BC))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(see(BFIN))).toMatch(/^ERR_NOT_FOUND/);
    await toBalance(s.line, 500_000).catch(() => undefined);
    expect((await see(FOB2)).map((x) => x.plan_item_id)).toEqual([s.itemId]); // the unit that went back is not promised
  });

  it("another clinic sees nothing of it, and its visit is never named as the bill", async () => {
    const s = await firstVisit();
    const e = await perform(await later(s), s.itemId);
    const other = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
      [B.tenantId, B.b1, await patient(B, B.b1, "Pasien Klinik Lain"), BFIN.staffId])).rows[0].id as string;
    // whoever writes the row, only the trigger names the bill, and the key holds the clinic
    const t = await firstVisit({ select: false });
    const x = (await h.admin.query(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, started_by, started_as, start_command_key, bill_visit_id)
      values ($1, $2, $3, $4, $5, true, $5, 'doctor', $6, $7) returning id`, [A.tenantId, A.b1, t.v, t.itemId, DOC.staffId, key(), other])).rows[0].id as string;
    expect((await lent(x)).v).toBeNull();
    expect((await h.admin.query(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'treatment_executions_bill_visit_fk'`)).rows[0].d).toContain("(tenant_id, bill_visit_id) REFERENCES visits(tenant_id, id)");
    const m = today();
    const rec = (await as(BFIN, (db) => db.query(`select recon_report($1::date, $1::date, null) r`, [m]))).rows[0].r;
    expect(JSON.stringify(rec)).not.toContain(e);
    expect((await h.admin.query(`select count(*)::int c from subledger_performance($1)`, [B.tenantId])).rows[0].c).toBe(0);
  });
});

// Treatments given before the bill was written down: the same commands, with the one function that names the bill answering "none".
async function before(run: () => Promise<void>) {
  const def = (await h.admin.query(`select pg_get_functiondef('treatment_lending_visit(visits,uuid,uuid)'::regprocedure) d`)).rows[0].d as string;
  await h.admin.query(`create or replace function public.treatment_lending_visit(v public.visits, p_item uuid, p_service uuid) returns uuid language sql stable set search_path = pg_catalog, pg_temp as 'select null::uuid'`);
  try {
    await run();
  } finally {
    await h.admin.query(def);
  }
}
const repair = async () => (await h.admin.query(`select treatment_lent_repair($1) n`, [A.tenantId])).rows[0].n as number;

describe("treatments given on an earlier bill before that was written down", () => {
  it("one paid unit and one treatment: named, posted at the branch that did it, commission given; a second run changes nothing", async () => {
    const s = await firstVisit({ service: "laser" });
    let e = "";
    const count = async () => (await unbilled()).reduce((a, x) => a + x.treatments, 0);
    const open = await count();
    await before(async () => { e = await perform(await later(s, A.b2), s.itemId, DOC2); });
    await drain();
    expect([(await lent(e)).v, await performed(s.line), await commission(s.line), await entry(e, s.line), await count()]).toEqual([null, [], [], [], open + 1]);
    expect(await repair()).toBe(1);
    expect(await lent(e)).toEqual({ v: s.v, i: null, s: laser });
    expect([await performed(s.line), await commission(s.line), await count()]).toEqual([[["b2", 800_000]], [["b2", 80_000]], open]);
    await drain();
    expect(await entry(e, s.line)).toEqual([["inter_branch_clearing", "b2", 800_000], ["inter_branch_clearing", "b1", -800_000], ["liability_paid_not_delivered", "b1", 800_000], ["revenue_treatment", "b2", -800_000]]);
    await booksAgree();
    expect(await repair()).toBe(0);
    expect(await commission(s.line)).toEqual([["b2", 80_000]]);
  });

  it("two earlier bills that fit, or a price that went back since: nothing is guessed, both are counted on the reconciliation page", async () => {
    const s = await firstVisit();
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [s.v]);
    const t = await firstVisit({ pid: s.pid });
    const u = await firstVisit();
    const n0 = (await unbilled()).find((x) => x.branchId === A.b1)?.treatments ?? 0;
    let e = ""; let f = "";
    await before(async () => {
      e = await perform(await later({ ...s, v: t.v }), s.itemId);
      f = await perform(await later(u), u.itemId);
    });
    await toBalance(u.line, 500_000);
    expect(await repair()).toBe(0);
    expect([(await lent(e)).v, (await lent(f)).v]).toEqual([null, null]);
    expect((await unbilled()).find((x) => x.branchId === A.b1)?.treatments).toBe(n0 + 2);
    expect(await unbilled(BFIN)).toEqual([]);
  });

  it("no clinic user may run the repair or write the column", async () => {
    for (const q of [`select treatment_lent_repair('${A.tenantId}')`, `update treatment_executions set bill_visit_id = null`]) {
      expect(await as(OWN, (db) => db.query(q)).then(() => "ok", (e) => e.code as string)).toBe("42501");
    }
  });
});

// last: from here on the clinic charges VAT
const revenue = async (line: string) => Object.fromEntries((await h.admin.query(`select l.branch_id b, sum(l.credit - l.debit)::int a from journal_entries j join journal_lines l on l.entry_id = j.id join ledger_accounts a on a.id = l.account_id
  where a.tenant_id = $1 and a.key like 'revenue%' and (j.posting_key like 'treatment_finished:%:' || $2
    or j.posting_key in (select 'balance_moved:' || b.id from balance_entries b join refunds r on r.id = b.source_id where r.invoice_line_id = $2::uuid)) group by 1`, [A.tenantId, line])).rows.map((x) => [code(x.b), x.a]));
const unbilled = async (p = FIN) => (await as(p, (db) => readRecon(db, { from: today(), to: today() }))).unbilled;
const crossing = async () => (await h.admin.query(`select l.branch_id b, sum(l.debit - l.credit)::int a from journal_lines l join ledger_accounts a on a.id = l.account_id
  where a.tenant_id = $1 and a.key = 'inter_branch_clearing' group by 1`, [A.tenantId])).rows.reduce((o, x) => ({ ...o, [code(x.b)]: x.a }), {} as Record<string, number>);

// REVIEW-batch-1225-e.md: what an outside reviewer said about 0622, each asked with the real commands
describe("a bill of an earlier visit, asked again from outside", () => {
  it("two units given at two branches and the whole price back: each branch gives back what it earned, nothing stays between them", async () => {
    await drain();
    const c0 = await crossing();
    for (const first of [A.b1, A.b2]) {
      const s = await firstVisit({ items: 2, qty: 2 });
      const v2 = await later(s, first);
      await perform(v2, s.itemIds[0], first === A.b2 ? DOC2 : DOC);
      const second = first === A.b1 ? A.b2 : A.b1;
      await perform(await later({ pid: s.pid, v: v2 }, second), s.itemIds[1], second === A.b2 ? DOC2 : DOC);
      await toBalance(s.line, 1_000_000);
      await booksAgree();
      expect(await revenue(s.line)).toEqual({ b1: 0, b2: 0 });
      expect(await crossing()).toEqual(c0);
    }
  });

  it("a treatment given at another branch between two refunds: each refund takes back what was given by its own day, no branch twice", async () => {
    for (const first of [A.b1, A.b2]) {
      const second = first === A.b1 ? A.b2 : A.b1;
      const s = await firstVisit({ items: 2, qty: 2 });
      const v2 = await later(s, first);
      await perform(v2, s.itemIds[0], first === A.b2 ? DOC2 : DOC);
      // 400.000 of the unit that is not given yet; the second treatment earns the 100.000 that is left of it; then 400.000 of what was given
      await toBalance(s.line, 400_000);
      await perform(await later({ pid: s.pid, v: v2 }, second), s.itemIds[1], second === A.b2 ? DOC2 : DOC);
      await toBalance(s.line, 400_000);
      await booksAgree();
      expect(await revenue(s.line)).toEqual({ [code(first)]: 200_000, [code(second)]: 0 });
    }
  });

  it("one of two units given at the other branch and the whole price back: that branch gives back what it earned, the rest comes out of the money still held (0633)", async () => {
    const s = await firstVisit({ items: 2, qty: 2 });
    await perform(await later(s, A.b2), s.itemIds[0], DOC2);
    await toBalance(s.line, 1_000_000);
    await booksAgree();
    expect(await revenue(s.line)).toEqual({ b2: 0 });
    expect((await h.admin.query(`select unused_amount::int u, amount::int a from refunds where invoice_line_id = $1`, [s.line])).rows).toEqual([{ u: 500_000, a: 1_000_000 }]);
    expect((await h.admin.query(`select coalesce(sum(amount), 0)::int s from subledger_movements($1) where ledger = 'paid_not_delivered' and object_id = $2`, [A.tenantId, s.line])).rows[0].s).toBe(0);
  });

  it("chosen in another number on a later visit at another branch before this one starts: this one takes what it was paid for", async () => {
    const s = await firstVisit({ planQty: 2, versions: () => [threadsV], lines: [{ itemId: threads, quantity: 2 }] });
    const v1 = await later(s);
    const v2 = await newVisit(s.pid, A.b2); // both visits are open
    await as({ ...BC, branch: A.b2 }, (db) => confirmSelection(db, key(), v2, { items: [{ planItemId: s.itemId, quantity: "1", again: true }] }));
    const units = async () => (await h.admin.query(`select treatment_item_units($1, $2, $3)::int u`, [A.tenantId, v1, s.itemId])).rows[0].u;
    expect(await units()).toBe(2);
    const e = await perform(v1, s.itemId);
    expect(await units()).toBe(2);
    expect((await lent(e)).v).toBe(s.v);
    expect((await h.admin.query(`select taken::int t, billed::int b from treatment_visit_units($1, $2, array[$3::uuid])`, [A.tenantId, s.v, threads])).rows[0]).toEqual({ t: 2, b: 2 });
    await booksAgree();
  });

  it("two earlier visits open side by side, each with a choice nobody paid: the one unit that is paid is what a later visit gives, whichever choice came last", async () => {
    for (const lastOn of ["older", "newer"] as const) {
      const s = await firstVisit({ planQty: 1, qty: 1 });
      const older = await later(s);
      const newer = await newVisit(s.pid, A.b2);
      const pick = (v: string, branch: string, quantity: string) => as({ ...BC, branch }, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: s.itemId, quantity, again: true }] }));
      const both = [() => pick(older, A.b1, "2"), () => pick(newer, A.b2, "4")];
      for (const f of lastOn === "older" ? both.reverse() : both) await f();
      await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [older]);
      const v = await newVisit(s.pid);
      expect((await h.admin.query(`select treatment_item_units($1, $2, $3)::int u`, [A.tenantId, v, s.itemId])).rows[0].u).toBe(1);
    }
  });

  it("two lines of one service, both given at the other branch: a refund on the second line crosses back in the books and in the sub-ledger", async () => {
    const pid = await patient(A, A.b1, "Pasien Dua Baris");
    const s = await firstVisit({ pid, items: 2, select: false, pay: false, lines: [{ itemId: facial, quantity: 1 }, { itemId: facial, quantity: 1 }] });
    const lines = (await h.admin.query(`select id from invoice_lines where invoice_id = $1 order by created_at, id`, [s.invoiceId])).rows.map((x) => x.id as string);
    expect(lines).toHaveLength(2);
    await as(FO, (db) => receivePayment(db, key(), s.invoiceId, [{ method: "cash", amount: 1_000_000, cashTendered: 1_000_000 }]));
    const v2 = await later(s, A.b2);
    for (const i of s.itemIds) await perform(v2, i, DOC2);
    await toBalance(lines[1], 500_000);
    await booksAgree();
  });

  it("bought again in another number on a third visit: what the second one took of the first bill stays the same", async () => {
    const s = await firstVisit();
    const v2 = await later(s);
    const e = await perform(v2, s.itemId);
    const taken = async () => (await h.admin.query(`select taken::int t, billed::int b from treatment_visit_units($1, $2, array[$3::uuid])`, [A.tenantId, s.v, facial])).rows[0];
    expect(await taken()).toEqual({ t: 1, b: 1 });
    const v3 = await later({ pid: s.pid, v: v2 });
    await as(BC, (db) => confirmSelection(db, key(), v3, { items: [{ planItemId: s.itemId, quantity: "2", again: true }] }));
    expect(await taken()).toEqual({ t: 1, b: 1 });
    expect((await lent(e)).v).toBe(s.v);
    await bill(v3, s.pid, [{ itemId: facial, quantity: 2 }]);
    expect(await gate(v3, s.itemId)).toEqual([]);
    await booksAgree();
  });

  it("a stop on one line does not name the refund of another line of that bill an interruption", async () => {
    const s = await firstVisit({ items: 2, versions: () => [facialV, laserV], select: false, lines: [{ itemId: facial, quantity: 1 }, { itemId: laser, quantity: 1 }] });
    const other = (await h.admin.query(`select id from invoice_lines where invoice_id = $1 and item_id = $2`, [s.invoiceId, laser])).rows[0].id as string;
    const v2 = await later(s);
    await perform(v2, s.itemIds[1]);
    expect(await commission(other)).toEqual([["b1", 80_000]]);
    await finish(await start(v2, s.itemId), "clinic_stop");
    expect((await toBalance(other, 800_000)).state).toBe("paid");
    expect((await h.admin.query(`select distinct a.cause from commission_adjustments a join commission_entitlements e on e.id = a.entitlement_id join commission_contributions c on c.id = e.contribution_id where c.invoice_line_id = $1`, [other])).rows).toEqual([{ cause: "refund" }]);
  });

  it("three units of one line, given one by one under items of their own: together the commission of the line, once", async () => {
    const s = await firstVisit({ items: 3, qty: 3, select: false });
    let v = s.v;
    for (const i of s.itemIds) { v = await later({ pid: s.pid, v }); await perform(v, i); }
    expect(await commission(s.line)).toEqual([["b1", 50_000], ["b1", 50_000], ["b1", 50_000]]);
    await booksAgree();
  });

  it("changed to another service after it was paid: it takes the unit of the service that was billed", async () => {
    const s = await firstVisit();
    const { requestId } = await as(NUR, (db) => createRequest(db, key(), s.v, { kind: "substitution", planId: s.planId, catalogVersionId: laserV, stage: 1, qty: 1, reason: "Diganti dokter", targetItemId: s.itemId }));
    const itemId = ((await as(DOC, (db) => decideRequest(db, key(), requestId, true, null))) as { item_id: string }).item_id;
    await consent(s.v, s.planId);
    const v2 = await later(s, A.b2);
    const g = await gate(v2, itemId, DOC2);
    const r = (await h.admin.query(`select id, bill_visit_id v, unit_service_id s from treatment_executions where visit_id = $1`, [v2])).rows[0];
    expect([g, r?.v, r?.s]).toEqual([[], s.v, facial]);
  });

  it("an unpaid bill on the later visit stops the start; nothing starts on it without a bill that pays", async () => {
    const s = await firstVisit();
    const v2 = await later(s);
    await as(BC, (db) => confirmSelection(db, key(), v2, { items: [{ planItemId: s.itemId, again: true }] }));
    await bill(v2, s.pid, [{ itemId: facial, quantity: 1 }], false);
    expect(await gate(v2, s.itemId)).toEqual(["payment_unpaid"]);
  });

  it("chosen and paid on a visit without an examination: given on the next one, on that bill", async () => {
    const s = await firstVisit({ select: false });
    await toBalance(s.line, 500_000); // the first bill holds no unit any more
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [s.v]);
    const v = await newVisit(s.pid);
    await as(BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: s.itemId, again: true }] }));
    const paid = await bill(v, s.pid, [{ itemId: facial, quantity: 1 }]);
    const e = await perform(await later({ pid: s.pid, v }), s.itemId);
    expect((await lent(e)).v).toBe(v);
    expect([await performed(paid.line), await performed(s.line)]).toEqual([[["b1", 500_000]], []]);
    await booksAgree();
  });

  it("one unit on each of two bills and one treatment of before 0641 that took both: no bill is guessed, the reconciliation page counts it, a refund of either waits", async () => {
    const count = async () => (await unbilled()).reduce((a, x) => a + x.treatments, 0);
    const n0 = await count();
    const one = { select: false, versions: () => [threadsV], lines: [{ itemId: threads, quantity: 1 }] };
    const s = await firstVisit(one);
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [s.v]);
    const t = await firstVisit({ ...one, pid: s.pid, planQty: 2 });
    const v3 = await later({ pid: s.pid, v: t.v });
    await as(BC, (db) => confirmSelection(db, key(), v3, { items: [{ planItemId: t.itemId, quantity: "2", again: true }] }));
    const e = await perform(v3, t.itemId);
    // a start takes what one bill pays (0641); before it, it took both and named none
    expect([[s.v, t.v].includes((await lent(e)).v!), await count()]).toEqual([true, n0]);
    await h.admin.query(`begin; set local session_replication_role = replica; alter table treatment_executions disable trigger treatment_executions_guard;
      update treatment_executions set units = 2, bill_visit_id = null where id = '${e}'; alter table treatment_executions enable always trigger treatment_executions_guard; commit`);
    expect([(await lent(e)).v, await count()]).toEqual([null, n0 + 1]);
    // both bills still read as not delivered: the front desk does not give the price of either back alone, and the page says why
    for (const line of [s.line, t.line]) {
      const r = await as(FO, (db) => requestRefund(db, key(), line, { amount: 500_000, reason: "Pasien batal" }));
      expect([r.state, r.approval_id === null]).toEqual(["requested", false]);
      expect(await as(FO, (db) => refundDetail(db, r.refund_id))).toMatchObject({ kind: "undelivered", in_doubt: true });
    }
    // another service, another patient, and a later bill of the same service: at once, as always
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where patient_id = $1 and closed_at is null`, [s.pid]);
    for (const x of [await firstVisit({ select: false }), await firstVisit({ ...one, pid: s.pid })])
      expect((await as(FO, (db) => requestRefund(db, key(), x.line, { amount: 500_000, reason: "Pasien batal" }))).state).toBe("paid");
  });

  it("an addition of the later visit waits for a bill of its own, though an earlier bill holds a paid unit of that service", async () => {
    const s = await firstVisit({ select: false });
    const v2 = await later(s);
    const { requestId } = await as(NUR, (db) => createRequest(db, key(), v2, { kind: "addition", planId: s.planId, catalogVersionId: facialV, stage: 1, qty: 1, reason: "Tambahan hari ini" }));
    const itemId = ((await as(DOC, (db) => decideRequest(db, key(), requestId, true, null))) as { item_id: string }).item_id;
    await consent(v2, s.planId);
    expect(await gate(v2, itemId)).toEqual(["payment_unpaid"]);
  });

  it("one addition is given once on a visit, and an item that was given is not changed into another: its line is never named twice", async () => {
    const s = await firstVisit();
    const { requestId } = await as(NUR, (db) => createRequest(db, key(), s.v, { kind: "addition", planId: s.planId, catalogVersionId: laserV, stage: 1, qty: 1, reason: "Lipatan dalam" }));
    const itemId = ((await as(DOC, (db) => decideRequest(db, key(), requestId, true, null))) as { item_id: string }).item_id;
    await consent(s.v, s.planId);
    await bill(s.v, s.pid, [{ itemId: laser, quantity: 1, planItemId: itemId }]);
    const v2 = await later(s);
    await perform(v2, itemId);
    expect(await why(start(v2, itemId))).toMatch(/^ERR_VERSION_CONFLICT/);
    expect(await why(as(NUR, (db) => createRequest(db, key(), v2, { kind: "substitution", planId: s.planId, catalogVersionId: facialV, stage: 1, qty: 1, reason: "Diganti", targetItemId: itemId })))).toBe("ERR_VERSION_CONFLICT:item_started");
  });
});

describe("a treatment with VAT paid on an earlier visit", () => {
  it("earned without the VAT at the branch that did it; the VAT stays at the branch of the bill, once", async () => {
    const { fileId } = await as(FIN, (db) => uploadEvidence(db, { obligationKey: "tax_advice", fileName: "saran.pdf", content: Buffer.from("%PDF-1.7\nsaran pajak\n%%EOF\n"), expertName: "Konsultan Pajak Sintetis", documentDate: "2026-10-01" }));
    const item = (await h.admin.query(`select item_id from evidence_files where id = $1`, [fileId])).rows[0].item_id;
    await as(OWN, (db) => decideEvidence(db, item, fileId, "approved"));
    // in force from yesterday: the writer refuses a past date (the owner-connection stand-in of tests/cashier/kasir.test.ts)
    const guards = async (on: boolean) => { for (const [t, g] of [["tax_profile_changes", "tax_profile_changes_guard"], ["tenants", "tenants_tax_guard"]]) await h.admin.query(`alter table ${t} ${on ? "enable always" : "disable"} trigger ${g}`); };
    await guards(false);
    await as(OWN, (db) => setTaxProfile(db, key(), { isPkp: true, pkpEffectiveFrom: new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }), npwp: "012345678901234", reason: "PKP" }));
    await h.admin.query(`update tax_profile_changes set pkp_effective_from = $2::date - 1, changed_at = now() - interval '2 days' where tenant_id = $1`, [A.tenantId, today()]);
    await h.admin.query(`update tenants set pkp_effective_from = $2::date - 1 where id = $1`, [A.tenantId, today()]);
    await guards(true);
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: "LV-PPN" }, {
      name: "Facial Kena PPN", tax_category: "taxable_service", tax_basis: "Jasa kena pajak", normal_price: 1_110_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat persetujuan Facial Kena PPN.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    facial = v.itemId; facialV = v.versionId;
    const s = await firstVisit();
    const { total, vat } = (await h.admin.query(`select line_total::int total, vat_amount::int vat from invoice_lines where id = $1`, [s.line])).rows[0];
    expect(vat).toBeGreaterThan(0);
    const e = await perform(await later(s, A.b2), s.itemId, DOC2);
    await booksAgree();
    const lines = await entry(e, s.line);
    expect(lines.filter((x) => x[0] === "revenue_treatment")).toEqual([["revenue_treatment", "b2", vat - total]]);
    expect(await k2(e)).toEqual([["b2", total - vat]]);
    const owed = async () => (await h.admin.query(`select l.branch_id b, sum(l.credit - l.debit)::int a from journal_lines l join ledger_accounts a on a.id = l.account_id
      where a.tenant_id = $1 and a.key = 'vat_payable' group by 1 having sum(l.credit - l.debit) <> 0`, [A.tenantId])).rows.map((x) => [code(x.b), x.a]);
    expect(await owed()).toEqual([["b1", vat]]);
    await toBalance(s.line, total);
    await booksAgree();
    expect(await owed()).toEqual([]);
  });
});
