// How many times of a plan line one treatment gives (0641): a course one per visit, whatever was paid; filler, toxin and threads the amount that was chosen. The money
// of a treatment is that number, not the number of the plan. Synthetic data only.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChoiceRow } from "../../src/app/(app)/pendampingan/choice-rows";
import { timesToday } from "../../src/app/(app)/ruang/labels";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { cancelPayment } from "../../src/modules/cashier/corrections/corrections";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { readRecon } from "../../src/modules/accounting/recon/report";
import { publish } from "../../src/modules/catalog/catalog";
import { issueKasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { payRefund, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam, planOptions } from "../../src/modules/clinical/exam/exam";
import { offeredNow } from "../../src/modules/clinical/exam/plan-state";
import { signRecord } from "../../src/modules/clinical/records/records";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { interruptedToBalance } from "../../src/modules/packages/packages";
import { withdrawItem } from "../../src/modules/pharmacy/choices";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints";
import { markFreeCare } from "../../src/modules/treatment/free-care";
import { finishTreatment, getTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { closeVisit } from "../../src/modules/visits/visits";
import { runOutboxBatch } from "../../src/workers/outbox";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";
import { dayAt, key, type PackageWorld, packageWorld, why } from "./package-world";

const PRICE = 1_200_000, REFUSED = "ERR_START_BLOCKED:payment_unpaid", STEP = stepUpForTests();
let w: PackageWorld;
let filler: { itemId: string; versionId: string };
beforeAll(async () => { w = await packageWorld(); filler = await w.svc("TG-FIL", "Filler Uji", PRICE, "filler"); }, 300_000);
afterAll(() => w?.close());

const rows = async (q: string, a: unknown[]) => (await w.h.admin.query(q, a)).rows;
const consent = async (v: string, planId: string) => {
  const t = await w.as(w.DOC, (db) => consentText(db, v, planId));
  await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
};
const sign = (examId: string) => w.as(w.DOC, (db) => signRecord(db, key(), examId, STEP));
/** The first visit: a plan of one line, signed, with its consent. */
const first = async (qty: number, version = w.laserV, dose?: { dose_micro: number; dose_unit: "ml" }) => {
  const pid = await w.patient(w.A, w.A.b1, "Pasien Hitung");
  const v = await w.visit(pid, w.A.b1);
  const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), v));
  const { planId } = await w.as(w.DOC, (db) => createPlan(db, key(), examId, "Program", "Kondisi uji"));
  const { itemId: line } = await w.as(w.DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: version, qty, ...dose }));
  await sign(examId);
  await consent(v, planId);
  return { pid, v, line, planId };
};
const next = async (pid: string) => {
  const v = await w.visit(pid, w.A.b1);
  await sign((await w.as(w.DOC, (db) => openExam(db, key(), v))).examId);
  return v;
};
const pay = async (s: { pid: string; line: string }, v: string, n: number, item = w.laser) => {
  await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: s.line, quantity: String(n) }] }));
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId: v, patientId: s.pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: n }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: n * PRICE, cashTendered: n * PRICE }]));
  return (await rows(`select id from invoice_lines where invoice_id = $1`, [invoiceId]))[0].id as string;
};
/** A second line of the laser in the same plan, signed for; and both lines chosen and paid on the first visit. */
const second = async (s: { v: string; planId: string }, qty: number) => {
  const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), s.v, { kind: "addition", planId: s.planId, catalogVersionId: w.laserV, stage: 2, qty, reason: "Area kedua" }));
  const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
  if (d.state !== "approved") throw new Error("not approved");
  await consent(s.v, s.planId);
  return d.item_id as string;
};
const payBoth = async (s: { pid: string; v: string; line: string }, other: string, a: number, b: number) => {
  await w.as(w.BC, (db) => confirmSelection(db, key(), s.v, { items: [{ planItemId: s.line, quantity: String(a) }, { planItemId: other, quantity: String(b) }] }));
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId: s.v, patientId: s.pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.laser, quantity: a + b }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: (a + b) * PRICE, cashTendered: (a + b) * PRICE }]));
};
const start = (v: string, line: string) => w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: line, performerId: w.DOC.staffId, identityConfirmed: true }));
const finish = async (executionId: string, outcome: "completed" | "clinic_stop" = "completed") => {
  await w.as(w.DOC, (db) => finishTreatment(db, key(), executionId, { outcome, reason: outcome === "completed" ? null : "Alat rusak" }));
  return executionId;
};
const give = async (v: string, line: string) => finish((await start(v, line)).executionId);
const close = (v: string) => why(w.as(w.FO, (db) => closeVisit(db, key(), v)));
const state = async (v: string, line: string) => { const s = (await rows(`select plan_item_states($1, $2) -> $3 s`, [w.A.tenantId, v, line]))[0].s; return [s.done, s.paid, s.chosen, s.rest]; };
const units = async (id: string) => (await rows(`select units from treatment_executions where id = $1`, [id]))[0].units;
const room = async (v: string, line: string) => (await w.as(w.DOC, (db) => getTreatment(db, v))).items.find((x) => x.plan_item_id === line);
const drain = async () => {
  for (let i = 0; i < 40; i++) {
    const [x] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "tg", limit: 200, leaseSeconds: 5 });
    if (x.done + x.skipped + x.failed === 0) return;
  }
};
/** What the journal, K2 and the commission say one treatment earned. */
const earned = async (id: string, line: string) => {
  await drain();
  const [j] = await rows(`select coalesce(sum(l.credit - l.debit), 0)::int v from journal_lines l join journal_entries e on e.id = l.entry_id join ledger_accounts a on a.id = l.account_id where e.source_id = $1 and a.key = 'revenue_treatment'`, [id]);
  const [k] = await rows(`select coalesce(sum(amount), 0)::int v from kpi_k2_facts($1) where source_id = $2`, [w.A.tenantId, id]);
  const [c] = await rows(`select qty::int v from commission_line_executions($1, $2) where execution_id = $3`, [w.A.tenantId, line, id]);
  return [j.v, k.v, c.v];
};
const held = async (line: string) => (await rows(`select coalesce(sum(amount), 0)::int v from subledger_movements($1) where ledger = 'paid_not_delivered' and object_id = $2`, [w.A.tenantId, line]))[0].v;
const noDifference = async () => { await drain(); expect((await w.as(w.FIN, (db) => readRecon(db, { from: dayAt(0), to: dayAt(0, "Asia/Jayapura") }))).items).toEqual([]); };

describe("a course: one time per visit", () => {
  it("three chosen and paid on the first visit: given on three visits, each earns one, and not a fourth", async () => {
    const s = await first(3);
    const bill = await pay(s, s.v, 3);
    let v = s.v;
    for (const n of [1, 2, 3]) {
      if (n > 1) v = await next(s.pid);
      expect(await room(v, s.line)).toMatchObject({ qty: 3, today: 1, blockers: [] });
      const e = await give(v, s.line);
      expect([await units(e), await state(v, s.line), await earned(e, bill), await held(bill)]).toEqual([1, [n, 3 - n, 0, 0], [PRICE, PRICE, 1], (3 - n) * PRICE]);
      expect(await close(v)).toBe("ok");
    }
    expect(await why(start(await next(s.pid), s.line))).toBe(REFUSED);
    await noDifference();
  });

  it("one of three paid at each visit: each treatment earns what was paid for it, not the three of the plan", async () => {
    const s = await first(3);
    let v = s.v;
    for (const n of [1, 2]) {
      if (n > 1) v = await next(s.pid);
      const bill = await pay(s, v, 1);
      const e = await give(v, s.line);
      expect([await earned(e, bill), await held(bill), await state(v, s.line)]).toEqual([[PRICE, PRICE, 1], 0, [n, 0, 0, 3 - n]]);
      expect(await close(v)).toBe("ok");
    }
    expect(await why(start(await next(s.pid), s.line))).toBe(REFUSED);
    await noDifference();
  });

  it("the first of three paid is stopped by the clinic and goes to the balance: one price, and the other two are still given", async () => {
    const s = await first(3);
    const bill = await pay(s, s.v, 3);
    const e = await finish((await start(s.v, s.line)).executionId, "clinic_stop");
    expect((await w.as(w.FO, (db) => interruptedToBalance(db, key(), e))).amount).toBe(PRICE);
    expect(await held(bill)).toBe(2 * PRICE);
    for (const n of [1, 2]) {
      const v = await next(s.pid);
      expect(await earned(await give(v, s.line), bill)).toEqual([PRICE, PRICE, 1]);
      expect((await state(v, s.line))[0]).toBe(n);
    }
    expect(await why(start(await next(s.pid), s.line))).toBe(REFUSED);
    await noDifference();
  });

  it("one of three paid and stopped by the clinic: its price goes to the balance", async () => {
    const s = await first(3);
    await pay(s, s.v, 1);
    const e = await finish((await start(s.v, s.line)).executionId, "clinic_stop");
    expect((await w.as(w.FO, (db) => interruptedToBalance(db, key(), e))).amount).toBe(PRICE);
  });

  // the treatment and its entry stand one day back, as those of yesterday do
  const back = async (e: string) => {
    const c = w.h.admin;
    await c.query("begin");
    try {
      await c.query("alter table treatment_executions disable trigger treatment_executions_guard");
      await c.query("alter table journal_entries disable trigger journal_entries_append_only");
      await c.query("update treatment_executions set started_at = started_at - interval '1 day', finished_at = finished_at - interval '1 day' where id = $1", [e]);
      await c.query("update journal_entries set business_date = business_date - 1 where tenant_id = $1 and source_id = $2", [w.A.tenantId, e]);
      await c.query("set constraints all immediate");
      await c.query("alter table treatment_executions enable always trigger treatment_executions_guard");
      await c.query("alter table journal_entries enable always trigger journal_entries_append_only");
      await c.query("commit");
    } catch (x) { await c.query("rollback"); throw x; }
  };
  // [day from today, amount] of K2 and of the journal
  const today = `(now() at time zone 'Asia/Jakarta')::date`;
  const perDay = async (e: string) => [
    (await rows(`select day - ${today} d, sum(amount)::int n from kpi_k2_facts($1) where source_id = $2 group by 1 having sum(amount) <> 0 order by 1`, [w.A.tenantId, e])).map((x) => [x.d, x.n]),
    (await rows(`select j.business_date - ${today} d, sum(l.credit - l.debit)::int n from journal_entries j left join journal_entries o on o.id = j.reverses_entry_id join journal_lines l on l.entry_id = j.id
      join ledger_accounts a on a.id = l.account_id where j.tenant_id = $1 and coalesce(o.source_id, j.source_id) = $2 and a.key like 'revenue%' group by 1 having sum(l.credit - l.debit) <> 0 order by 1`, [w.A.tenantId, e])).map((x) => [x.d, x.n])];
  const invoiceOf = async (line: string) => (await rows(`select invoice_id from invoice_lines where id = $1`, [line]))[0].invoice_id as string;
  const cancelPaid = async (invoice: string) => {
    const [{ id }] = await rows(`select id from receipts where invoice_id = $1`, [invoice]);
    return w.as(w.FO, (db) => cancelPayment(db, key(), id, "Masuk ke tagihan yang salah"));
  };
  const voidBill = async (invoice: string) => {
    await w.as(w.FO, (db) => requestVoid(db, key(), invoice, "Salah tagih"));
    const [{ id }] = await rows(`select id from approvals where type = 'invoice_void' and subject_id = $1 and state = 'pending'`, [invoice]);
    await w.as(w.OWN, (db) => decideApproval(db, id, true));
    await drain();
  };
  const daysAgree = async () => { for (const day of [-1, 0]) expect((await w.as(w.FIN, (db) => readRecon(db, { from: dayAt(day), to: dayAt(day) }))).items).toEqual([]); };

  it.each([1, 3])("%i of three paid, one given: the bill cannot be voided; one that was voided on a later day keeps one price on the work day and takes back the same on its own, in K2 and in the journal", async (paid) => {
    const s = await first(3);
    const invoice = await invoiceOf(await pay(s, s.v, paid));
    const e = await give(s.v, s.line);
    await drain();
    await back(e);
    expect(await perDay(e)).toEqual([[[-1, PRICE]], [[-1, PRICE]]]);
    // the two guards of the app: a paid bill is not voided, and the payment of a started treatment is not cancelled
    expect(await why(w.as(w.FO, (db) => requestVoid(db, key(), invoice, "Salah tagih")))).toBe("ERR_VERSION_CONFLICT:invoice_paid");
    expect(await why(cancelPaid(invoice))).toBe("ERR_VERSION_CONFLICT:treatment_started");
    // the state behind them, with only the second one off for the ask and the approval: the books must hold it all the same
    const guard = (await rows(`select pg_get_functiondef('payment_cancel_blocker(uuid, uuid)'::regprocedure) d`, []))[0].d as string;
    await w.h.admin.query(`create or replace function public.payment_cancel_blocker(p_tenant uuid, p_receipt uuid) returns text language sql stable set search_path = pg_catalog, pg_temp as 'select null::text'`);
    try {
      const { cancellationId } = await cancelPaid(invoice);
      const [{ a }] = await rows(`select approval_id a from payment_cancellations where id = $1`, [cancellationId]);
      await w.as(w.OWN, (db) => decideApproval(db, a, true));
    } finally { await w.h.admin.query(guard); }
    await voidBill(invoice);
    expect(await perDay(e)).toEqual([[[-1, PRICE], [0, -PRICE]], [[-1, PRICE], [0, -PRICE]]]);
    await daysAgree();
  });

  it("a visit has one bill of its services: a second one, which could be voided later, is refused before and after the treatment", async () => {
    const s = await first(3);
    await pay(s, s.v, 1);
    const again = async () => why(w.as(w.FO, async (db) => {
      const { invoiceId } = await openKasirInvoice(db, key(), { visitId: s.v, patientId: s.pid });
      return issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.laser, quantity: 1 }]);
    }));
    expect(await again()).toBe("ERR_VERSION_CONFLICT:visit_already_invoiced");
    await give(s.v, s.line);
    expect(await again()).toBe("ERR_VERSION_CONFLICT:visit_already_invoiced");
  });

  it("three paid and the first one under way: it keeps one price; the other two can go back, not all three", async () => {
    const s = await first(3);
    const bill = await pay(s, s.v, 3);
    const { executionId } = await start(s.v, s.line);
    expect(Number((await rows(`select line_group_busy($1, $2) n`, [w.A.tenantId, bill]))[0].n)).toBe(1);
    const back = (amount: number) => w.as(w.OWN, (db) => requestRefund(db, key(), bill, { amount, reason: "Pasien batal" }));
    expect(await why(back(3 * PRICE))).toMatch(/^ERR_/);
    expect((await back(2 * PRICE)).state).toBe("paid");
    await finish(executionId);
    expect([await earned(executionId, bill), await held(bill)]).toEqual([[PRICE, PRICE, 1], 0]);
    expect(await why(start(await next(s.pid), s.line))).toMatch(/^ERR_START_BLOCKED/);
    await noDifference();
  });

  it("two of three paid, the third is bought on the last visit; the paid ones go first", async () => {
    const s = await first(3);
    await pay(s, s.v, 2);
    await give(s.v, s.line);
    const v2 = await next(s.pid);
    expect(await state(v2, s.line)).toEqual([1, 1, 0, 1]);
    await give(v2, s.line);
    const v3 = await next(s.pid);
    expect(await why(start(v3, s.line))).toBe(REFUSED);
    await pay(s, v3, 1);
    await give(v3, s.line);
    expect(await state(v3, s.line)).toEqual([3, 0, 0, 0]);
    await noDifference();
  });

  it("the number written at the start never changes", async () => {
    const s = await first(3);
    await pay(s, s.v, 3);
    const e = await give(s.v, s.line);
    expect(await why(w.h.admin.query(`update treatment_executions set units = 3 where id = $1`, [e]))).toMatch(/42501/);
  });

  // the outside review of 0641
  it("a treatment stopped with its price on the balance takes no time of the line: bought again, all three are given, and not a fourth", async () => {
    const s = await first(3);
    await pay(s, s.v, 1);
    const e = await finish((await start(s.v, s.line)).executionId, "clinic_stop");
    await w.as(w.FO, (db) => interruptedToBalance(db, key(), e));
    let v = await next(s.pid);
    expect(await why(start(v, s.line))).toBe(REFUSED); // its unit went to the balance
    await pay(s, v, 1);
    await give(v, s.line);
    v = await next(s.pid);
    const bill = await pay(s, v, 2);
    await give(v, s.line);
    v = await next(s.pid);
    expect(await state(v, s.line)).toEqual([2, 1, 0, 0]);
    expect(await earned(await give(v, s.line), bill)).toEqual([PRICE, PRICE, 1]);
    expect([await held(bill), await state(v, s.line)]).toEqual([0, [3, 0, 0, 0]]);
    expect(await why(start(await next(s.pid), s.line))).toBe(REFUSED);
    await noDifference();
  });

  it("a stopped treatment, its price on the balance, does not take the unit of the other line of the service on a later visit", async () => {
    const s = await first(1);
    const other = await second(s, 1);
    await payBoth(s, other, 1, 1);
    const e = await finish((await start(s.v, s.line)).executionId, "clinic_stop");
    await w.as(w.FO, (db) => interruptedToBalance(db, key(), e));
    const v = await next(s.pid);
    expect(await why(start(v, other))).toBe("ok");
    expect(await why(start(v, s.line))).toBe(REFUSED);
  });

  it("three paid, one given, the line changed by the doctor: the two others are given on the new one, and not a third", async () => {
    const s = await first(3);
    await pay(s, s.v, 3);
    await give(s.v, s.line);
    await close(s.v);
    let v = await next(s.pid);
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "plan_change", planId: s.planId, catalogVersionId: w.laserV, stage: 2, qty: 3, targetItemId: s.line, reason: "Diubah dokter" }));
    const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    await consent(v, s.planId);
    for (const n of [2, 3]) {
      if (n > 2) v = await next(s.pid);
      expect(await units(await give(v, d.item_id))).toBe(1);
    }
    expect(await why(start(await next(s.pid), d.item_id))).toBe(REFUSED);
    await noDifference();
  });

  it("two lines of three of one service, six paid on one visit: all six are given, two a visit, and not a seventh", async () => {
    const s = await first(3);
    const other = await second(s, 3);
    await payBoth(s, other, 3, 3);
    let v = s.v;
    for (const n of [1, 2, 3]) {
      if (n > 1) v = await next(s.pid);
      await give(v, s.line);
      await give(v, other);
    }
    v = await next(s.pid);
    expect([await why(start(v, s.line)), await why(start(v, other))]).toEqual([REFUSED, REFUSED]);
    await noDifference();
  });
});

describe("sold by the amount, or asked for today", () => {
  it("three of a filler go in at one visit; with a dose on the line the number is times", async () => {
    const s = await first(3, filler.versionId);
    const bill = await pay(s, s.v, 3, filler.itemId);
    expect(await room(s.v, s.line)).toMatchObject({ today: 3 });
    const e = await give(s.v, s.line);
    expect([await units(e), await state(s.v, s.line), await earned(e, bill)]).toEqual([3, [3, 0, 0, 0], [3 * PRICE, 3 * PRICE, 3]]);
    const d = await first(3, filler.versionId, { dose_micro: 1_000_000, dose_unit: "ml" });
    await pay(d, d.v, 3, filler.itemId);
    expect(await units(await give(d.v, d.line))).toBe(1);
    await noDifference();
  });

  it("a service saved without a category counts as a course, and is not started before it has one", async () => {
    const plain = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "TG-POLOS" }, {
      name: "Layanan Tanpa Kategori", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: PRICE, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan",
    } as never, "Layanan baru"));
    if (plain.approvalId) await w.as(w.FH, (db) => decideApproval(db, plain.approvalId!, true));
    const s = await first(3, plain.versionId);
    await pay(s, s.v, 3, plain.itemId);
    expect(await room(s.v, s.line)).toMatchObject({ qty: 3, today: 1 });
    // nobody may perform it before it has a category
    expect(await why(start(s.v, s.line))).toBe("ERR_START_BLOCKED:not_eligible");
    expect(await why(w.as(w.OWN, (db) => publish(db, { kind: "service", code: "TG-POLOS2" }, { name: "Tanpa Kategori", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: PRICE, prep_min: 10, treatment_min: 30,
      buffer_min: 10, eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru")))).toBe("ERR_INVALID_INPUT:category_required");
  });

  it("a choice of none is refused: by the command, and by the table behind it", async () => {
    const s = await first(3, filler.versionId);
    expect(await why(w.as(w.BC, (db) => confirmSelection(db, key(), s.v, { items: [{ planItemId: s.line, quantity: "0" }] })))).toMatch(/^ERR_INVALID_INPUT/);
    await pay(s, s.v, 1, filler.itemId);
    expect(await why(w.h.admin.query(`update selection_items set quantity = 0 where plan_item_id = $1`, [s.line]))).toMatch(/selection_items_check|42501/);
    expect((await rows(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'selection_items_check'`, []))[0].d).toMatch(/quantity >= 0\.0001/);
  });

  it("a line of one time, of which the patient chose and paid two: both go in at that visit and both are earned", async () => {
    const s = await first(1);
    const bill = await pay(s, s.v, 2);
    const e = await give(s.v, s.line);
    expect([await units(e), await earned(e, bill), await held(bill)]).toEqual([2, [2 * PRICE, 2 * PRICE, 2], 0]);
    await noDifference();
  });

  it("an addition of three, asked for during the visit, is given whole", async () => {
    const s = await first(1);
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), s.v, { kind: "addition", planId: s.planId, catalogVersionId: w.facialV, stage: 1, qty: 3, reason: "Tiga area hari ini" }));
    const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    expect(await room(s.v, d.item_id)).toMatchObject({ qty: 3, today: 3 });
  });
});

// the closing review of 0641: what was bought on an earlier visit and is still to be given
describe("sold by the amount and paid on an earlier visit", () => {
  const fill = (qty: number) => first(qty, filler.versionId);
  const buy = (s: { pid: string; line: string }, v: string, n: number) => pay(s, v, n, filler.itemId);
  const moved = async (v: string, line: string) => { const e = await finish((await start(v, line)).executionId, "clinic_stop"); await w.as(w.FO, (db) => interruptedToBalance(db, key(), e)); };
  const changed = async (s: { v: string; planId: string; line: string }, v: string, qty: number) => {
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "plan_change", planId: s.planId, catalogVersionId: filler.versionId, stage: 2, qty, targetItemId: s.line, reason: "Diubah dokter" }));
    const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    await consent(v, s.planId);
    return d.item_id as string;
  };
  // the newest choice by its number is the wrong one: the numbers of the rows are random, so both orders are made
  const order = async (line: string, high: string) => {
    const c = w.h.admin;
    await c.query("begin");
    try {
      await c.query("set local session_replication_role = replica");
      await c.query("alter table selection_items disable trigger user");
      await c.query(`update selection_items set id = overlay(id::text placing case when visit_id = $2 then 'f' else '0' end from 1 for 1)::uuid where plan_item_id = $1`, [line, high]);
      await c.query("commit");
    } catch (x) { await c.query("rollback"); throw x; }
  };
  const gives = async (v: string, line: string, n: number) => {
    expect(await room(v, line)).toMatchObject({ today: n, blockers: [] });
    expect(await units(await give(v, line))).toBe(n);
  };

  it.each(["given", "stopped"])("1 bought and waiting, 2 bought later and %s: the one that waits is given", async (how) => {
    const s = await fill(3);
    await buy(s, s.v, 1);
    const v2 = await next(s.pid);
    await buy(s, v2, 2);
    if (how === "given") await give(v2, s.line); else await moved(v2, s.line);
    await order(s.line, v2);
    await gives(await next(s.pid), s.line, 1);
    expect(await why(start(await next(s.pid), s.line))).toBe(REFUSED);
    await noDifference();
  });

  it.each(["given", "stopped"])("2 bought and %s, 1 bought later and waiting: it is given", async (how) => {
    const s = await fill(3);
    await buy(s, s.v, 2);
    if (how === "given") await give(s.v, s.line); else await moved(s.v, s.line);
    await buy(s, await next(s.pid), 1);
    await order(s.line, s.v);
    await gives(await next(s.pid), s.line, 1);
    expect(await why(start(await next(s.pid), s.line))).toBe(REFUSED);
    await noDifference();
  });

  it("bought on two visits, none given: each bill is given on a visit of its own, all of it", async () => {
    const s = await fill(3);
    await buy(s, s.v, 1);
    await buy(s, await next(s.pid), 2);
    await gives(await next(s.pid), s.line, 1);
    await gives(await next(s.pid), s.line, 2);
    expect(await why(start(await next(s.pid), s.line))).toBe(REFUSED);
    await noDifference();
  });

  it("the doctor changes the line after 2 of 3 were bought: the 2 are given on the new line, on that visit or a later one", async () => {
    for (const later of [true, false]) {
      const s = await fill(3);
      await buy(s, s.v, 2);
      const v = later ? await next(s.pid) : s.v;
      const line = await changed(s, v, 3);
      await gives(v, line, 2);
      expect(await why(start(await next(s.pid), line))).toBe(REFUSED);
    }
    await noDifference();
  });

  it("3 bought and the line changed to 2: the new line gives 2, and the third stays the patient's", async () => {
    const s = await fill(3);
    const bill = await buy(s, s.v, 3);
    const v = await next(s.pid);
    const line = await changed(s, v, 2);
    await gives(v, line, 2);
    expect(await held(bill)).toBe(PRICE);
    expect((await w.as(w.OWN, (db) => requestRefund(db, key(), bill, { amount: PRICE, reason: "Tidak jadi" }))).state).toBe("paid");
    await noDifference();
  });

  it("3 bought, 1 paid back: the 2 that are left are given on a later visit", async () => {
    const s = await fill(3);
    const bill = await buy(s, s.v, 3);
    await w.as(w.OWN, (db) => requestRefund(db, key(), bill, { amount: PRICE, reason: "Tidak jadi" }));
    await gives(await next(s.pid), s.line, 2);
    await noDifference();
  });

  // the fourth look (0641-4): a choice that does not stand any more, and a choice of today of which a part was paid back
  const withdrawn = async (v: string, line: string, n: number) => {
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: line, quantity: String(n), again: true }] }));
    await w.as(w.BC, async (db) => withdrawItem(db, key(), v, (await rows(`select id from selection_items where visit_id = $1 and plan_item_id = $2 order by id desc limit 1`, [v, line]))[0].id));
  };

  it("1 bought and waiting, then 2 chosen on the next visit and withdrawn: the one that waits is given there", async () => {
    const s = await fill(3);
    await buy(s, s.v, 1);
    const v = await next(s.pid);
    await withdrawn(v, s.line, 2);
    await gives(v, s.line, 1);
    await noDifference();
  });

  it("a choice that was withdrawn does not name the bill: the line is given from the bill it was bought on", async () => {
    const s = await fill(3);
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), s.v, { kind: "addition", planId: s.planId, catalogVersionId: filler.versionId, stage: 2, qty: 1, reason: "Area kedua" }));
    const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    await consent(s.v, s.planId);
    // the first visit: the other line is bought, this one chosen and withdrawn; the second visit: this one is bought, 2 of it
    await w.as(w.BC, (db) => confirmSelection(db, key(), s.v, { items: [{ planItemId: s.line, quantity: "2" }, { planItemId: d.item_id as string, quantity: "1" }] }));
    await w.as(w.BC, async (db) => withdrawItem(db, key(), s.v, (await rows(`select id from selection_items where visit_id = $1 and plan_item_id = $2`, [s.v, s.line]))[0].id));
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId: s.v, patientId: s.pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: filler.itemId, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: PRICE, cashTendered: PRICE }]));
    const v2 = await next(s.pid);
    await buy(s, v2, 2);
    const v3 = await next(s.pid);
    await gives(v3, s.line, 2);
    expect((await rows(`select bill_visit_id from treatment_executions where visit_id = $1`, [v3]))[0].bill_visit_id).toBe(v2);
    await gives(await next(s.pid), d.item_id as string, 1);
    await noDifference();
  });

  it.each([[1, true], [2, true], [1, false]])("3 chosen and paid, %i asked back (paid out: %s): the others are given on that visit", async (n, out) => {
    const s = await fill(3);
    const bill = await buy(s, s.v, 3);
    await w.as(out ? w.OWN : w.FO, (db) => requestRefund(db, key(), bill, { amount: n * PRICE, reason: "Tidak jadi", ...(out ? {} : { destination: "cash" as const }) }));
    await gives(s.v, s.line, 3 - n);
    expect(await held(bill)).toBe(out ? 0 : n * PRICE);
    await noDifference();
  });

  it("3 chosen and all paid back, or a bill of today that waits for its money: refused; 2 chosen without a bill and 1 waiting from before: that one", async () => {
    const s = await fill(3);
    const bill = await buy(s, s.v, 3);
    await w.as(w.OWN, (db) => requestRefund(db, key(), bill, { amount: 3 * PRICE, reason: "Tidak jadi" }));
    expect(await why(start(s.v, s.line))).toBe("ERR_START_BLOCKED:refunded");
    const t = await fill(3);
    await buy(t, t.v, 1);
    const v = await next(t.pid);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: t.line, quantity: "2" }] }));
    await gives(v, t.line, 1);
    expect((await rows(`select bill_visit_id b from treatment_executions where visit_id = $1`, [v]))[0].b).toBe(t.v);
    const u = await fill(3);
    await buy(u, u.v, 1);
    const v2 = await next(u.pid);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v2, { items: [{ planItemId: u.line, quantity: "2" }] }));
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId: v2, patientId: u.pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: filler.itemId, quantity: 2 }]));
    expect(await why(start(v2, u.line))).toBe(REFUSED);
  });

  // the fifth look (0641-5): one start takes no more than one bill still pays, a choice of today too
  const lentBy = async (v: string) => (await rows(`select coalesce(bill_visit_id, visit_id) b, units from treatment_executions where visit_id = $1`, [v]))[0];
  it("1 waits from before, 2 chosen and paid today, 1 of them paid back: one is given on each bill, and nothing can be paid back after it", async () => {
    const s = await fill(3);
    const first = await buy(s, s.v, 1);
    const v = await next(s.pid);
    const bill = await buy(s, v, 2);
    await w.as(w.OWN, (db) => requestRefund(db, key(), bill, { amount: PRICE, reason: "Tidak jadi" }));
    await gives(v, s.line, 1);
    expect([await lentBy(v), await held(bill), await held(first)]).toEqual([{ b: v, units: 1 }, 0, PRICE]);
    const v3 = await next(s.pid);
    await gives(v3, s.line, 1);
    expect([await lentBy(v3), await held(first)]).toEqual([{ b: s.v, units: 1 }, 0]);
    expect(await why(start(await next(s.pid), s.line))).toBe(REFUSED);
    await noDifference();
  });

  it("three bills of 1, 2 chosen on the third visit: one is given on each of three visits, each on its bill", async () => {
    const s = await fill(3);
    await buy(s, s.v, 1);
    const v1 = await next(s.pid);
    await buy(s, v1, 1);
    const v2 = await next(s.pid);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v2, { items: [{ planItemId: s.line, quantity: "2", again: true }] }));
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId: v2, patientId: s.pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: filler.itemId, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: PRICE, cashTendered: PRICE }]));
    const visits = [v2];
    await gives(v2, s.line, 1);
    for (let i = 0; i < 2; i++) { visits.push(await next(s.pid)); await gives(visits.at(-1)!, s.line, 1); }
    const bills = [];
    for (const v of visits) bills.push((await lentBy(v)).b);
    expect([bills[0], [...bills].sort()]).toEqual([v2, [s.v, v1, v2].sort()]);
    await noDifference();
  });

  it("2 bought on one visit and 1 on the next, where 2 are chosen: the bill that pays both gives them", async () => {
    const s = await fill(4);
    await buy(s, s.v, 2);
    const v = await next(s.pid);
    const bill = await buy(s, v, 2);
    await w.as(w.OWN, (db) => requestRefund(db, key(), bill, { amount: PRICE, reason: "Tidak jadi" }));
    await gives(v, s.line, 2);
    expect((await lentBy(v)).b).toBe(s.v);
    await gives(await next(s.pid), s.line, 1);
    await noDifference();
  });

  // what a free mark books is what the start gives (0641-5, 2 and 3)
  const freeAt = async (pid: string, v: string, line: string, b2 = false) => {
    const { taskId } = await w.as(b2 ? w.FO2 : w.FO, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan sintetis" }));
    return w.as(b2 ? { ...w.DOC, branch: w.A.b2 } : w.DOC, (db) => markFreeCare(db, key(), v, line, { complaintId: taskId }));
  };
  const booked = async (line: string) => (await rows(`select value::int v from visit_free_items where plan_item_id = $1 and withdrawn_at is null order by marked_at`, [line])).map((x) => x.v);

  it("a free line beside a paid unit of another line of the service: the value is that of the units the start gives", async () => {
    const s = await fill(3);
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), s.v, { kind: "addition", planId: s.planId, catalogVersionId: filler.versionId, stage: 2, qty: 1, reason: "Area kedua" }));
    const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    await consent(s.v, s.planId);
    await buy({ pid: s.pid, line: d.item_id as string }, s.v, 1);
    const v = await next(s.pid);
    await freeAt(s.pid, v, s.line);
    const e = await give(v, s.line);
    expect([await units(e), await booked(s.line)]).toEqual([3, [3 * PRICE]]);
    await noDifference();
  });

  it("two of three chosen on two open visits and both marked free: 2 and 1, never 4", async () => {
    const s = await fill(3);
    const v2 = await w.visit(s.pid, w.A.b2);
    const two = { items: [{ planItemId: s.line, quantity: "2", again: true }] };
    await w.as(w.BC, (db) => confirmSelection(db, key(), s.v, two));
    const { examId } = await w.as({ ...w.DOC, branch: w.A.b2 }, (db) => openExam(db, key(), v2));
    await w.as({ ...w.DOC, branch: w.A.b2 }, (db) => signRecord(db, key(), examId, STEP));
    const bc2 = await w.person(w.A, "bc", w.A.b2);
    await w.as(bc2, (db) => confirmSelection(db, key(), v2, two));
    await freeAt(s.pid, s.v, s.line);
    await freeAt(s.pid, v2, s.line, true);
    expect(await booked(s.line)).toEqual([2 * PRICE, PRICE]);
    expect(await units(await give(s.v, s.line))).toBe(2);
    expect((await w.as({ ...w.DOC, branch: w.A.b2 }, (db) => getTreatment(db, v2))).items.find((x) => x.plan_item_id === s.line)).toMatchObject({ today: 1, blockers: [] });
  });

  it("a line of one time of which two were bought: both are given on a later visit", async () => {
    const s = await fill(1);
    await buy(s, s.v, 2);
    await gives(await next(s.pid), s.line, 2);
    await noDifference();
  });
});

// an addition is asked for one visit and has a bill line of its own; what is left of that line is what it gives
describe("an addition of three on its own bill line", () => {
  const added = async (kind: "filler" | "course", paid = true) => {
    const s = await first(1);
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), s.v, { kind: "addition", planId: s.planId, catalogVersionId: kind === "filler" ? filler.versionId : w.facialV, stage: 1, qty: 3, reason: "Tiga area hari ini" }));
    const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    await consent(s.v, s.planId);
    const price = kind === "filler" ? PRICE : 600_000;
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId: s.v, patientId: s.pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: kind === "filler" ? filler.itemId : w.facial, quantity: 3, planItemId: d.item_id }]));
    if (paid) await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 3 * price, cashTendered: 3 * price }]));
    const bill = (await rows(`select id from invoice_lines where invoice_id = $1`, [invoiceId]))[0].id as string;
    const back = (n: number, by = w.OWN, destination?: "cash") => w.as(by, (db) => requestRefund(db, key(), bill, { amount: n * price, reason: "Tidak jadi", ...(destination ? { destination } : {}) }));
    return { pid: s.pid, v: s.v, line: d.item_id as string, bill, price, back };
  };

  it.each([["filler", 0], ["filler", 1], ["filler", 2], ["course", 1], ["course", 2]] as const)("%s, %i of the three refunded: the others are given on that visit, and the journal, K2 and the commission follow them", async (kind, n) => {
    const a = await added(kind);
    if (n) expect((await a.back(n)).state).toBe("paid");
    expect(await room(a.v, a.line)).toMatchObject({ qty: 3, today: 3 - n, blockers: [] });
    const e = await give(a.v, a.line);
    expect([await units(e), await earned(e, a.bill), await held(a.bill)]).toEqual([3 - n, [(3 - n) * a.price, (3 - n) * a.price, 3 - n], 0]);
    await noDifference();
  });

  it("filler, one refunded and stopped by the clinic: the price of the other two goes to Saldo", async () => {
    const a = await added("filler");
    await a.back(1);
    const e = await finish((await start(a.v, a.line)).executionId, "clinic_stop");
    expect([(await w.as(w.FO, (db) => interruptedToBalance(db, key(), e))).amount, await held(a.bill)]).toEqual([2 * PRICE, 0]);
    await noDifference();
  });

  it.each([1, 2])("filler, %i refunded and given on a later visit", async (n) => {
    const a = await added("filler");
    await a.back(n);
    const v = await next(a.pid);
    expect(await room(v, a.line)).toMatchObject({ today: 3 - n, blockers: [] });
    const e = await give(v, a.line);
    expect([await units(e), await earned(e, a.bill), await held(a.bill)]).toEqual([3 - n, [(3 - n) * PRICE, (3 - n) * PRICE, 3 - n], 0]);
    expect(await why(start(await next(a.pid), a.line))).toMatch(/^ERR_START_BLOCKED/);
    await noDifference();
  });

  it.each([0, 1])("a course, %i refunded, not started that day: one a visit, each earns and pays commission for one", async (n) => {
    const a = await added("course");
    if (n) await a.back(n);
    for (let k = 1; k <= 3 - n; k++) {
      const e = await give(await next(a.pid), a.line);
      expect([k, await units(e), await earned(e, a.bill), await held(a.bill)]).toEqual([k, 1, [a.price, a.price, 1], (3 - n - k) * a.price]);
    }
    expect(await why(start(await next(a.pid), a.line))).toMatch(/^ERR_START_BLOCKED/);
    await noDifference();
  });

  it("all three refunded, or not paid yet: the start is refused, on that visit and on a later one", async () => {
    for (const all of [true, false]) {
      const a = await added("filler", all);
      if (all) await a.back(3);
      expect([all, (await room(a.v, a.line))?.blockers]).toEqual([all, [all ? "refunded" : "payment_unpaid"]]);
      expect(await why(start(a.v, a.line))).toMatch(/^ERR_START_BLOCKED/);
      expect(await why(start(await next(a.pid), a.line))).toMatch(/^ERR_START_BLOCKED/);
    }
  });

  const waits = async (a: Awaited<ReturnType<typeof added>>, n: number) => {
    const r = await a.back(n, w.FO, "cash") as unknown as { state: string; refund_id: string; approval_id: string };
    if (r.state !== "requested") throw new Error(`the refund did not wait: ${r.state}`);
    return async (yes: boolean) => {
      await w.as(w.OWN, (db) => decideApproval(db, r.approval_id, yes, "Pasien tetap melanjutkan"));
      if ((await rows(`select state from refunds where id = $1`, [r.refund_id]))[0].state === "approved") await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "cash"));
    };
  };

  it.each([false, true])("filler, a refund of one that waits: the other two are given meanwhile (on a later visit: %s)", async (later) => {
    const a = await added("filler");
    const decide = await waits(a, 1);
    const v = later ? await next(a.pid) : a.v;
    expect(await room(v, a.line)).toMatchObject({ today: 2, blockers: [] });
    const e = await give(v, a.line);
    expect([await units(e), await earned(e, a.bill), await held(a.bill)]).toEqual([2, [2 * PRICE, 2 * PRICE, 2], PRICE]);
    await decide(true);
    expect(await held(a.bill)).toBe(0);
    await noDifference();
  });

  it.each([true, false])("a course, a refund of one that waits: two later visits give one each and name the bill; the third waits for the decision (paid back: %s)", async (yes) => {
    const a = await added("course");
    const decide = await waits(a, 1);
    for (const k of [1, 2]) {
      const e = await give(await next(a.pid), a.line);
      expect((await rows(`select unit_item_id = $2 own, bill_visit_id = $3 bill from treatment_executions where id = $1`, [e, a.line, a.v]))[0]).toEqual({ own: true, bill: true });
      expect([k, await earned(e, a.bill), await held(a.bill)]).toEqual([k, [a.price, a.price, 1], (3 - k) * a.price]);
    }
    const v = await next(a.pid);
    expect((await room(v, a.line))?.blockers).toEqual(["refund_pending"]);
    expect(await why(start(v, a.line))).toMatch(/^ERR_START_BLOCKED/);
    await decide(yes);
    if (yes) expect(await why(start(v, a.line))).toMatch(/^ERR_START_BLOCKED/);
    else expect(await earned(await give(v, a.line), a.bill)).toEqual([a.price, a.price, 1]);
    expect(await held(a.bill)).toBe(0);
    await noDifference();
  });

  it.each(["filler", "course"] as const)("%s, a refund of all three waits: the start is refused as waiting for the refund, on that visit and on a later one", async (kind) => {
    const a = await added(kind);
    await waits(a, 3);
    for (const later of [false, true]) {
      const v = later ? await next(a.pid) : a.v;
      expect((await room(v, a.line))?.blockers).toEqual(["refund_pending"]);
      expect(await why(start(v, a.line))).toMatch(/^ERR_START_BLOCKED/);
    }
  });
});

describe("what the staff read", () => {
  it("the choice form starts with one time of a course and says so; a filler starts with all", async () => {
    const of = async (s: { v: string }) => (await w.as(w.BC, (db) => planOptions(db, s.v))).plans[0].items[0];
    const html = (item: object) => renderToStaticMarkup(createElement(ChoiceRow, { plan: "Program", note: "", ticked: true, item: item as never }));
    const [laser, fill, one] = [await of(await first(3)), await of(await first(3, filler.versionId)), await of(await first(1))];
    expect([laser, fill, one].map((x) => [x.once, offeredNow(x)])).toEqual([[true, 1], [undefined, 3], [undefined, 1]]);
    expect([html(laser), html(fill), html(one)].map((x) => x.includes("Dikerjakan 1 kali per kunjungan. Lebih dari 1 dibayar hari ini untuk kunjungan berikutnya."))).toEqual([true, false, false]);
  });
  it("the room names how many this visit gives", () => {
    const t = (qty: number, today?: number, kind = "service") => timesToday({ kind, qty, today });
    expect([t(3, 1), t(3, 3), t(1, 2), t(1, 1), t(3), t(3, 1, "product")]).toEqual(["Di kunjungan ini: 1 dari 3 kali tindakan.", "Di kunjungan ini: 3 kali tindakan sekaligus.", "Di kunjungan ini: 2 kali tindakan sekaligus.", null, null, null]);
  });
});
