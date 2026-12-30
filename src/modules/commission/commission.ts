// Komisi (PR-23, BILL-15, BILL-16, BILL-23, B-12, B-13, B-21, DATA-37; T-087, migration 0102, DEC-099). Server code over the commission
// definers. Rules are prepared by finance (or the owner) and activated by the owner; the rule in force at a sale is resolved at the
// originating invoice's issue and stored on the contribution. Accrual and adjustments are synchronous database triggers on the settlement
// facts (payment allocations, applied deposits, receivable collections, counted treatments, package redemptions, moves to balance,
// package closes, cheaper substitutions, write-offs); this module never computes commission itself.
import type pg from "pg";
import { CommandError, lockClinic, type Json } from "../../lib/command";
import { csvCell } from "../accounting/subledgers/subledgers";
import { EMPLOYMENT, type Employment } from "./kinds";
import type { TaxRule } from "./tax";
import { countEachTenant } from "../../lib/each-tenant";
import { refusals } from "../refusals";

export class CommissionError extends CommandError {}
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);
const { call, command } = refusals(CommissionError, KNOWN);
export { call };

export const CONTRIBUTION_TYPES = ["closing_bc", "guiding_bc", "new_patient", "performer", "assistant"] as const;
export type ContributionType = (typeof CONTRIBUTION_TYPES)[number];
export type RuleValue = { kind: "percent"; basisPoints: number } | { kind: "fixed"; fixedAmount: number };
export type RuleInput = RuleValue & {
  contributionType: ContributionType; name: string; role?: string | null; staffId?: string | null; catalogItemId?: string | null;
  category?: string | null; priority?: number; effectiveFrom?: string | null;
};

function value(v: RuleValue & { effectiveFrom?: string | null }): Record<string, Json> {
  const p: Record<string, Json> = { kind: v.kind };
  if (v.kind === "percent") p.basis_points = v.basisPoints;
  else p.fixed_amount = v.fixedAmount;
  if (v.effectiveFrom) p.effective_from = v.effectiveFrom;
  return p;
}

// Aturan Komisi: a new rule with its first draft version.
export async function createRule(db: pg.ClientBase, key: string, r: RuleInput) {
  const p: Record<string, Json> = { contribution_type: r.contributionType, name: r.name, ...value(r) };
  if (r.role) p.role = r.role;
  if (r.staffId) p.staff_id = r.staffId;
  if (r.catalogItemId) p.catalog_item_id = r.catalogItemId;
  if (r.category) p.category = r.category;
  if (r.priority !== undefined) p.priority = r.priority;
  const out = await command<{ rule_id: string; version_id: string }>(db, "commission_rule_create", key, { rule: p },
    `select commission_rule_create($1, $2::jsonb) as r`, [key, JSON.stringify(p)]);
  return { ruleId: out.result.rule_id, versionId: out.result.version_id, replayed: out.replayed };
}
// A new draft version of a rule (a new value from a date; the old one stays for sales before it).
export async function newRuleVersion(db: pg.ClientBase, key: string, ruleId: string, v: RuleValue & { effectiveFrom?: string | null }) {
  const p = value(v);
  const out = await command<string>(db, "commission_rule_version", key, { rule_id: ruleId, version: p },
    `select commission_rule_version($1, $2, $3::jsonb) as r`, [key, ruleId, JSON.stringify(p)]);
  return { versionId: out.result, replayed: out.replayed };
}
// The owner activates (superseding the rule's active version) or cancels a draft.
// E1-07: the decision runs through runCommand, so a replay with the same key returns the stored answer.
export async function decideRuleVersion(db: pg.ClientBase, key: string, versionId: string, action: "activate" | "cancel" | "end") {
  await command(db, "commission_rule_decide", key, { version_id: versionId, action }, `select commission_rule_decide($1, $2) as r`, [versionId, action]);
}

// Once a day, unbound: a last day set beforehand passes without a command, and the case of what that person still owes is opened then (0304).
export const runExitScan = (worker: pg.Pool | pg.ClientBase, today?: string): Promise<number> =>
  countEachTenant(worker, "commission.exit", `select commission_exit_scan_tenant($1, $2::date) as n`, today ?? null);

// Set the closing/guiding BC of a sale. A BC that was forgotten is filled in at once only by somebody else, on the day of the sale, before a submitted
// batch holds commission of the bill, with a reason once money was received; everything else, and replacing a set BC, opens an attribution_correction approval (0255).
export async function attributeSale(db: pg.ClientBase, key: string, invoiceId: string, a: { closingBcId?: string | null; guidingBcId?: string | null; reason?: string | null }) {
  const p: Record<string, Json> = {};
  if (a.closingBcId) p.closing_bc_staff_id = a.closingBcId;
  if (a.guidingBcId) p.guiding_bc_staff_id = a.guidingBcId;
  if (a.reason) p.reason = a.reason;
  const out = await command<{ attribution_id: string; state: string }>(db, "commission_attribute_sale", key, { invoice_id: invoiceId, attribution: p },
    `select commission_attribute_sale($1, $2, $3::jsonb) as r`, [key, invoiceId, JSON.stringify(p)]);
  return { attributionId: out.result.attribution_id, state: out.result.state, replayed: out.replayed };
}
// Set the guiding BC of an active care plan; replacing one opens an attribution_correction approval.
export async function assignGuidingBc(db: pg.ClientBase, key: string, carePlanId: string, staffId: string, reason?: string | null) {
  const out = await command<{ assignment_id: string; state: string }>(db, "guiding_bc_assign", key, { care_plan_id: carePlanId, staff_id: staffId, reason: reason ?? null },
    `select guiding_bc_assign($1, $2, $3, $4) as r`, [key, carePlanId, staffId, reason ?? null]);
  return { assignmentId: out.result.assignment_id, state: out.result.state, replayed: out.replayed };
}
// The guiding BC of each active care plan of a visit's patient at the branch (0163; a BC of the visit's branch): the active one and a
// pending replacement, each by name and whether it is the reader. No amounts, no staff ids.
export type GuidingBc = { name: string; mine: boolean };
export type GuidingPlan = { plan_id: string; title: string; active: GuidingBc | null; pending: GuidingBc | null };
export const guidingBcPlans = (db: pg.ClientBase, visitId: string) =>
  call(async () => (await db.query(`select guiding_bc_plans($1) as r`, [visitId])).rows[0].r as GuidingPlan[]);
// HYG-AUDIT-44 (0182): the manager of the active branch replaces a plan's guiding BC with a required reason; it waits for the
// attribution_correction approval (owner or another manager). The reader lists the patient's active plans at the branch and its BCs.
export type ManagedGuidingPlan = { plan_id: string; title: string; active: { id: string; name: string } | null; pending: { name: string } | null };
export type GuidingManage = { plans: ManagedGuidingPlan[]; bcs: { id: string; name: string }[] };
export const guidingBcManagePlans = (db: pg.ClientBase, patientId: string) =>
  call(async () => (await db.query(`select guiding_bc_manage_plans($1) as r`, [patientId])).rows[0].r as GuidingManage);
export async function replaceGuidingBc(db: pg.ClientBase, key: string, carePlanId: string, staffId: string, reason: string) {
  const out = await command<{ assignment_id: string; state: string }>(db, "guiding_bc_replace", key, { care_plan_id: carePlanId, staff_id: staffId, reason },
    `select guiding_bc_replace($1, $2, $3, $4) as r`, [key, carePlanId, staffId, reason]);
  return { assignmentId: out.result.assignment_id, state: out.result.state, replayed: out.replayed };
}

// Rule 60 (0255): the commission of a treatment moves to the person the medical record names, by request. The record is corrected first (treatment/performer.ts).
export async function correctPerformer(db: pg.ClientBase, key: string, executionId: string, staffId: string, reason: string) {
  const out = await command<{ correction_id: string; state: string }>(db, "commission_performer_correct", key, { execution_id: executionId, staff_id: staffId, reason },
    `select commission_performer_correct($1, $2, $3, $4) as r`, [key, executionId, staffId, reason]);
  return { correctionId: out.result.correction_id, state: out.result.state, replayed: out.replayed };
}
export type PerformerTask = { execution_id: string; treatment: string; finished_at: string; timezone: string; branch: string; invoice: string | null; from: string; to: string; to_id: string; pending: boolean };
/** Treatments whose commission stands on somebody the record no longer names (manager, cashier, finance). No patient. */
// MF-4 (0511): the reader's treatments of a month, counted or waiting with the reason, and the questions about them. No patient.
export type Stand = { part: "performer" | "assistant" | null } & ({ counted: true; amount: number; month: string } | { counted: false; why: string; invoice: string | null });
export type MyTreatment = { id: string; name: string; at: string; timezone: string; branch: string } & Stand;
export type CommissionQuestion = {
  id: string; month: string; body: string; state: "open" | "answered"; asked_at: string; answer: string | null; answered_at: string | null; answered_by: string | null;
  execution_id: string | null; entitlement_id: string | null; branch: string | null;
  about: { name: string | null; at: string; stand?: Stand; amount?: number; invoice?: string | null; type?: ContributionType } | null;
};
export const myTreatments = (db: pg.ClientBase, month: string) =>
  call(async () => (await db.query(`select commission_mine_treatments($1) as r`, [month])).rows[0].r as { treatments: MyTreatment[]; questions: CommissionQuestion[] });
export type AskedQuestion = CommissionQuestion & { staff: string; mine: boolean };
export const listQuestions = (db: pg.ClientBase) => call(async () => (await db.query(`select commission_questions_list() as r`)).rows[0].r as { role: string; rows: AskedQuestion[] });
export async function askQuestion(db: pg.ClientBase, key: string, q: { month: string; body: string; executionId?: string; entitlementId?: string }) {
  const p = { month: q.month, body: q.body, ...(q.executionId ? { execution_id: q.executionId } : {}), ...(q.entitlementId ? { entitlement_id: q.entitlementId } : {}) };
  const out = await command<string>(db, "commission_question_ask", key, { question: p }, `select commission_question_ask($1, $2::jsonb) as r`, [key, JSON.stringify(p)]);
  return { questionId: out.result };
}
// Pressed twice with the same words: the same answer; another answer after the first is refused.
export const answerQuestion = (db: pg.ClientBase, id: string, answer: string) => call(async () => (await db.query(`select commission_question_answer($1, $2) as r`, [id, answer])).rows[0].r as string);

export const performerTasks = (db: pg.ClientBase) => call(async () => (await db.query(`select commission_performer_tasks() as r`)).rows[0].r as PerformerTask[]);

// Rekap Komisi & Batch: open the batch of a month (YYYY-MM; the window follows SET-44), submit it for the owner's approval (the items
// and per-recipient lines with carry-forward are fixed at submit), mark it paid; the owner decides an exited member's debt.
export async function openBatch(db: pg.ClientBase, key: string, period: string) {
  const out = await command<string>(db, "commission_batch_open", key, { period }, `select commission_batch_open($1, $2) as r`, [key, period]);
  return { batchId: out.result, replayed: out.replayed };
}
// E1-07: submit, mark paid and the staff receivable decision take the form's key (runCommand: a replay returns the stored answer).
export async function submitBatch(db: pg.ClientBase, key: string, batchId: string) {
  return (await command<string>(db, "commission_batch_submit", key, { batch_id: batchId }, `select commission_batch_submit($1) as r`, [batchId])).result;
}
// N10 point 5 (0278): the submit of the page. seen: what the page showed (BatchDetail.seen); when the amounts changed meanwhile it is refused (amounts_changed).
export async function sendBatch(db: pg.ClientBase, key: string, batchId: string, p: { payOn: string | null; seen: string }) {
  return (await command<string>(db, "commission_batch_send", key, { batch_id: batchId, pay_on: p.payOn, seen: p.seen }, `select commission_batch_send($1, $2::date, $3) as r`, [batchId, p.payOn, p.seen])).result;
}
// taxes (0278, rulebook 99): tax withheld per person, 0 too; only while the gate commission_tax_withheld is open. bases (0349): the gross the tax of somebody who
// is not an employee is counted on, when it is more than the commission (what the patient paid for the doctor).
export async function markBatchPaid(db: pg.ClientBase, key: string, batchId: string, method: "cash" | "transfer", taxes?: Record<string, number>, bases?: Record<string, number>) {
  await command(db, "commission_batch_mark_paid", key, { batch_id: batchId, method, ...(taxes ? { taxes } : {}), ...(bases ? { bases } : {}) }, `select commission_batch_pay($1, $2, $3::jsonb, $4::jsonb) as r`,
    [batchId, method, taxes ? JSON.stringify(taxes) : null, bases ? JSON.stringify(bases) : null]);
}
// 0349 (T1): what the payment page proposes. steps: the rates of Pasal 17, counted on base_percent of the month's gross (tax.ts counts the same for the page).
export type TaxPerson = { staff_id: string; staff: string; employment: Employment | null; earned: number; net: number; gross_before: number; proposed: number | null };
export type TaxSheet = { month: string; approved_on: string; rule: TaxRule | null; people: TaxPerson[] };
export const taxSheet = (db: pg.ClientBase, batchId: string) => call(async () => (await db.query(`select commission_tax_sheet($1) as r`, [batchId])).rows[0].r as TaxSheet);
// 0349 (T1b): the right amount of a paid batch. clinic: the clinic pays what was withheld too little.
export const TAX_METHODS = ["transfer", "petty_cash", "salary", "clinic"] as const;
export type TaxMethod = (typeof TAX_METHODS)[number];
export type TaxCorrection = { id: string; staff: string; amount: number; withheld_after: number; method: TaxMethod; reason: string; on: string; by: string };
export async function correctTax(db: pg.ClientBase, key: string, batchId: string, c: { staffId: string; withheld: number; seen: number; method: TaxMethod; reason: string }) {
  const p = { staff_id: c.staffId, withheld: c.withheld, seen: c.seen, method: c.method, reason: c.reason };
  return (await command<string>(db, "commission_tax_correct", key, { batch_id: batchId, correction: p }, `select commission_tax_correct($1, $2, $3::jsonb) as r`, [key, batchId, JSON.stringify(p)])).result;
}
export type TaxDue = { month: string; amount: number; deposit_by: string; return_by: string; deposit_late: boolean };
/** PPh 21 withheld from commission last month, until its return is due (owner, finance, auditor). */
export const taxDue = (db: pg.ClientBase) => call(async () => (await db.query(`select commission_tax_due() as r`)).rows[0].r as TaxDue | null);
// P11 (0269): the owner decides what a person who left still owes: received (how, when, which proof), waived (why), together the whole debt.
export const DEBT_METHODS = ["transfer", "petty_cash", "salary"] as const;
export type DebtMethod = (typeof DEBT_METHODS)[number];
export type DebtDecision = { collected: number; waived: number; method?: DebtMethod | null; receivedOn?: string | null; reference?: string | null; reason?: string | null };
export async function decideStaffDebt(db: pg.ClientBase, key: string, id: string, d: DebtDecision, seen?: number) {
  const p: Record<string, Json> = { collected: d.collected, waived: d.waived };
  if (d.collected > 0) Object.assign(p, { method: d.method ?? null, received_on: d.receivedOn ?? null, reference: d.reference ?? null });
  if (d.reason) p.reason = d.reason;
  return (await command<string>(db, "staff_debt_decide", key, { receivable_id: id, decision: p }, `select staff_debt_decide($1, $2, $3::jsonb) as r`, async (c) => {
    if (seen !== undefined) {
      await lockClinic(c);
      const cur = await getStaffDebt(c, id);
      const now = cur.debt.reduce((s, x) => s + Number(x.amount), 0);
      if (cur.can_decide && cur.state === "open" && now !== seen) throw new CommissionError("ERR_VERSION_CONFLICT", "debt_changed");
    }
    return [key, id, JSON.stringify(p)];
  })).result;
}
export type StaffDebtEntry = { kind: "collected" | "waived"; amount: number; branch: string; method: DebtMethod | null; received_on: string | null; reference: string | null; reason: string | null; decided_at: string; by: string };
export type StaffDebt = { role: string; id: string; state: "open" | "settled" | "waived"; closed_as: "decided" | "recovered" | null; amount: number; created_at: string; decided_at: string | null;
  staff: string; left_at: string | null; today: string; since: string; waiting: boolean; can_decide: boolean; reason: string | null;
  debt: { branch: string; amount: number }[]; instalments: { invoice: string | null; branch: string; unpaid: number; may_earn: number }[]; entries: StaffDebtEntry[] };
export const getStaffDebt = (db: pg.ClientBase, id: string) => call(async () => (await db.query(`select staff_debt_get($1) as r`, [id])).rows[0].r as StaffDebt);

// ── readers (UX-16): the database decides who reads; no patient names in any of them (commission_batch_items names the record number, masked for auditor) ──
export type RuleVersion = { id: string; version: number; kind: "percent" | "fixed"; basis_points: number | null; fixed_amount: number | null;
  effective_from: string; state: "draft" | "active" | "superseded" | "cancelled"; ended_at: string | null; prepared_by: string | null;
  in_force: boolean; ended: boolean }; // in force now / its window over (the database clock)
export type Rule = { id: string; name: string; contribution_type: ContributionType; role: string | null; category: string | null; priority: number;
  staff: { id: string; name: string } | null; item: { id: string; code: string } | null; versions: RuleVersion[] };
export type RuleList = { role: string; can_prepare: boolean; can_activate: boolean; rules: Rule[]; staff: { id: string; name: string }[]; items: { id: string; name: string }[] };
export const listRules = (db: pg.ClientBase) => call(async () => (await db.query(`select commission_rules_list() as r`)).rows[0].r as RuleList);
/** Another rule for the same sales with the same priority that waits or is in force: two of them and nobody can see which one pays (0318). */
export const sameScope = (rules: Rule[], ruleId: string) => {
  const scope = (r: Rule) => JSON.stringify([r.contribution_type, r.role, r.category, r.priority, r.staff?.id ?? null, r.item?.id ?? null]);
  const own = rules.find((r) => r.id === ruleId);
  return own && rules.find((r) => r.id !== ruleId && scope(r) === scope(own) && r.versions.some((v) => v.state === "draft" || v.state === "active" || v.in_force));
};
/** What the warnings of rule 70 need (cautions.ts): staff with a clinical role, items that are medicine. */
export type RuleCautions = { clinical_staff: string[]; medicine_items: string[] };
export const ruleCautions = (db: pg.ClientBase) => call(async () => (await db.query(`select commission_rule_cautions() as r`)).rows[0].r as RuleCautions);
export type Simulation = { basis: number; contributions: { type: ContributionType; staff_id: string | null; rule_version_id: string | null; kind: string | null;
  basis_points: number | null; fixed_amount: number | null; amount: number; pays: boolean }[]; // pays: false without a rule
  quantity: number; over: boolean }; // over: what the rules ask together is more than the net price (0255)
export const simulateRule = (db: pg.ClientBase, p: { itemId: string; price: number; quantity?: number; at?: string | null; closingBcId?: string | null; guidingBcId?: string | null;
  registrarId?: string | null; performerId?: string | null; assistantId?: string | null }) => {
  const q: Record<string, Json> = { item_id: p.itemId, price: p.price };
  if (p.quantity) q.quantity = p.quantity;
  if (p.at) q.at = p.at;
  if (p.closingBcId) q.closing_bc_staff_id = p.closingBcId;
  if (p.guidingBcId) q.guiding_bc_staff_id = p.guidingBcId;
  if (p.registrarId) q.registrar_staff_id = p.registrarId;
  if (p.performerId) q.performer_staff_id = p.performerId;
  if (p.assistantId) q.assistant_staff_id = p.assistantId;
  return call(async () => (await db.query(`select commission_rule_simulate($1::jsonb) as r`, [JSON.stringify(q)])).rows[0].r as Simulation);
};
export const BATCH_STATES = ["draft", "pending_approval", "approved", "paid"] as const;
export type BatchState = (typeof BATCH_STATES)[number];
export type BatchSummary = { id: string; period: string; period_start: string; period_end: string; closing_day: string; state: BatchState; approval_id: string | null;
  submitted_at: string | null; paid_at: string | null; paid_method: string | null; pay_on: string | null; submitted_by: string | null; recipients: number; net_payable: number; open_period: boolean };
export type BatchList = { role: string; staff_id: string; can_open: boolean; can_pay: boolean; can_approve: boolean; batches: BatchSummary[];
  unbatched: { gross: number; adjustments: number };
  receivables: { id: string; staff: string; amount: number; open: number; deferred: boolean; closed_as: StaffDebt["closed_as"]; state: "open" | "settled" | "waived"; decided_at: string | null; decision_reason: string | null }[] };
export const listBatches = (db: pg.ClientBase) => call(async () => (await db.query(`select commission_batches_list() as r`)).rows[0].r as BatchList);
// lowered: corrections of this batch's own earnings; recovered: taken for an earlier debt (at most half, 0269). Null on a batch from before 0269.
export type Taken = { lowered: number | null; recovered: number | null; set_off: number | null };
export type BatchLine = Taken & { withheld?: number | null; // tax taken from the payment (0278); null: not recorded
  tax_corrected?: number | null; // what corrections added to it since (0349)
   staff_id: string; staff: string; gross: number; adjustments: number; carry_forward_in: number; net_payable: number; carry_forward_out: number; types: ContributionType[] };
// between: what this branch paid for another branch of the same person (sums to zero).
export type BatchBranch = { branch: string; earned: number; lowered: number; recovered: number; paid: number; between: number };
export type BatchDetail = { role: string; can_submit: boolean; can_approve: boolean; can_pay: boolean; lines: BatchLine[];
  branches: BatchBranch[]; preview: BatchLine[]; // preview: a draft as it stands now
  window: { first: string; last: string; suggested: string; late: boolean } | null; seen: string | null; // a draft: the days it may be paid on, what the preview says
  tax_on: boolean; // tax is recorded with the payment
  can_correct_tax?: boolean; tax_corrections?: TaxCorrection[]; // 0349
  batch: Omit<BatchSummary, "submitted_by" | "recipients" | "net_payable"> & { submitted_by_me: boolean; approval_state: string | null } };
export const getBatch = (db: pg.ClientBase, batchId: string) => call(async () => (await db.query(`select commission_batch_get($1) as r`, [batchId])).rows[0].r as BatchDetail);
export type BatchItem = {
  id: string; part: "earned" | "lowered" | "debt"; at: string; type: ContributionType; amount: number; basis: number | null; cause: string | null;
  branch: string; timezone: string; item: string | null; invoice: { id: string; number: string | null } | null; mrn: string | null;
  rule: { kind: string; basis_points: number | null; fixed_amount: number | null } | null;
};
export type BatchPerson = {
  role: string; batch: { id: string; period: string; state: BatchState }; staff: string;
  line: { gross: number; adjustments: number; carry_forward_in: number; net_payable: number; carry_forward_out: number; lowered: number | null; recovered: number | null };
  total: number; page: number; rows: BatchItem[];
};
export const batchPerson = (db: pg.ClientBase, batchId: string, staffId: string, page = 1) =>
  call(async () => (await db.query(`select commission_batch_items($1, $2, $3) as r`, [batchId, staffId, page])).rows[0].r as BatchPerson);
// The file for the tax adviser (rulebook 72, 0278; audited in the database). It stands alone as the monthly PPh 21 input: the month, the working status, amounts before
// tax, the month in which recovered commission was first paid, approval and payment date. Tax columns only when tax was recorded. No tax number.
export type MonthAmount = { month: string | null; amount: number };
// debt: what was owed back before this batch took its part. lowered / recovered / debt: null on a batch from before 0269, whose file keeps its columns.
export type ExportRow = { staff_id: string; staff_name: string; gross: number; adjustments: number; carry_forward_in: number; net_payable: number; carry_forward_out: number;
  lowered: number | null; recovered: number | null; debt: number | null; withheld: number | null; employment: Employment | null; recovered_months: MonthAmount[];
  tax_corrected?: number | null; tax_base?: number | null; tax_month?: string | null }; // 0349
export type BatchFile = { period: string; approved_on: string | null; paid_on: string | null; paid_method: string | null; rows: ExportRow[] };
export const exportBatch = (db: pg.ClientBase, batchId: string) => call(async () => (await db.query(`select commission_batch_file($1) as r`, [batchId])).rows[0].r as BatchFile);
// CSV of the export (RFC 4180; csvCell keeps a spreadsheet from reading a name as a formula).
export function exportCsv(f: BatchFile) {
  const { rows } = f;
  // Sebelum Pajak = Kotor - Penurunan - Potongan Utang; Utang Dibawa = Utang Masuk - Potongan Utang; Diterima = Sebelum Pajak - Pajak Dipotong
  const now = rows.every((r) => r.recovered !== null);
  const tax = rows.some((r) => r.withheld !== null);
  const cols: [string, (r: ExportRow) => string | number][] = [["Periode", () => f.period], ["Penerima", (r) => r.staff_name],
    ...(now ? [["Status Kerja", (r) => (r.employment ? EMPLOYMENT[r.employment] : "Belum dicatat")], ["Kotor", (r) => r.gross], ["Penurunan", (r) => r.lowered ?? 0], ["Utang Masuk", (r) => r.debt ?? 0], ["Potongan Utang", (r) => r.recovered ?? 0],
      ["Potongan Pertama Dibayar", (r) => r.recovered_months.map((m) => `${m.month ?? "tidak diketahui"}: ${m.amount}`).join("; ")], ["Sebelum Pajak", (r) => r.net_payable], ["Utang Dibawa", (r) => r.carry_forward_out]] as [string, (r: ExportRow) => string | number][]
    : [["Kotor", (r) => r.gross], ["Penyesuaian", (r) => r.adjustments], ["Bawaan Masuk", (r) => r.carry_forward_in], ["Dibayar", (r) => r.net_payable], ["Bawaan Keluar", (r) => r.carry_forward_out]] as [string, (r: ExportRow) => string | number][]),
    ...(tax ? [["Masa Pajak", (r) => r.tax_month ?? ""], ["Dasar Bruto PPh 21", (r) => r.tax_base ?? ""], ["Pajak Dipotong", (r) => r.withheld ?? ""], ["Koreksi Pajak", (r) => r.tax_corrected ?? 0], ["Diterima", (r) => r.net_payable - (r.withheld ?? 0)]] as [string, (r: ExportRow) => string | number][] : []),
    ...(now || tax ? [["Tanggal Disetujui", () => f.approved_on ?? ""], ["Tanggal Dibayar", () => f.paid_on ?? ""]] as [string, (r: ExportRow) => string | number][] : [])];
  return [cols.map(([h]) => h), ...rows.map((r) => cols.map(([, of]) => of(r)))].map((l) => l.map((v) => csvCell(String(v))).join(",")).join("\r\n") + "\r\n";
}
// The slip of one paid batch (rulebook 71: every payment comes with a written breakdown). Without a person: the reader's own.
export type Slip = Taken & { clinic: string; staff: string; printed_by: string; printed_at: string; timezone: string; period: string; period_start: string; period_end: string; paid_on: string; paid_method: "cash" | "transfer";
  gross: number; adjustments: number; carry_forward_in: number; net_payable: number; carry_forward_out: number; withheld: number | null; types: { type: ContributionType; count: number; amount: number }[]; recovered_months: MonthAmount[];
  tax_corrections?: { on: string; amount: number; method: TaxMethod }[] }; // 0349
export const getSlip = (db: pg.ClientBase, batchId: string, staffId?: string) => call(async () => (await db.query(`select commission_slip($1, $2) as r`, [batchId, staffId ?? null])).rows[0].r as Slip);
export type MineRow = { id: string; kind: "entitlement" | "adjustment"; at: string; type: ContributionType; amount: number; basis?: number; cause?: string;
  after_payout?: boolean; item: string | null; invoice: string | null; branch: string | null;
  rule?: { kind: string; basis_points: number | null; fixed_amount: number | null; version: number } };
export type Mine = { role: string; month: string; rows: MineRow[];
  paid_with: { period: string; state: BatchState; amount: number }[]; // commission of this month in the batch of another month (0474)
  debt: number; // what is still to be taken from later batches, with corrections since the last one (0274)
  lines: (Taken & { batch_id: string; pay_on: string | null; withheld: number | null; tax_corrected?: number | null; period: string; state: BatchState; gross: number; adjustments: number; carry_forward_in: number; net_payable: number; carry_forward_out: number; paid_at: string | null })[];
  receivables: { amount: number; state: string }[] };
export const myCommission = (db: pg.ClientBase, month: string) => call(async () => (await db.query(`select commission_mine($1) as r`, [month])).rows[0].r as Mine);
