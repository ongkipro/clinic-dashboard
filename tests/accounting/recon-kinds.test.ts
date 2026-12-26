// The two sides of /keuangan/rekon must name the same document with the same word (0637). An approved session correction is a fact of its own
// (package_session_reversed) and its journal entry must carry that name too: without it one correction read as two differences. The same for a
// bill voided after its payment was cancelled, and for the rupiah of VAT that a later payment gives to a session already counted.
// A posting that is missing or made twice must still be told. Real PostgreSQL, the real commands and posting consumer, synthetic data (MIG-2).
import { AsyncLocalStorage } from "node:async_hooks";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ledgerPostingConsumer, LEDGER_CONSUMER } from "../../src/modules/accounting/ledger/posting";
import type { Item } from "../../src/modules/accounting/recon/recon";
import { readRecon } from "../../src/modules/accounting/recon/report";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { releaseAddition } from "../../src/modules/cashier/additions/additions";
import { cancelPayment } from "../../src/modules/cashier/corrections/corrections";
import { chargeConsultationFee, exemptConsultationFee } from "../../src/modules/cashier/consultation/consultation";
import { issueKasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { publish } from "../../src/modules/catalog/catalog";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry";
import { cancelPackage, decideSubstitution, requestSubstitution, reserveSession, setPackageContents } from "../../src/modules/packages/packages";
import { answerReversal, decideReversal, requestReversal } from "../../src/modules/packages/reversal";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { changeSetting } from "../../src/modules/settings/settings";
import { setTaxProfile } from "../../src/modules/tax/tax";
import { markFreeCare } from "../../src/modules/treatment/free-care";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { runOutboxBatch } from "../../src/workers/outbox";
import { png } from "../support/png";
import { dayAt, key, type PackageWorld, packageWorld } from "../packages/package-world";

let w: PackageWorld;
let item: string;
beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("RKN", 5_000_000, [{ serviceItemId: w.facial, count: 5 }]);
}, 300_000);
afterAll(() => w?.close());

const drain = async () => {
  for (let i = 0; i < 30; i++) {
    const [x] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "rkn", limit: 200, leaseSeconds: 5 });
    if (x.done + x.skipped + x.failed === 0) break;
  }
};
// The days of the three branches (Jakarta to Jayapura) around now.
const span = () => ({ from: dayAt(0), to: dayAt(0, "Asia/Jayapura") });
const recon = (period: { from: string; to: string; branchId?: string } = span()) => w.as(w.FIN, (db) => readRecon(db, period));
const of = (items: Item[], id: string) => items.filter((i) => i.ref.id === id).map((i) => [i.kind, i.ref.kind, i.fact, i.ledger, i.difference]);
async function treated(fo = w.FO) {
  const pid = await w.patient(w.A, w.A.b1);
  const s = await w.sell(w.FO, pid, item, 5_000_000);
  return { ...s, ...(await w.perform(pid, s.pkg, fo)) };
}
async function correct(session: string, fo = w.FO) {
  const { reversalId } = await w.as(fo, (db) => requestReversal(db, key(), session, "Sesi tercatat pada pasien yang salah"));
  await w.as({ ...w.DOC, branch: fo.branch }, (db) => answerReversal(db, key(), reversalId, true, "Saya tidak merawat pasien ini", []));
  expect(await w.as(w.OWN, (db) => decideReversal(db, key(), reversalId, true, null))).toMatchObject({ state: "approved", amount: 1_000_000 });
  return reversalId;
}
// One transaction as the database owner: the balance check of an entry runs at COMMIT.
async function owned(fn: (c: pg.PoolClient) => Promise<unknown>) {
  const c = await w.owner.connect();
  try { await c.query("begin"); await fn(c); await c.query("commit"); }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}
const GUARDS = ["package_sessions package_sessions_guard", "vat_events vat_events_append_only", "journal_entries journal_entries_append_only", "journal_lines journal_lines_append_only"].map((g) => g.split(" "));
const unguarded = (fn: (c: pg.PoolClient) => Promise<unknown>) => owned(async (c) => {
  for (const [t, g] of GUARDS) await c.query(`alter table ${t} disable trigger ${g}`);
  await fn(c);
  await c.query("set constraints all immediate"); // no trigger event may wait when the guards come back
  for (const [t, g] of GUARDS) await c.query(`alter table ${t} enable always trigger ${g}`);
});
// A session, its VAT and its entry one day back, as a session of yesterday is.
const yesterday = (session: string) => unguarded(async (c) => {
  await c.query(`update vat_events set effective_at = effective_at - interval '1 day' where object_kind = 'session' and object_id = $1`, [session]);
  await c.query(`update package_sessions set redeemed_at = redeemed_at - interval '1 day' where id = $1`, [session]);
  await c.query(`update journal_entries set business_date = business_date - 1 where tenant_id = $1 and posting_key = $2`, [w.A.tenantId, `session_redeemed:${session}`]);
});
const eachDay = async (id: string) => {
  for (const [from, to] of [[-1, -1], [0, 0], [-1, 0]]) expect(of((await recon({ from: dayAt(from), to: dayAt(to) })).items, id), `${from}..${to}`).toEqual([]);
};
// The entry of a session or of its correction once more, under another key: a double posting.
const again = (postingKey: string) => owned((c) => c.query(
  `select ledger_post(e.tenant_id, 'auto', $2, e.event, e.source_kind, e.source_id, null, e.business_date,
     (select jsonb_agg(jl(a.key, l.branch_id, l.debit, l.credit)) from journal_lines l join ledger_accounts a on a.id = l.account_id where l.entry_id = e.id), null, null, null)
     from journal_entries e where e.tenant_id = $1 and e.posting_key = $3`, [w.A.tenantId, `twice:${key()}`, postingKey]));
// The event of one session marked as handled without an entry: a lost posting.
const lose = (type: string, session: string) => w.h.admin.query(
  `update event_receipts r set done_at = now() from domain_events e where e.id = r.event_id and r.consumer = $1 and e.type = $2 and e.payload ->> 'session_id' = $3`, [LEDGER_CONSUMER, type, session]);

describe("an approved session correction on Rekonsiliasi", () => {
  it("no difference: on its branch, at another branch, and with the value on the balance of a closed package", async () => {
    const a = await treated();
    const b = await treated(w.FO2);
    const c = await treated();
    await w.h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by, payment = 'done' where id = $1`, [c.visit]);
    await w.setEnd(c.pkg, `${dayAt(-1)} 12:00:00`);
    await runPackageExpiryScan(w.worker);
    await correct(a.sessionId);
    await correct(b.sessionId, w.FO2);
    await correct(c.sessionId);
    await drain();
    for (const branchId of [undefined, w.A.b1, w.A.b2]) {
      const r = await recon({ ...span(), branchId });
      expect(r.items, branchId ?? "all").toEqual([]);
      expect(r.verdict).toBe("bersih");
    }
  });

  it("corrected on a later day: each day is right alone, and both together", async () => {
    const s = await treated();
    await drain();
    await yesterday(s.sessionId);
    await correct(s.sessionId);
    await drain();
    await eachDay(s.sessionId);
  });

  it("not posted yet: it waits, and is no difference", async () => {
    const s = await treated();
    await drain();
    await correct(s.sessionId);
    const r = await recon();
    expect(of(r.items, s.sessionId)).toEqual([["queued", "package_session_reversed", -1_000_000, null, -1_000_000]]);
    expect(r.verdict).toBe("menunggu_posting");
    await drain();
    expect(of((await recon()).items, s.sessionId)).toEqual([]);
  });

  it("a lost posting is told, of the correction and of the session, also when both fall on one day", async () => {
    const s = await treated();
    await drain();
    await correct(s.sessionId);
    await lose("SessionReversed", s.sessionId);
    const r = await recon();
    expect(of(r.items, s.sessionId)).toEqual([["missing", "package_session_reversed", -1_000_000, null, -1_000_000]]);
    expect(r.verdict).toBe("ada_selisih");
    const t = await treated();
    await lose("SessionRedeemed", t.sessionId);
    expect(of((await recon()).items, t.sessionId)).toEqual([["missing", "package_session", 1_000_000, null, 1_000_000]]);
  });

  it("a double posting is told, of the correction and of the session; one of each does not hide the other", async () => {
    const s = await treated();
    const reversal = await correct(s.sessionId);
    await drain();
    expect((await w.h.admin.query(`select event, reverses_entry_id from journal_entries where posting_key = $1`, [`session_reversed:${reversal}`])).rows, "an entry of its own, not a mirror").toEqual([{ event: "SessionReversed", reverses_entry_id: null }]);
    await again(`session_reversed:${reversal}`);
    expect(of((await recon()).items, s.sessionId)).toEqual([["amount", "package_session_reversed", -1_000_000, -2_000_000, 1_000_000]]);
    await again(`session_redeemed:${s.sessionId}`);
    expect(of((await recon()).items, s.sessionId).sort()).toEqual([["amount", "package_session", 1_000_000, 2_000_000, -1_000_000], ["amount", "package_session_reversed", -1_000_000, -2_000_000, 1_000_000]]);
  });
});

describe("a bill voided after its payment was cancelled", () => {
  async function voided() {
    const pid = await w.patient(w.A, w.A.b1);
    const { invoiceId } = await w.sell(w.FO, pid, item, 5_000_000);
    const pay = (await w.h.admin.query(`select id, receipt_id from payments where invoice_id = $1`, [invoiceId])).rows[0] as { id: string; receipt_id: string };
    const c = await w.as(w.FO, (db) => cancelPayment(db, key(), pay.receipt_id, "Masuk ke tagihan yang salah"));
    const a = (await w.h.admin.query(`select approval_id a from payment_cancellations where id = $1`, [c.cancellationId])).rows[0].a as string;
    await w.as(w.MGR, (db) => decideApproval(db, a, true));
    await w.as(w.FO, (db) => requestVoid(db, key(), invoiceId, "Salah pasien"));
    const v = (await w.h.admin.query(`select id from approvals where type = 'invoice_void' and subject_id = $1`, [invoiceId])).rows[0].id as string;
    await w.as(w.OWN, (db) => decideApproval(db, v, true));
    await drain();
    const back = (await w.h.admin.query(`select id from payments where reverses_payment_id = $1`, [pay.id])).rows[0].id as string;
    return { pay: pay.id, back };
  }
  it("no difference; a void that took back only one of the two is one", async () => {
    const x = await voided();
    const r = await recon();
    expect([...of(r.items, x.pay), ...of(r.items, x.back)]).toEqual([]);
    // the mirror of the cancellation once more: the drawer has now one payment more than the clinic
    await owned((c) => c.query(
      `select ledger_post(e.tenant_id, 'auto', $2, e.event, e.source_kind, e.source_id, null, e.business_date,
         (select jsonb_agg(jl(a.key, l.branch_id, l.debit, l.credit)) from journal_lines l join ledger_accounts a on a.id = l.account_id where l.entry_id = e.id), null, null, null)
         from journal_entries e join payment_allocations p on p.id = e.source_id where e.tenant_id = $1 and e.kind = 'auto' and p.payment_id = $3`, [w.A.tenantId, `twice:${key()}`, x.pay]));
    expect(of((await recon()).items, x.pay)).toEqual([["amount", "payment", 5_000_000, 10_000_000, -5_000_000]]);
    // the void itself cannot mirror an entry twice
    await expect(owned((c) => c.query(`insert into journal_entries (tenant_id, kind, posting_key, event, source_kind, source_id, business_date, period, original_period, map_version, reverses_entry_id, memo)
      select tenant_id, kind, $2, event, source_kind, source_id, business_date, period, original_period, map_version, reverses_entry_id, memo from journal_entries where tenant_id = $1 and event = 'InvoiceVoided' and kind = 'reversal' limit 1`, [w.A.tenantId, `twice:${key()}`])))
      .rejects.toThrow("an entry is reversed once");
    // one mirror moved to another day: the two no longer cancel, and the day says so
    const y = await voided();
    await unguarded((c) => c.query(`update journal_entries e set business_date = e.business_date - 1 from journal_entries o join payment_allocations p on p.id = o.source_id
      where e.reverses_entry_id = o.id and p.payment_id = $1`, [y.back]));
    const z = (await recon({ from: dayAt(-1), to: dayAt(0) })).items;
    expect(of(z, y.pay)).toEqual([["amount", "payment", 5_000_000, 0, 5_000_000]]);
    expect(of(z, y.back)).toEqual([["placement", "payment", null, 5_000_000, -5_000_000]]);
  });
});

const k2 = async (id: string) => (await w.h.admin.query(`select source_kind k, dim, amount::int n from kpi_k2_facts($1) where source_id = $2`, [w.A.tenantId, id])).rows;
const booked = async (id: string) => Number((await w.h.admin.query(
  `select coalesce(sum(l.credit - l.debit), 0) n from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
    where e.tenant_id = $1 and e.source_id = $2 and a.key like 'revenue%'`, [w.A.tenantId, id])).rows[0].n);

describe("the day of each branch", () => {
  // half past midnight in Jayapura is 22:30 of the day before in Jakarta; half past eleven at night in Jakarta is the next day in the east
  it("a session just after midnight and just before it, WIB, WITA and WIT: in the window of its own day only, under its own branch only", async () => {
    for (const [branch, tz, fo] of [[w.A.b1, "Asia/Jakarta", w.FO], [w.A.b2, "Asia/Makassar", w.FO2], [w.A.b3, "Asia/Jayapura", w.FO]] as const) for (const at of ["00:00:30", "23:59:30"]) {
      const s = await treated(fo);
      await drain();
      const day = dayAt(-3, tz);
      await unguarded(async (c) => {
        await c.query(`update package_sessions set redeemed_branch_id = $2, redeemed_at = $3::timestamp at time zone $4 where id = $1`, [s.sessionId, branch, `${day} ${at}`, tz]);
        await c.query(`delete from journal_lines l using journal_entries e where e.id = l.entry_id and e.posting_key = 'session_redeemed:' || $1`, [s.sessionId]);
        await c.query(`delete from journal_entries where posting_key = 'session_redeemed:' || $1`, [s.sessionId]);
        await c.query(`select ledger_rule_session_redeemed($1, $2, null)`, [w.A.tenantId, s.sessionId]);
        await c.query("set constraints all immediate");
      });
      const facts = async (from: number, branchId?: string) => (await w.as(w.FIN, (db) => db.query(`select recon_report($1, $1, $2) r`, [dayAt(from - 3, tz), branchId ?? null]))).rows[0].r as { facts: { ref: { id: string } }[]; postings: { ref: { id: string } }[] };
      for (const n of [-1, 0, 1]) for (const b of [undefined, w.A.b1, w.A.b2, w.A.b3]) {
        const r = await facts(n, b); const want = n === 0 && (!b || b === branch) ? 1 : 0;
        expect([r.facts, r.postings].map((x) => x.filter((f) => f.ref.id === s.sessionId).length), `${tz} ${at} day ${n} ${b === branch ? "own branch" : b ? "another branch" : "all"}`).toEqual([want, want]);
      }
    }
  });
});

describe("a session swapped for another service (0639)", () => {
  // the first session of a paid package (1,000,000 each) given as `service`; a dearer one bills its difference first
  async function swapped(service: string, version: string, fo = w.FO, of5 = item) {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, of5, 5_000_000);
    const session = (await w.sessions(pkg))[0].id;
    const at = { ...w.FH, branch: fo.branch };
    const { substitutionId } = await w.as(fo, (db) => requestSubstitution(db, key(), session, service, "Kulit lebih sensitif"));
    const difference = (await w.as(at, (db) => decideSubstitution(db, key(), substitutionId, true, null))).difference!;
    const { v, items } = await w.visitWith(pid, fo.branch!, [version]);
    await w.as(fo, (db) => reserveSession(db, key(), pkg, v, service));
    const by = { ...w.DOC, branch: fo.branch };
    const start = () => w.as(by, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    if (difference > 0) {
      const { invoiceId } = await w.as(fo, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
      await w.as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: service, quantity: 1, substitutionId }]));
      await expect(start(), "the difference is paid before the treatment").rejects.toThrow();
      await w.as(fo, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: difference, cashTendered: difference }]));
    }
    await drain();
    const e = await start();
    await w.as(by, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    return { session, execution: e.executionId, difference };
  }

  it("dearer: the paid difference is finished work, on its branch and at another; K2, the journal and the reconciliation agree", async () => {
    for (const fo of [w.FO, w.FO2]) {
      const s = await swapped(w.laser, w.laserV, fo);
      expect(s.difference).toBe(200_000);
      expect(of((await recon()).items, s.execution)).toEqual([["queued", "treatment_execution", 200_000, null, 200_000]]);
      await drain();
      expect(await k2(s.execution)).toEqual([{ k: "treatment_execution", dim: "session", n: 200_000 }]);
      expect(await k2(s.session)).toEqual([{ k: "package_session", dim: "session", n: 1_000_000 }]);
      expect([await booked(s.execution), await booked(s.session)]).toEqual([200_000, 1_000_000]);
      const items = (await recon({ ...span(), branchId: fo.branch })).items;
      expect([...of(items, s.execution), ...of(items, s.session)]).toEqual([]);
      const kpi = async (id: string) => (await w.as(w.OWN, (db) => db.query(`select dashboard_kpi('k2', $1, $2, $3, true) r`, [span().from, span().to, fo.branch]))).rows[0].r.rows.filter((x: { source_id: string }) => x.source_id === id).map((x: { amount: number }) => x.amount);
      expect([await kpi(s.execution), await kpi(s.session)]).toEqual([[200_000], [1_000_000]]);
      // a correction cannot take only the session back while its difference stands on a bill
      await expect(w.as(fo, (db) => requestReversal(db, key(), s.session, "Sesi tercatat pada pasien yang salah"))).rejects.toMatchObject({ reason: "difference" });
    }
  });

  it("a lost posting of the difference is told", async () => {
    const s = await swapped(w.laser, w.laserV);
    await w.h.admin.query(`update event_receipts r set done_at = now() from domain_events e where e.id = r.event_id and r.consumer = $1 and e.type = 'TreatmentFinished' and e.payload ->> 'execution_id' = $2`, [LEDGER_CONSUMER, s.execution]);
    await drain();
    expect(of((await recon()).items, s.execution)).toEqual([["missing", "treatment_execution", 200_000, null, 200_000]]);
  });

  it("cheaper: the session counts for what is left of it, and its correction takes the same back", async () => {
    const s = await swapped(w.facial, w.facialV, w.FO, await w.packageItem("RKN-LAS", 5_000_000, [{ serviceItemId: w.laser, count: 5 }]));
    expect(s.difference).toBe(-400_000);
    await drain();
    expect([await k2(s.execution), (await k2(s.session)).map((x) => x.n), await booked(s.session)]).toEqual([[], [600_000], 600_000]);
    const { reversalId } = await w.as(w.FO, (db) => requestReversal(db, key(), s.session, "Sesi tercatat pada pasien yang salah"));
    await w.as(w.DOC, (db) => answerReversal(db, key(), reversalId, true, "Saya tidak merawat pasien ini", []));
    await w.as(w.OWN, (db) => decideReversal(db, key(), reversalId, true, null));
    await drain();
    expect((await k2(s.session)).map((x) => x.n).sort()).toEqual([-600_000, 600_000]);
    const items = (await recon()).items;
    expect([...of(items, s.execution), ...of(items, s.session)]).toEqual([]);
  });

  it("commission reads none of this", async () => {
    expect((await w.h.admin.query(`select proname from pg_proc where prosrc ~ '(kpi_k2_facts|subledger_performance)' and proname ~ 'commission'`)).rows).toEqual([]);
  });
});

describe("a consultation fee charged while the visit is open (0639)", () => {
  async function consultation(code: string) {
    const c = await w.as(w.OWN, (db) => publish(db, { kind: "service", code }, { name: "Konsultasi", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 150_000, category: "consultation", prep_min: 5,
      treatment_min: 15, buffer_min: 5, indications: "Konsultasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "-", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Baru"));
    if (c.approvalId) await w.as(w.FH, (db) => decideApproval(db, c.approvalId!, true));
    return c;
  }
  async function charged(itemId: string) {
    const v = await w.visit(await w.patient(w.A, w.A.b1), w.A.b1);
    await w.as(w.DOC, (db) => openExam(db, key(), v));
    return { v, ...(await w.as(w.FO, (db) => chargeConsultationFee(db, key(), v, itemId))) };
  }
  it("its bill voided, on the same day and on a later one: both days are as the journal has them", async () => {
    const consult = await consultation("RKN-KOB");
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya konsultasi" }));
    for (const later of [false, true]) {
      const f = await charged(consult.itemId);
      await expect(w.as(w.FO, (db) => exemptConsultationFee(db, key(), f.v, { waiver: "control", controlId: crypto.randomUUID() })), "a charged fee is not waived").rejects.toMatchObject({ reason: "fee_already_charged" });
      await drain();
      if (later) await owned(async (c) => {
        await c.query("alter table invoices disable trigger invoices_guard"); await c.query("alter table journal_entries disable trigger journal_entries_append_only");
        await c.query("update invoices set issued_at = issued_at - interval '1 day' where id = $1", [f.invoice_id]);
        await c.query("update journal_entries set business_date = business_date - 1 where tenant_id = $1 and source_id = $2", [w.A.tenantId, f.invoice_line_id]);
        await c.query("set constraints all immediate");
        await c.query("alter table journal_entries enable always trigger journal_entries_append_only"); await c.query("alter table invoices enable always trigger invoices_guard");
      });
      await w.as(w.FO, (db) => requestVoid(db, key(), f.invoice_id, "Salah pasien"));
      const a = (await w.h.admin.query(`select id from approvals where type = 'invoice_void' and subject_id = $1`, [f.invoice_id])).rows[0].id as string;
      await w.as(w.OWN, (db) => decideApproval(db, a, true));
      await drain();
      const days = (await w.h.admin.query(`select (day - (now() at time zone 'Asia/Jakarta')::date) d, amount::int n from kpi_k2_facts($1) where source_id = $2 order by 1, 2 desc`, [w.A.tenantId, f.invoice_line_id])).rows.map((x) => [x.d, x.n]);
      expect(days).toEqual([[later ? -1 : 0, 150_000], [0, -150_000]]);
      await eachDay(f.invoice_line_id);
    }
  });

  it("finished work from the moment it is charged, as the journal has it; the close of the visit, also on another day, changes nothing", async () => {
    const consult = await consultation("RKN-KON");
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya konsultasi" }));
    const pid = await w.patient(w.A, w.A.b1);
    const v = await w.visit(pid, w.A.b1);
    await w.as(w.DOC, (db) => openExam(db, key(), v));
    const fee = await w.as(w.FO, (db) => chargeConsultationFee(db, key(), v, consult.itemId));
    const n = fee.amount;
    expect(of((await recon()).items, fee.invoice_line_id)).toEqual([["queued", "consultation_fee", n, null, n]]);
    await w.as(w.FO, (db) => receivePayment(db, key(), fee.invoice_id, [{ method: "cash", amount: n, cashTendered: n }]));
    await drain();
    expect([await k2(fee.invoice_line_id), await booked(fee.invoice_line_id)]).toEqual([[{ k: "consultation_fee", dim: "consultation", n }], n]);
    expect(of((await recon()).items, fee.invoice_line_id)).toEqual([]);
    // closed a day later than charged
    const id = crypto.randomUUID();
    await w.h.admin.query(`insert into consultation_fees (id, tenant_id, branch_id, visit_id, patient_id, state, fee_amount, fee_line_id, decided_by, decided_as, decided_at, command_key)
      values ($1, $2, $3, $4, $5, 'charged', $6, $7, $8, 'fo_cashier', now() + interval '1 day', $9)`, [id, w.A.tenantId, w.A.b1, v, pid, n, fee.invoice_line_id, w.FO.staffId, key()]);
    expect([await k2(fee.invoice_line_id), await k2(id)]).toEqual([[], [{ k: "consultation_fee", dim: "consultation", n }]]);
    const r = await recon({ from: dayAt(0), to: dayAt(1) });
    expect([...of(r.items, id), ...of(r.items, fee.invoice_line_id)]).toEqual([]);
  });
});

describe("a PKP clinic: the rupiah of VAT recognised after the session", () => {
  let pack: string; let version: string;
  beforeAll(async () => {
    const svc = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "RKN-KP" }, {
      name: "Facial Kena Pajak", tax_category: "taxable_service", tax_basis: "Jasa", normal_price: 333_334, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Baru"));
    if (svc.approvalId) await w.as(w.FH, (db) => decideApproval(db, svc.approvalId!, true));
    version = svc.versionId;
    const p = await w.as(w.OWN, (db) => publish(db, { kind: "package", code: "RKN-GJL" }, { name: "Paket Ganjil", tax_category: "taxable_service", tax_basis: "Jasa", normal_price: 1_000_000, installments_allowed: true } as never, "Paket"));
    await w.as(w.OWN, (db) => setPackageContents(db, key(), p.versionId, [{ serviceItemId: svc.itemId, count: 5 }]));
    pack = p.itemId;
    const { fileId } = await w.as(w.FIN, (db) => uploadEvidence(db, { obligationKey: "tax_advice", fileName: "saran.pdf", content: Buffer.from("%PDF-1.7\nsaran\n%%EOF\n"), expertName: "Konsultan Pajak Sintetis", documentDate: "2026-10-01" }));
    await w.as(w.OWN, async (db) => decideEvidence(db, (await w.h.admin.query(`select item_id from evidence_files where id = $1`, [fileId])).rows[0].item_id, fileId, "approved"));
    for (const g of ["tax_profile_changes disable trigger tax_profile_changes_guard", "tenants disable trigger tenants_tax_guard"]) await w.h.admin.query(`alter table ${g}`);
    await w.as(w.OWN, (db) => setTaxProfile(db, key(), { isPkp: true, pkpEffectiveFrom: dayAt(2), npwp: "012345678901234", reason: "PKP" })); // 2: after 22.00 WIB a branch in WIT is on tomorrow already
    await w.h.admin.query(`update tax_profile_changes set pkp_effective_from = $2::date - 60, changed_at = now() - interval '65 days' where tenant_id = $1`, [w.A.tenantId, dayAt(0)]);
    await w.h.admin.query(`update tenants set pkp_effective_from = $2::date - 60 where id = $1`, [w.A.tenantId, dayAt(0)]);
    for (const g of ["tax_profile_changes enable always trigger tax_profile_changes_guard", "tenants enable always trigger tenants_tax_guard"]) await w.h.admin.query(`alter table ${g}`);
  });
  // 600,000 of 1,000,000 paid recognises 59,459 of VAT; three sessions carry 3 x 19,820: the third is a rupiah short until more is paid.
  // during: while the finish of the third session is not committed yet.
  type Rest = () => Promise<unknown>;
  async function third(during?: (rest: Rest) => Promise<void>) {
    const pid = await w.patient(w.A, w.A.b1);
    const s = await w.sell(w.FO, pid, pack, 600_000);
    const rest: Rest = () => w.as(w.FO, (db) => receivePayment(db, key(), s.invoiceId, [{ method: "cash", amount: 400_000, cashTendered: 400_000 }] as never));
    let session = "";
    for (let i = 0; i < 3; i++) {
      const { v, items } = await w.visitWith(pid, w.A.b1, [version]);
      session = (await w.as(w.FO, (db) => reserveSession(db, key(), s.pkg, v))).sessionId;
      const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
      await w.as(w.DOC, async (db) => {
        await finishTreatment(db, key(), e.executionId, { outcome: "completed" });
        if (i === 2) await during?.(rest);
      });
    }
    await drain();
    return { ...s, session, rest };
  }
  const revenue = async (session: string) => (await w.h.admin.query(
    `select l.credit::int - l.debit::int n from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id where e.tenant_id = $1 and a.key = 'revenue_treatment'
        and (e.source_id = $2 or e.source_id in (select id from vat_events where object_id = $2)) order by e.posted_at`, [w.A.tenantId, session])).rows.map((x) => x.n);
  it("no difference before the rest is paid, after it on the same day, and after it on a later day", async () => {
    const a = await third();
    expect(await revenue(a.session)).toEqual([180_181]);
    expect(of((await recon()).items, a.session)).toEqual([]);
    await a.rest();
    await drain();
    expect(await revenue(a.session)).toEqual([180_181, -1]);
    expect(of((await recon()).items, a.session)).toEqual([]);
    const b = await third();
    await yesterday(b.session);
    await b.rest();
    await drain();
    expect(await revenue(b.session)).toEqual([180_181, -1]);
    await eachDay(b.session);
  });
  it("VAT recognised on the session without its event: the journal keeps it as revenue, and that is a difference", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const s = await w.sell(w.FO, pid, pack, 1_000_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [version]);
    const { sessionId } = await w.as(w.FO, (db) => reserveSession(db, key(), s.pkg, v));
    const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    await unguarded((c) => c.query(`delete from vat_events where object_kind = 'session' and object_id = $1`, [sessionId]));
    await drain();
    expect(of((await recon()).items, sessionId)).toEqual([["amount", "package_session", 180_180, 200_000, -19_820]]);
  });

  // the outside review of 0637: two errors of one session may not hide each other
  const vat = async (session: string) => (await w.h.admin.query(`select id from vat_events where object_id = $1 and cause = 'session_attribution' order by effective_at desc limit 1`, [session])).rows[0].id as string;
  const revenueBy = (c: pg.PoolClient, session: string, n: number) => c.query(`update journal_lines l set credit = greatest(l.credit - l.debit + $2, 0), debit = greatest(l.debit - l.credit - $2, 0)
      from journal_entries e, ledger_accounts a where e.id = l.entry_id and a.id = l.account_id and e.posting_key = 'session_redeemed:' || $1 and a.key = 'revenue_treatment'`, [session, n])
    .then(() => c.query(`update journal_lines l set debit = l.debit + $2 from journal_entries e, ledger_accounts a where e.id = l.entry_id and a.id = l.account_id and e.posting_key = 'session_redeemed:' || $1 and a.key = 'liability_packages'`, [session, n]));
  const drop = async (c: pg.PoolClient, id: string) => {
    await c.query(`delete from journal_lines l using journal_entries e where l.entry_id = e.id and e.posting_key = 'package_vat:' || $1`, [id]);
    await c.query(`delete from journal_entries where posting_key = 'package_vat:' || $1`, [id]);
  };
  // late: written after the payment and as the rule of before 0211 did, the whole session less all its VAT in one entry. No command writes that today: a difference too
  it.each([["", false], [", posted late as before 0211", true]] as const)("the later rupiah is a document of its own: its lost entry and a wrong entry of the session on one day are two differences%s", async (_, late) => {
    const a = await third();
    await a.rest(); await drain();
    const v = await vat(a.session);
    await unguarded(async (c) => {
      await drop(c, v); await revenueBy(c, a.session, -1);
      if (late) await c.query(`update journal_entries set posted_at = clock_timestamp() where posting_key = 'session_redeemed:' || $1`, [a.session]);
    });
    const items = (await recon()).items;
    expect(of(items, a.session)).toEqual([["amount", "package_session", 180_181, 180_180, 1]]);
    expect(of(items, v)).toEqual([["missing", "session_vat", -1, null, -1]]);
  });

  // the closing outside review: facts and entries sort the VAT of a session by "recognised after the session was counted". Three things would break
  // that, and no command of today makes them: a session with VAT that is reversed, a VAT time that is not the order of recording, another cause.
  const causes = async (session: string) => (await w.h.admin.query(`select v.cause, v.effective_at > s.redeemed_at late from vat_events v join package_sessions s on s.id = v.object_id
      where v.object_kind = 'session' and s.id = $1 order by v.created_at, v.effective_at`, [session])).rows.map((x) => [x.cause, x.late]);
  it("a session with VAT is not corrected, so its facts and the late rupiah stay on their own days", async () => {
    const a = await third();
    await yesterday(a.session);
    await a.rest(); await drain();
    await expect(w.as(w.FO, (db) => requestReversal(db, key(), a.session, "Sesi tercatat pada pasien yang salah"))).rejects.toMatchObject({ reason: "taxed" });
    await eachDay(a.session); await eachDay(await vat(a.session));
  });
  it("a payment made while the session is being finished waits for it: its VAT is later than the session, on both sides", async () => {
    const outside = AsyncLocalStorage.snapshot(); // another request, not a step of the finish
    let paid: Promise<unknown> | undefined;
    const a = await third(async (rest) => {
      paid = outside(rest);
      await vi.waitFor(async () => expect((await w.h.admin.query(`select 1 from pg_locks where locktype = 'advisory' and not granted`)).rowCount).toBeGreaterThan(0), { timeout: 10_000, interval: 50 });
    });
    await paid; await drain();
    expect((await causes(a.session)).at(-1)).toEqual(["session_attribution", true]);
    expect((await revenue(a.session)).sort((x, y) => y - x)).toEqual([180_181, -1]); // both wait for posting, in either order
    await eachDay(a.session); await eachDay(await vat(a.session));
  });
  it("the package cancelled and its payment asked back: the counted session gets no VAT of another cause, and nothing differs", async () => {
    const a = await third();
    await a.rest(); await drain();
    const before = await causes(a.session);
    const receipt = (await w.h.admin.query(`select receipt_id id from payments where invoice_id = $1 order by received_at limit 1`, [a.invoiceId])).rows[0].id;
    await expect(w.as(w.FO, (db) => cancelPayment(db, key(), receipt, "Masuk ke tagihan yang salah"))).rejects.toMatchObject({ reason: "session_used" });
    await w.as(w.OWN, (db) => cancelPackage(db, key(), a.pkg, "Pasien pindah kota"));
    await drain();
    expect(await causes(a.session)).toEqual(before);
    await eachDay(a.session); await eachDay(await vat(a.session));
  });
  it("over every session of this file: its VAT is later than the session exactly when it was recorded in a later command, and has no other cause", async () => {
    const r = (await w.h.admin.query(`select count(*)::int n, count(*) filter (where v.effective_at > s.redeemed_at)::int late,
        count(*) filter (where (v.effective_at > s.redeemed_at) <> (v.xmin <> d.xmin))::int out_of_order, count(*) filter (where v.cause not in ('session_delivery', 'session_attribution'))::int other
      from vat_events v join package_sessions s on s.id = v.object_id join domain_events d on d.type = 'SessionRedeemed' and d.payload ->> 'session_id' = s.id::text
      where v.object_kind = 'session' and s.redeemed_at > now() - interval '12 hours'`)).rows[0];
    expect(r).toMatchObject({ out_of_order: 0, other: 0 });
    expect(r.late).toBeGreaterThan(0); expect(r.n).toBeGreaterThan(r.late);
  });
});

describe("a treatment bill voided after the treatment (0639)", () => {
  // a paid facial and, during it, an added laser of 1,200,000 that is given before its bill is paid
  async function added() {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }] }));
    const paid = await billed(pid, v, w.facial);
    await pay(paid.invoiceId, 600_000);
    const planId = (await w.h.admin.query(`select plan_id from plan_items where id = $1`, [items[0]])).rows[0].plan_id as string;
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "addition", planId, catalogVersionId: w.laserV, stage: 1, qty: 1, reason: "Area tambahan" }));
    const extra = ((await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null))) as { item_id: string }).item_id;
    const t = await w.as(w.DOC, (db) => consentText(db, v, planId));
    await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
    await w.as(w.FO, (db) => releaseAddition(db, key(), extra, w.FO.staffId));
    return { pid, v, extra, facial: items[0], execution: await give(v, extra) };
  }
  const give = async (v: string, planItemId: string) => {
    const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId, performerId: w.DOC.staffId, identityConfirmed: true }));
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    return e.executionId;
  };
  const billed = async (pid: string, v: string, itemId: string, planItemId?: string) => {
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId, quantity: 1, planItemId }]));
    return { invoiceId, line: (await w.h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string };
  };
  const pay = async (invoiceId: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
  const voided = async (invoiceId: string) => {
    await w.as(w.FO, (db) => requestVoid(db, key(), invoiceId, "Salah tagih"));
    const a = (await w.h.admin.query(`select id from approvals where type = 'invoice_void' and subject_id = $1 and state = 'pending'`, [invoiceId])).rows[0].id as string;
    await w.as(w.OWN, (db) => decideApproval(db, a, true));
  };
  // these tables written with their one guard off
  const without = (guards: string[][], fn: (c: pg.PoolClient) => Promise<unknown>) => owned(async (c) => {
    for (const [t, g] of guards) await c.query(`alter table ${t} disable trigger ${g}`);
    await fn(c);
    await c.query("set constraints all immediate");
    for (const [t, g] of guards) await c.query(`alter table ${t} enable always trigger ${g}`);
  });
  const ENTRIES = ["journal_entries", "journal_entries_append_only"];
  // the treatment and what was booked for it, one day back
  const back = (execution: string) => without([["treatment_executions", "treatment_executions_guard"], ENTRIES], async (c) => {
    await c.query("update treatment_executions set started_at = started_at - interval '1 day', finished_at = finished_at - interval '1 day' where id = $1", [execution]);
    await c.query("update journal_entries set business_date = business_date - 1 where tenant_id = $1 and source_id = $2", [w.A.tenantId, execution]);
  });
  // [day from today, amount] of K2 and of the journal
  const perDay = async (execution: string) => {
    const q = async (sql: string) => (await w.h.admin.query(sql, [w.A.tenantId, execution])).rows.map((x) => [x.d, x.n]);
    const today = `(now() at time zone 'Asia/Jakarta')::date`;
    return [await q(`select day - ${today} d, sum(amount)::int n from kpi_k2_facts($1) where source_id = $2 group by 1 having sum(amount) <> 0 order by 1`),
      await q(`select e.business_date - ${today} d, sum(l.credit - l.debit)::int n from journal_entries e left join journal_entries o on o.id = e.reverses_entry_id join journal_lines l on l.entry_id = e.id
        join ledger_accounts a on a.id = l.account_id where e.tenant_id = $1 and coalesce(o.source_id, e.source_id) = $2 and a.key like 'revenue%' group by 1 having sum(l.credit - l.debit) <> 0 order by 1`)];
  };
  const both = (...days: [number, number][]) => [days, days];

  it("on the same day it leaves nothing; on a later day each day has its own booking; billed again, the sale stands on the day of the work", async () => {
    for (const later of [false, true]) {
      const s = await added();
      const one = await billed(s.pid, s.v, w.laser, s.extra);
      await drain();
      if (later) await back(s.execution);
      expect(await perDay(s.execution)).toEqual(both([later ? -1 : 0, 1_200_000]));
      await voided(one.invoiceId);
      await drain();
      expect(await perDay(s.execution), later ? "a later day" : "the same day").toEqual(later ? both([-1, 1_200_000], [0, -1_200_000]) : both());
      await eachDay(s.execution);
      const two = await billed(s.pid, s.v, w.laser, s.extra);
      await pay(two.invoiceId, 1_200_000);
      await drain();
      expect(await perDay(s.execution)).toEqual(later ? both([-1, 2_400_000], [0, -1_200_000]) : both([0, 1_200_000]));
      await eachDay(s.execution);
      expect((await w.h.admin.query(`select * from ledger_opening_differences($1)`, [w.A.tenantId])).rows).toEqual([]);
    }
  });

  it("a lost mirror is told on the day of the void, also when the void is on the day of the work", async () => {
    for (const later of [false, true]) {
      const s = await added();
      const one = await billed(s.pid, s.v, w.laser, s.extra);
      await drain();
      if (later) await back(s.execution);
      await voided(one.invoiceId);
      await w.h.admin.query(`update event_receipts r set done_at = now() from domain_events e where e.id = r.event_id and r.consumer = $1 and e.type = 'InvoiceVoided' and e.aggregate_id = $2`, [LEDGER_CONSUMER, one.invoiceId]);
      const items = (await recon({ from: dayAt(-1), to: dayAt(0) })).items;
      expect(of(items, s.execution)).toEqual([later ? ["placement", "treatment_execution", -1_200_000, null, -1_200_000] : ["orphan", "treatment_execution", null, 1_200_000, -1_200_000]]);
    }
  });

  it("a second bill for the same treatment is refused while the first stands", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }] }));
    await billed(pid, v, w.facial);
    await expect(billed(pid, v, w.facial)).rejects.toMatchObject({ reason: "visit_already_invoiced" });
    // a line may name a plan item only for an addition, and an addition never takes a line written by hand: the two kinds of line never compete for one treatment
    await expect(billed(pid, v, w.facial, items[0])).rejects.toThrow(/ERR_NOT_FOUND/);
    const s = await added();
    await billed(s.pid, s.v, w.laser, s.extra);
    await expect(billed(s.pid, s.v, w.laser, s.extra)).rejects.toThrow(/ERR_/);
  });

  it("two of one service on two lines, one given and the other given back; a new bill for that one voided on a later day takes nothing from the treatment", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }, { itemId: w.facial, quantity: 1 }]));
    await pay(invoiceId, 1_200_000);
    const lines = (await w.h.admin.query(`select id from invoice_lines where invoice_id = $1 order by created_at, id`, [invoiceId])).rows as { id: string }[];
    const execution = await give(v, items[0]);
    await w.as(w.FO, (db) => requestRefund(db, key(), lines[1].id, { amount: 600_000, reason: "Tidak jadi" }));
    // the bill that holds the treatment stays: its money cannot be cancelled any more, so no bill with two lines of one service is voided after the work
    const receipt = (await w.h.admin.query(`select receipt_id r from payments where invoice_id = $1`, [invoiceId])).rows[0].r as string;
    await expect(w.as(w.FO, (db) => cancelPayment(db, key(), receipt, "Masuk ke tagihan yang salah"))).rejects.toThrow(/ERR_VERSION_CONFLICT/);
    await expect(w.as(w.FO, (db) => requestVoid(db, key(), invoiceId, "Salah tagih"))).rejects.toMatchObject({ reason: "invoice_paid" });
    const again = await billed(pid, v, w.facial);
    await drain();
    await back(execution);
    expect(await perDay(execution)).toEqual(both([-1, 600_000]));
    await voided(again.invoiceId);
    await drain();
    expect(await perDay(execution)).toEqual(both([-1, 600_000]));
    await eachDay(execution);
  });

  it("free care beside a paid treatment of the same service: the free one is no sale, in both", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    const { taskId } = await w.as(w.DOC, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan uji" }));
    await w.as(w.DOC, (db) => markFreeCare(db, key(), v, items[0], { complaintId: taskId }));
    const one = await billed(pid, v, w.facial);
    await pay(one.invoiceId, 600_000);
    const free = await give(v, items[0]);
    const paid = await give(v, items[1]);
    await drain();
    expect([await perDay(free), await perDay(paid)]).toEqual([both(), both([0, 600_000])]);
    await eachDay(free);
  });

  // The day of a mirror is the day of the billing branch, the revenue is of the branch that gave the treatment (0622). No command voids such a bill (its money cannot be
  // cancelled once the treatment started), so the branch and the hours are written by hand: both sides must still read them alike.
  it.each([
    ["given in Jayapura, billed in Jakarta: 01.30 WIT is still 23.30 WIB", "b3", "b1", "2026-05-01 16:30Z", "2026-05-01 16:40Z"],
    ["given in Jakarta, billed in Jayapura", "b1", "b3", "2026-05-01 16:30Z", "2026-05-01 16:40Z"],
    ["one day apart in the one zone, one day in the other", "b1", "b3", "2026-05-01 14:30Z", "2026-05-01 15:30Z"],
    ["the same day in both", "b3", "b1", "2026-05-01 05:00Z", "2026-05-01 06:00Z"],
  ] as const)("another branch, another time zone (%s)", async (_, given, billing, finished, voidedAt) => {
    const s = await added();
    const one = await billed(s.pid, s.v, w.laser, s.extra);
    await voided(one.invoiceId);
    const byHand = (fn: (c: pg.PoolClient) => Promise<unknown>) => without([["treatment_executions", "treatment_executions_guard"], ["invoices", "invoices_guard"], ["invoice_lines", "invoice_lines_guard"]], async (c) => {
      await c.query("set local session_replication_role = replica"); // the keys of the branch too
      await fn(c);
    });
    await byHand(async (c) => {
      await c.query("update treatment_executions set branch_id = $2, started_at = $3::timestamptz - interval '10 minutes', finished_at = $3 where id = $1", [s.execution, w.A[given], finished]);
      await c.query("update invoices set branch_id = $2, sold_branch_id = $2, issued_at = $3::timestamptz - interval '5 minutes', voided_at = $4 where id = $1", [one.invoiceId, w.A[billing], finished, voidedAt]);
      await c.query("update invoice_lines set branch_id = $2 where invoice_id = $1", [one.invoiceId, w.A[billing]]);
    });
    await drain();
    const q = async (sql: string) => (await w.h.admin.query(sql, [w.A.tenantId, s.execution])).rows.map((x) => [x.b, x.d, x.n]);
    const k2 = await q(`select branch_id b, day::text d, sum(amount)::int n from kpi_k2_facts($1) where source_id = $2 group by 1, 2 having sum(amount) <> 0 order by 2`);
    const books = await q(`select l.branch_id b, e.business_date::text d, sum(l.credit - l.debit)::int n from journal_entries e left join journal_entries o on o.id = e.reverses_entry_id join journal_lines l on l.entry_id = e.id
      join ledger_accounts a on a.id = l.account_id where e.tenant_id = $1 and coalesce(o.source_id, e.source_id) = $2 and a.key like 'revenue%' group by 1, 2 having sum(l.credit - l.debit) <> 0 order by 2`);
    expect(k2).toEqual(books);
    const r = (await recon({ from: "2026-04-30", to: "2026-05-03" })).items;
    expect(of(r, s.execution)).toEqual([]);
    await byHand((c) => c.query("update invoices set branch_id = $2, sold_branch_id = $2 where id = $1", [one.invoiceId, w.A.b1])); // its number belongs to that branch
  });

  it("a bill paid in two parts, one of them cancelled: it cannot be voided and no day changes; both cancelled, it can, and every day is as the journal has it", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const one = await billed(pid, v, w.facial);
    await pay(one.invoiceId, 200_000); await pay(one.invoiceId, 100_000);
    await drain();
    const parts = (await w.h.admin.query(`select id, receipt_id from payments where invoice_id = $1 order by amount`, [one.invoiceId])).rows as { id: string; receipt_id: string }[];
    const cancel = async (receipt: string) => {
      const c = await w.as(w.FO, (db) => cancelPayment(db, key(), receipt, "Masuk ke tagihan yang salah"));
      const a = (await w.h.admin.query(`select approval_id a from payment_cancellations where id = $1`, [c.cancellationId])).rows[0].a as string;
      await w.as(w.MGR, (db) => decideApproval(db, a, true));
      await drain();
    };
    const clean = async () => {
      const ids = (await w.h.admin.query(`select id from payments where invoice_id = $1`, [one.invoiceId])).rows.map((x) => x.id as string);
      const items = (await recon({ from: dayAt(-1), to: dayAt(0) })).items;
      expect(ids.flatMap((id) => of(items, id))).toEqual([]);
    };
    await cancel(parts[0].receipt_id);
    await expect(w.as(w.FO, (db) => requestVoid(db, key(), one.invoiceId, "Salah tagih"))).rejects.toMatchObject({ reason: "invoice_paid" });
    await clean();
    await cancel(parts[1].receipt_id);
    await without([["payments", "payments_insert_only"], ENTRIES], async (c) => { // everything until here was yesterday
      await c.query(`update journal_entries e set business_date = business_date - 1 from payment_allocations p join payments y on y.id = p.payment_id where e.source_id = p.id and y.invoice_id = $1`, [one.invoiceId]);
      await c.query(`update payments set received_at = received_at - interval '1 day' where invoice_id = $1`, [one.invoiceId]);
    });
    await clean();
    await voided(one.invoiceId);
    await drain();
    await clean();
  });

  it("K2 reads the line of a treatment for all of them at once, the journal one by one (treatment_sale_line): the same line", async () => {
    const { rows } = await w.h.admin.query(`select e.id from treatment_executions e left join subledger_performance(e.tenant_id) p on p.source_id = e.id and p.source_kind = 'treatment_execution'
      where e.tenant_id = $1 and e.state = 'finished' and e.counted and not package_execution_covered(e.tenant_id, e.id) and treatment_sale_line(e) is distinct from p.line_id`, [w.A.tenantId]);
    expect(rows).toEqual([]);
    expect(Number((await w.h.admin.query(`select count(*) n from subledger_performance($1) where source_kind = 'treatment_execution'`, [w.A.tenantId])).rows[0].n)).toBeGreaterThan(3);
  });
});

// 0643: with statistics of a nearly empty clinic the money of a voided work was asked for every treatment with every bill line (13,696 calls, 33 s and more).
// No statistics may allow that: the money is asked of the finished list of works (CTE g), never inside a join.
it("the money of voided work is asked after the works are known, whatever the statistics say", async () => {
  const src = (await w.h.admin.query(`select prosrc from pg_proc where oid = 'public.performance_voided(uuid,timestamptz,timestamptz)'::regprocedure`)).rows[0].prosrc as string;
  const body = src.replace(/\bp_tenant\b/g, "$1").replace(/\bp_from\b/g, "$2").replace(/\bp_to\b/g, "$3");
  type Node = { "Node Type": string; "Function Name"?: string; "CTE Name"?: string; Plans?: Node[] };
  const plan = (await w.h.admin.query(`explain (generic_plan, format json) ${body}`)).rows[0]["QUERY PLAN"][0].Plan as Node;
  const askedBy: string[] = [];
  const walk = (n: Node, by?: Node) => { if (n["Function Name"] === "line_group_state") askedBy.push(`${by?.["Node Type"]} ${by?.["CTE Name"]}`); n.Plans?.forEach((c) => walk(c, n)); };
  walk(plan);
  expect(new Set(askedBy)).toEqual(new Set(["CTE Scan g"]));
});
