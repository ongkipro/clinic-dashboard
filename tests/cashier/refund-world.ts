// The world of the waiting-refund*.test.ts files (0634): one clinic, its commands as the desk presses them, and the check of the books after a step.
// One clinic a file: the check of the books reads all rows of the clinic (4 to 5 ms for each patient in it), so files with few patients are fast and
// the shards of CI share the load. Synthetic data (MIG-2).
import { afterAll, beforeAll, expect } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { payRefund, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord } from "../../src/modules/clinical/records/records";
import { runOutboxBatch } from "../../src/workers/outbox";
import { flagComplaint, resolveComplaint, takeComplaint } from "../../src/modules/clinical/complaints/complaints";
import { readRecon } from "../../src/modules/accounting/recon/report";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { blockersOf, finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { CommandError } from "../../src/lib/command";
import { withTenantContext } from "../../src/db/rls/context";
import { resolveContext } from "../../src/modules/org/identity";
import { key, type P, type PackageWorld, packageWorld } from "../packages/package-world";
import { stepUpForTests } from "../support/step-up";

export const UNIT = 600_000;
export let w: PackageWorld;
// a clinic of its own for the file that calls this
export const refundWorld = () => { beforeAll(async () => { w = await packageWorld(); }, 300_000); afterAll(() => w?.close()); };
export const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
export type Case = { pid: string; v: string; v2: string; items: string[]; lines: string[] };
export type Asked = { refund_id: string; approval_id: string | null; state: string; kind: string };

// one visit with `n` treatments of one service in its plan and a bill with a line for each entry of `bill` ([units, discount]); a second visit of the patient is open at the other branch
// course: the plan has ONE line of `n` times, of which a visit gives one (0641); items then names that line n times
export const atOther = async (pid: string) => {
  const v2 = await w.visit(pid, w.A.b2);
  const doc = { ...w.DOC, branch: w.A.b2 };
  const { examId } = await w.as(doc, (db) => openExam(db, key(), v2));
  await w.as(doc, (db) => signRecord(db, key(), examId, stepUpForTests()));
  return v2;
};
export async function patientWith(n: number, bill: [number, number][], chosen = false, course = false): Promise<Case> {
  const pid = await w.patient(w.A, w.A.b1);
  const { v, items: planned } = course ? await w.visitWith(pid, w.A.b1, [w.facialV], n) : await w.visitWith(pid, w.A.b1, Array.from({ length: n }, () => w.facialV));
  const items = course ? Array.from({ length: n }, () => planned[0]) : planned;
  const v2 = await atOther(pid);
  if (chosen) await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, bill.map(([quantity, discount]) => ({ itemId: w.facial, quantity, ...(discount ? { discount, why: { reason: "hadiah" as const, note: "Hadiah uji" } } : {}) }))));
  const lines = await sql(`select id, discount_approval_id a from invoice_lines where invoice_id = $1 order by created_at, id`, [invoiceId]);
  for (const l of lines) if (l.a) await w.as(w.OWN, (db) => decideApproval(db, l.a, true, "Setuju"));
  const amount = (await sql(`select sum(line_total)::int t from invoice_lines where invoice_id = $1`, [invoiceId]))[0].t;
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
  return { pid, v, v2, items, lines: lines.map((l) => l.id as string) };
}
export const ask = (line: string, amount: number, p: P = w.FO, destination: "cash" | "balance" = "cash", complaintId?: string) => w.as(p, (db) => requestRefund(db, key(), line, { amount, destination, reason: "Minta uang kembali", complaintId })) as unknown as Promise<Asked>;
// a complaint about a treatment, looked at by the facility head: a refund for it is for what was given
export const complaint = async (c: Case) => {
  const { taskId } = await w.as(w.FO, (db) => flagComplaint(db, key(), { patientId: c.pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan sintetis" }));
  await w.as(w.FH, (db) => takeComplaint(db, key(), taskId)); await w.as(w.FH, (db) => resolveComplaint(db, key(), taskId, "edukasi", "Sudah dinilai")); return taskId as string;
};
export const decide = (r: { approval_id: string | null }, yes: boolean) => w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, yes, yes ? "Setuju" : "Tidak perlu"));
export const pay = (r: { refund_id: string }) => w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "cash"));
export const start = async (c: Case, i: number, at = c.v) => { const doc = at === c.v ? w.DOC : { ...w.DOC, branch: w.A.b2 };
  return (await w.as(doc, (db) => startTreatment(db, key(), at, { planItemId: c.items[i], performerId: w.DOC.staffId, identityConfirmed: true }))).executionId; };
export const finish = (c: Case, e: string, at = c.v) => w.as(at === c.v ? w.DOC : { ...w.DOC, branch: w.A.b2 }, (db) => finishTreatment(db, key(), e, { outcome: "completed" }));
export const give = async (c: Case, i: number, at = c.v) => finish(c, await start(c, i, at), at);
export const gate = (c: Case, i: number, at = c.v) => start(c, i, at).then(() => "started", (e) => blockersOf(e).join() || Promise.reject(e));
export const refundRow = async (id: string) => (await sql(`select state, delivered, amount::int, unused_amount::int unused from refunds where id = $1`, [id]))[0];

// "ok", or the reason of the refusal
export const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => { if (!(e instanceof CommandError)) throw e; return (e as { reason?: string }).reason ?? e.code; });
// units left as the readers ask them: all lines of the visit with all units taken there; `free` for a start, `kept` for pages and closing
export const units = async (c: Case) => (await sql(`select line_units_left($1, u.lines, u.taken, 'infinity', true)::float free, line_units_left($1, u.lines, u.taken, 'infinity', false)::float kept from treatment_visit_units($1, $2, array[$3::uuid]) u`, [w.A.tenantId, c.v, w.facial]))[0] as { free: number; kept: number };
export const notDone = async (c: Case) => ((await w.as(w.FO, (db) => db.query(`select patient_paid_not_done($1) x`, [c.pid]))).rows[0].x as { quantity: number }[]).map((x) => x.quantity);
// liability + revenue + refunds = money received; and nothing is given or refunded beyond it
export async function books(c: Case, at = "", ledgers = true) {
  const x = (await sql(`select (select sum(kasir_line_paid(tenant_id, id)) from invoice_lines where id = any($2))::int paid, (select gross_left from line_group_state($1, $2[1], null, null, 'infinity'))::int gross, (select gross_left from line_group_state($1, $2[1], null, null, 'infinity'))::int
        - (select coalesce(sum(greatest(0, l.line_total - l.cancelled_amount - kasir_line_paid(l.tenant_id, l.id))), 0) from invoice_lines l join invoices i on i.id = l.invoice_id where l.id = any($2) and i.state = 'issued')::int held,
      ${ledgers ? "(select coalesce(sum(m.amount), 0) from subledger_movements($1, array['paid_not_delivered']) m where m.object_id = any($2))::int" : "null"} liability,
      (select coalesce(-sum(p.amount), 0) from subledger_performance($1, (select min(checked_in_at) from visits where id = $4)) p where p.line_id = any($2))::int earned,
      (select coalesce(sum(amount), 0) from refunds where invoice_line_id = any($2) and state = 'paid')::int refunded,
      (select coalesce(sum(b.amount), 0) from balance_entries b join treatment_executions e on e.id = b.source_id and b.source_kind = 'treatment_execution' where e.plan_item_id = any($3))::int moved,
      (select coalesce(sum(amount - unused_amount), 0) from refunds where invoice_line_id = any($2) and state = 'paid' and delivered)::int back,
      (select sum(l.quantity) from invoice_lines l join invoices i on i.id = l.invoice_id where l.id = any($2) and i.state = 'issued')::int units, (select count(*) from treatment_executions where plan_item_id = any($3) and (state <> 'finished' or counted))::int given`, [w.A.tenantId, c.lines, c.items, c.v]))[0];
  expect({ at, received: x.held + x.earned - x.back + x.refunded + x.moved, liability: x.liability ?? x.held }).toEqual({ at, received: x.paid, liability: x.held });
  // below nothing only by what an unpaid second bill still owes for a treatment whose own money went back
  expect([at, x.gross >= 0, x.earned - x.back >= 0, x.refunded + x.moved <= x.paid, x.given <= x.units]).toEqual([at, true, true, true, true]);
  return x as { paid: number; held: number; earned: number; back: number; refunded: number; moved: number; units: number; given: number };
}
// a second bill of one unit of the same service on the same visit, not paid; its line joins the group
export async function secondBill(c: Case) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: c.pid, visitId: c.v }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
  c.lines.push((await sql(`select id from invoice_lines where invoice_id = $1`, [invoiceId]))[0].id);
  return invoiceId;
}
export const cash = (invoiceId: string, amount = UNIT) => w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
export const voided = async (invoiceId: string) => { const v = await w.as(w.FO, (db) => requestVoid(db, key(), invoiceId, "Tidak jadi")); await w.as(w.OWN, (db) => decideApproval(db, v.approvalId, true, "Setuju")); };
export async function drain() {
  for (let i = 0; i < 40; i++) {
    const [r] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "wr", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped + r.failed === 0) return;
  }
}

// one transaction of a person; the commands above open their own
export const tx = async (p: P, fn: Parameters<PackageWorld["as"]>[1]) => withTenantContext(w.app, await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
export const recon = async () => { const d = (await sql(`select (now() at time zone 'Asia/Jakarta')::date::text d`))[0].d; return (await w.as(w.OWN, (db) => readRecon(db, { from: d, to: d }))).verdict; };
export const stop = async (e: string) => w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
// two bought, one given, the other given back in full: a second bill may follow
export const oneLeft = async (n = 3) => { const c = await patientWith(n, [[1, 0], [1, 0]]); await give(c, 0); await ask(c.lines[1], UNIT, w.FO, "balance"); return c; };
