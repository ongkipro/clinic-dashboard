// P06 of RULES-BUILD (0259; rulebook 23 and 39): every manual discount says why, to who asks and who decides; the first free touch-up of a paid treatment is the
// manager's, everything else that is free the owner's; care linked to a complaint or an incident starts without a bill; free work earns no commission and takes
// the consultation fee with it. Wrong role, wrong branch, another clinic and a double click on every new command and reader. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { firstRows } from "../../src/app/(app)/kasir/visit-lines";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { listInbox } from "../../src/modules/approvals/inbox";
import { ownRequests } from "../../src/modules/approvals/own-requests";
import { getConsultationFee } from "../../src/modules/cashier/consultation/consultation";
import { listManualDiscounts } from "../../src/modules/cashier/discounts/discounts";
import { freeWork, touchUpOptions } from "../../src/modules/cashier/discounts/free-work";
import { REASON_LABEL } from "../../src/modules/cashier/discounts/reasons";
import { type DiscountWhy, issueKasirInvoice, kasirQueue, kasirVisitLines, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints";
import { createRule, decideRuleVersion } from "../../src/modules/commission/commission";
import { unusual } from "../../src/modules/reporting/review/review";
import { reserveSession } from "../../src/modules/packages/packages";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { reportIncident } from "../../src/modules/safety/safety";
import { changeSetting } from "../../src/modules/settings/settings";
import { freeCare, markFreeCare, withdrawFreeCare } from "../../src/modules/treatment/free-care";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { closeVisit } from "../../src/modules/visits/visits";
import { code, dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let NURB2: P; let THR: P; let BDOC: P; let BFO: P; let MGRX: P;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;

beforeAll(async () => {
  w = await packageWorld();
  NURB2 = await w.person(w.A, "nurse", w.A.b2); THR = await w.person(w.A, "therapist", w.A.b1); BDOC = await w.person(w.B, "doctor", w.B.b1); BFO = await w.person(w.B, "fo_cashier", w.B.b1);
  MGRX = await w.person(w.A, "manager", w.A.b1);
  for (const t of ["closing_bc", "performer"] as const) {
    const r = await w.as(w.FIN, (db) => createRule(db, key(), { kind: "fixed", fixedAmount: 50_000, contributionType: t, name: `Aturan ${t}` }));
    await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
  }
}, 300_000);
afterAll(() => w?.close());

type L = { item: string; discount?: number; why?: DiscountWhy };
async function bill(by: P, pid: string, ls: L[], v?: string) {
  const br = by.branch ? {} : { branchId: w.A.b1 };
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), { patientId: pid, ...(v ? { visitId: v } : {}), ...br }));
  const r = await w.as(by, (db) => issueKasirInvoice(db, key(), invoiceId, ls.map((l) => ({ itemId: l.item, quantity: 1, ...(l.discount !== undefined ? { discount: l.discount } : {}), ...(l.why ? { why: l.why } : {}) }))));
  const lines = await sql(`select id, discount::int d, line_total::int t, discount_approval_id ap from invoice_lines where invoice_id = $1 order by created_at, id`, [invoiceId]);
  return { invoiceId, r, line: lines[0] as { id: string; d: number; t: number; ap: string | null } };
}
const pay = (id: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), id, [{ method: "cash", amount, cashTendered: amount }]));
async function paidFacial(pid: string) {
  const b = await bill(w.FO, pid, [{ item: w.facial }]);
  await pay(b.invoiceId, 600_000);
  return b.line.id;
}
const touch = (originalLineId: string, note?: string): DiscountWhy => ({ reason: "touch_up", originalLineId, ...(note ? { note } : {}) });
const decide = (by: P, ap: string) => why(w.as(by, (db) => decideApproval(db, ap, true, "Setuju")));
const complaintOf = async (pid: string, by = w.DOC) => (await w.as(by, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan rahasia" }))).taskId;
const start = (v: string, item: string) => w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: item, performerId: w.DOC.staffId, identityConfirmed: true }));
const mark = (v: string, item: string, complaintId: string, by = w.DOC, k = key()) => w.as(by, (db) => markFreeCare(db, k, v, item, { complaintId }));
const close = (v: string) => why(w.as(w.FO, (db) => closeVisit(db, key(), v)));

describe("a manual discount says why (rulebook 39)", () => {
  it("refused without a reason, with a made-up one, without its note or its original; nothing is left behind", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const t = (l: L) => why(bill(w.MGR, pid, [l]));
    const d = { item: w.facial, discount: 10_000 };
    expect(await t(d)).toBe("ERR_INVALID_INPUT:discount_reason");
    expect(await t({ ...d, why: { reason: "gratisan" as never } })).toBe("ERR_INVALID_INPUT:lines");
    expect(await t({ ...d, why: { reason: "lain" } })).toBe("ERR_INVALID_INPUT:discount_note");
    expect(await t({ ...d, why: { reason: "touch_up" } })).toBe("ERR_INVALID_INPUT:discount_original");
    expect(await t({ ...d, why: { reason: "setia", waiveFee: true } })).toBe("ERR_INVALID_INPUT:lines");
    expect(await t({ ...d, discount: 600_000, why: { reason: "setia" } })).toBe("ERR_INVALID_INPUT:discount_reason_full");
    expect(await sql(`select 1 from invoices where patient_id = $1 and state = 'issued'`, [pid])).toEqual([]);
    const ok = await bill(w.MGR, pid, [{ ...d, why: { reason: "setia" } }]);
    expect(ok.line).toMatchObject({ d: 10_000, t: 590_000, ap: null });
    expect(await sql(`select reason, note, created_as from line_discount_reasons where invoice_line_id = $1`, [ok.line.id])).toEqual([{ reason: "setia", note: null, created_as: "manager" }]);
    expect(await sql(`update line_discount_reasons set reason = 'hadiah' where invoice_line_id = $1`, [ok.line.id]).then(() => "ok", (e) => e.code)).toBe("42501");
  });

  it("who asks and who decides read the same reason; the owner's report has it", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const b = await bill(w.FO, pid, [{ item: w.facial, discount: 50_000, why: { reason: "layanan", note: "Menunggu dua jam" } }]);
    const text = "Pelayanan kurang baik: Menunggu dua jam";
    expect((await w.as(w.FO, (db) => ownRequests(db, { ids: [b.line.ap!] }))).rows).toMatchObject([{ reason: text }]);
    expect(JSON.stringify(await w.as(w.MGR, (db) => listInbox(db, "manager", { limit: 200 })))).toContain(text);
    expect(await decide(w.MGR, b.line.ap!)).toBe("ok"); // a part of the price: SET-12 as before
    expect((await w.as(w.OWN, (db) => listManualDiscounts(db))).find((x) => x.line_id === b.line.id)).toMatchObject({ reason: "layanan", reason_text: text, discount: 50_000 });
  });

  it("the words of the form and of the approval are the same", async () => {
    for (const [r, label] of Object.entries(REASON_LABEL)) expect((await sql(`select discount_reason_label($1) l`, [r]))[0].l).toBe(label);
  });
});

describe("free work (rulebook 23, group B)", () => {
  it("the first free touch-up is the manager's, never the asker's; the second one the owner's", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const orig = await paidFacial(pid);
    expect(await w.as(w.FO, (db) => touchUpOptions(db, pid))).toMatchObject([{ line_id: orig, name: "Facial Paket", amount: 600_000, given: 0 }]);
    const b = await bill(w.MGR, pid, [{ item: w.facial, discount: 600_000, why: touch(orig) }]);
    expect(b.line).toMatchObject({ d: 0, t: 600_000 }); // waits, whatever the limit
    expect((await sql(`select request_reason r from approvals where id = $1`, [b.line.ap]))[0].r).toMatch(/^Touch-up atau ulang\. Dari tagihan INV-.*, \d{2}\/\d{2}\/\d{4}, Rp600\.000$/);
    expect(await decide(w.MGR, b.line.ap!)).not.toBe("ok");
    expect(await decide(MGRX, b.line.ap!)).toBe("ok");
    expect((await sql(`select discount::int d, line_total::int t from invoice_lines where id = $1`, [b.line.id]))[0]).toEqual({ d: 600_000, t: 0 });
    const second = await bill(w.FO, pid, [{ item: w.facial, discount: 600_000, why: touch(orig) }]);
    expect(await decide(w.MGR, second.line.ap!)).toBe("ERR_FORBIDDEN:only the owner may decide this discount");
    expect((await w.as(w.MGR, (db) => db.query(`select approval_manager_decides_discount($1) r`, [second.line.ap]))).rows[0].r).toBe(false);
    expect(await decide(w.OWN, second.line.ap!)).toBe("ok");
    expect((await w.as(w.FO, (db) => touchUpOptions(db, pid)))[0].given).toBe(2);
  });

  it("two managers approve two free touch-ups of one treatment at the same moment: one passes, the other is the owner's", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const orig = await paidFacial(pid);
    const asked = [await bill(w.FO, pid, [{ item: w.facial, discount: 600_000, why: touch(orig) }]), await bill(w.FO, pid, [{ item: w.facial, discount: 600_000, why: touch(orig) }])];
    const r = await Promise.all([decide(w.MGR, asked[0].line.ap!), decide(MGRX, asked[1].line.ap!)]);
    expect([...r].sort()).toEqual(["ERR_FORBIDDEN:only the owner may decide this discount", "ok"]);
    expect((await sql(`select count(*)::int c from invoice_lines where id = any($1) and line_total = 0`, [asked.map((x) => x.line.id)]))[0].c).toBe(1);
  });

  it("dearer than the original, or after goodwill money on it: the owner", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const orig = await paidFacial(pid);
    const dear = await bill(w.FO, pid, [{ item: w.laser, discount: 1_200_000, why: touch(orig) }]);
    expect(await decide(w.MGR, dear.line.ap!)).toMatch(/^ERR_FORBIDDEN/);
    const p2 = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(p2, w.A.b1, [w.facialV]);
    const b2 = await bill(w.FO, p2, [{ item: w.facial }], v);
    await pay(b2.invoiceId, 600_000);
    const e = await start(v, items[0]);
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    const o2 = b2.line.id;
    await w.as(w.MGR, (db) => requestRefund(db, key(), o2, { amount: 10_000, reason: "Pasien kecewa" }));
    expect(await sql(`select kind from refunds where invoice_line_id = $1`, [o2])).toEqual([{ kind: "goodwill" }]);
    const again = await bill(w.FO, p2, [{ item: w.facial, discount: 600_000, why: touch(o2) }]);
    expect(await decide(w.MGR, again.line.ap!)).toMatch(/^ERR_FORBIDDEN/);
  });

  it("the original is a paid treatment of the same patient on a live bill", async () => {
    const [p1, p2] = [await w.patient(w.A, w.A.b1), await w.patient(w.A, w.A.b1)];
    const orig = await paidFacial(p1);
    const t = (pid: string, o: string) => why(bill(w.FO, pid, [{ item: w.facial, discount: 600_000, why: touch(o) }]));
    expect(await t(p2, orig)).toBe("ERR_NOT_FOUND:original line not found");
    expect(await t(p1, key())).toBe("ERR_NOT_FOUND:original line not found");
    const unpaid = await bill(w.FO, p1, [{ item: w.facial }]);
    expect(await t(p1, unpaid.line.id)).toBe("ERR_NOT_FOUND:original line not found");
  });

  it("a gift and staff or family: the owner's, and the owner gives one at once", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    for (const reason of ["hadiah", "staf"] as const) {
      const b = await bill(w.FO, pid, [{ item: w.facial, discount: 600_000, why: { reason } }]);
      expect(await decide(w.MGR, b.line.ap!)).toMatch(/^ERR_FORBIDDEN/);
      expect(await decide(w.OWN, b.line.ap!)).toBe("ok");
    }
    expect((await bill(w.OWN, pid, [{ item: w.facial, discount: 600_000, why: { reason: "hadiah" } }])).line).toMatchObject({ d: 600_000, t: 0, ap: null });
  });

  it("a high manager limit in SET-12 never gives a whole treatment away", async () => {
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-12", branchId: null, value: { fo_persen: 0, manajer_persen: 100, manajer_rupiah: 5_000_000 }, reason: "Uji batas" }));
    const pid = await w.patient(w.A, w.A.b1);
    const b = await bill(w.MGR, pid, [{ item: w.facial, discount: 600_000, why: { reason: "hadiah" } }]);
    expect(b.line).toMatchObject({ d: 0, t: 600_000 });
    expect(await decide(MGRX, b.line.ap!)).toMatch(/^ERR_FORBIDDEN/);
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-12", branchId: null, restore: true, reason: "Kembali" }));
  });

  it("nobody earns commission on a line of Rp0, and the treatment starts", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }] }));
    const b = await bill(w.OWN, pid, [{ item: w.facial, discount: 600_000, why: { reason: "hadiah" } }], v);
    const e = await start(v, items[0]);
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    expect((await sql(`select count(*)::int c from commission_entitlements e join commission_contributions c on c.id = e.contribution_id where c.invoice_line_id = $1 and e.amount <> 0`, [b.line.id]))[0].c).toBe(0);
    expect(await close(v)).toBe("ok");
  });
});

describe("care linked to a complaint or an incident (rulebook 23, group A)", () => {
  it("starts without a bill, asks no money at any step, earns nobody commission, and the visit closes", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const c = await complaintOf(pid);
    expect(await why(start(v, items[0]))).toBe("ERR_START_BLOCKED:payment_unpaid");
    const k = key();
    const one = await mark(v, items[0], c, w.NUR, k);
    expect(await mark(v, items[0], c, w.NUR, k)).toEqual({ id: one.id, replayed: true }); // double click
    expect(await why(mark(v, items[0], c))).toBe("ERR_VERSION_CONFLICT:already_free");
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }] }));
    const q = await w.as(w.FO, (db) => kasirQueue(db));
    expect([q.ready, q.consultation_due].map((l) => l.some((x) => x.visit_id === v))).toEqual([false, false]);
    const l = await w.as(w.FO, (db) => kasirVisitLines(db, v));
    expect(l.lines).toMatchObject([{ session: false, free: true }]);
    expect(JSON.stringify(l)).not.toMatch(/rahasia|keluhan/i);
    expect(firstRows(l)).toEqual([]);
    expect(await why(bill(w.FO, pid, [{ item: w.facial }], v))).toBe("ERR_VERSION_CONFLICT:free_care");
    const e = await start(v, items[0]);
    expect(await why(w.as(w.DOC, (db) => withdrawFreeCare(db, key(), v, items[0])))).toBe("ERR_VERSION_CONFLICT:already_started");
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    expect((await sql(`select count(*)::int c from commission_contributions where source_id = $1`, [e.executionId]))[0].c).toBe(0);
    expect(await close(v)).toBe("ok");
    const rows = await w.as(w.OWN, (db) => freeWork(db, dayAt(-1), dayAt(1), w.A.b1));
    expect(rows.find((r) => r.reason === "perawatan")).toMatchObject({ item: "Facial Paket", value: 600_000, invoice_id: null, approved_by: null });
    expect(rows.filter((r) => r.reason === "hadiah").length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toMatch(/Pasien Paket|rahasia/);
  });

  it("the owner's list has it, and the reason of a discount nobody had to approve", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const { id } = await mark(v, items[0], await complaintOf(pid), w.NUR);
    const read = async () => (await w.as(w.OWN, (db) => unusual(db, { from: dayAt(), to: dayAt() }))).rows;
    expect((await read()).some((x) => x.id === id)).toBe(false); // nothing was given yet
    await start(v, items[0]);
    expect((await read()).find((x) => x.id === id)).toMatchObject({ kind: "free_treatment", amount: 600_000, by: { role: "nurse" }, marks: ["care"], subject: "visit", subject_id: v });
    const b = await bill(w.MGR, pid, [{ item: w.facial, discount: 20_000, why: { reason: "layanan", note: "Menunggu lama" } }]);
    expect((await read()).find((x) => x.id === b.line.id)).toMatchObject({ kind: "manual_discount", reason: "Pelayanan kurang baik: Menunggu lama", ok: null });
  });

  it("an incident links it too; withdrawn before the start it is billed again", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const { incidentId } = await w.as(w.DOC, (db) => reportIncident(db, key(), w.A.b1, { classification: "ktd", occurredAt: new Date(Date.now() - 3_600_000).toISOString(), summary: "Kejadian uji", immediateResponse: "Ditangani", patientId: pid })) as { incidentId: string };
    await w.as(w.DOC, (db) => markFreeCare(db, key(), v, items[0], { incidentId }));
    expect((await w.as(THR, (db) => freeCare(db, v)))).toMatchObject({ can_mark: false, items: [{ plan_item_id: items[0], cause: "incident" }], complaints: [], incidents: [] });
    await w.as(w.NUR, (db) => withdrawFreeCare(db, key(), v, items[0]));
    expect(await why(start(v, items[0]))).toBe("ERR_START_BLOCKED:payment_unpaid");
    expect(await why(w.as(w.NUR, (db) => withdrawFreeCare(db, key(), v, items[0])))).toBe("ERR_NOT_FOUND:free care not found");
    const b = await bill(w.FO, pid, [{ item: w.facial }], v);
    expect(await why(w.as(w.DOC, (db) => markFreeCare(db, key(), v, items[0], { incidentId })))).toBe("ERR_VERSION_CONFLICT:already_billed");
    await pay(b.invoiceId, 600_000);
    expect(await why(start(v, items[0]))).toBe("ok");
  });

  it("only one of two treatments is free: the other is still billed and paid", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    await mark(v, items[0], await complaintOf(pid));
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    expect((await w.as(w.FO, (db) => kasirQueue(db))).ready.some((x) => x.visit_id === v)).toBe(true);
    const f = await start(v, items[0]);
    await w.as(w.DOC, (db) => finishTreatment(db, key(), f.executionId, { outcome: "completed" }));
    expect(await why(start(v, items[1]))).toBe("ERR_START_BLOCKED:payment_unpaid");
    const b = await bill(w.FO, pid, [{ item: w.facial }], v);
    await pay(b.invoiceId, 600_000);
    const e = await start(v, items[1]);
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    // the line of the paid one is performed once, by the paid one
    expect(await sql(`select amount::int a, source_id from subledger_performance($1) where line_id = $2`, [w.A.tenantId, b.line.id])).toEqual([{ a: -600_000, source_id: e.executionId }]);
    expect(await close(v)).toBe("ok");
  });

  it("a package session is not used for it: release the session first, and a later one is not bound to it", async () => {
    const item = await w.packageItem("FW-P", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, item, 1_000_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const c = await complaintOf(pid);
    await mark(v, items[0], c);
    await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v));
    await start(v, items[0]);
    expect((await w.sessions(pkg)).map((s) => s.state)).not.toContain("redeemed");
    expect((await sql(`select count(*)::int c from package_sessions where package_id = $1 and reserved_execution_id is not null`, [pkg]))[0].c).toBe(0);
    const o = await w.visitWith(await w.patient(w.A, w.A.b1), w.A.b1, [w.facialV]);
    expect(await why(mark(o.v, o.items[0], c))).toBe("ERR_NOT_FOUND:complaint not found"); // another patient's complaint
  });
});

describe("the consultation fee goes with it", () => {
  const fee = (on: boolean) => w.as(w.OWN, (db) => changeSetting(db, on ? { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya" } : { key: "SET-6", branchId: null, restore: true, reason: "Kembali" }));
  it("linked care and an approved touch-up waive it; a gift only when its approval names it", async () => {
    await fee(true);
    try {
      const waiver = async (v: string) => (await w.as(w.FO, (db) => getConsultationFee(db, v))).waiver;
      const a = await w.visitWith(await w.patient(w.A, w.A.b1), w.A.b1, [w.facialV]);
      const pa = (await sql(`select patient_id p from visits where id = $1`, [a.v]))[0].p as string;
      await mark(a.v, a.items[0], await complaintOf(pa));
      const e = await start(a.v, a.items[0]);
      await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
      expect(await close(a.v)).toBe("ok");
      expect(await waiver(a.v)).toBe("free_work");

      const pid = await w.patient(w.A, w.A.b1);
      const orig = await paidFacial(pid);
      const t = await w.visitWith(pid, w.A.b1, [w.facialV]);
      const b = await bill(w.FO, pid, [{ item: w.facial, discount: 600_000, why: touch(orig) }], t.v);
      expect((await w.as(w.FO, (db) => kasirQueue(db))).consultation_due.some((x) => x.visit_id === t.v)).toBe(false); // nobody bills it while the request waits
      expect(await close(t.v)).toBe("ERR_VERSION_CONFLICT:unpaid_bill");
      expect(await decide(w.MGR, b.line.ap!)).toBe("ok");
      expect(await close(t.v)).toBe("ok");
      expect(await waiver(t.v)).toBe("free_work");

      for (const waiveFee of [false, true]) {
        const p = await w.patient(w.A, w.A.b1);
        const g = await w.visitWith(p, w.A.b1, [w.facialV]);
        const x = await bill(w.FO, p, [{ item: w.facial, discount: 600_000, why: { reason: "hadiah", waiveFee } }], g.v);
        if (waiveFee) expect((await sql(`select request_reason r from approvals where id = $1`, [x.line.ap]))[0].r).toBe("Hadiah. Biaya konsultasi kunjungan ini ikut gratis");
        expect(await decide(w.OWN, x.line.ap!)).toBe("ok");
        expect(await close(g.v)).toBe(waiveFee ? "ok" : "ERR_VERSION_CONFLICT:consultation_fee_due");
      }
    } finally { await fee(false); }
  });
});

describe("who may not", () => {
  it("wrong role, wrong branch, another clinic", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const c = await complaintOf(pid);
    expect(await code(mark(v, items[0], c, THR))).toBe("ERR_FORBIDDEN");
    expect(await code(mark(v, items[0], c, w.FO))).toBe("ERR_FORBIDDEN");
    expect(await code(mark(v, items[0], c, NURB2))).toBe("ERR_NOT_FOUND");
    expect(await code(mark(v, items[0], c, BDOC))).toBe("ERR_NOT_FOUND");
    for (const [p, r] of [[w.FO, "ERR_FORBIDDEN"], [NURB2, "ERR_NOT_FOUND"], [BDOC, "ERR_NOT_FOUND"]] as const) {
      expect(await code(w.as(p, (db) => freeCare(db, v)))).toBe(r);
      expect(await code(w.as(p, (db) => withdrawFreeCare(db, key(), v, items[0])))).toBe(r);
    }
    expect(await code(w.as(w.DOC, (db) => touchUpOptions(db, pid)))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(BFO, (db) => touchUpOptions(db, pid)))).toBe("ERR_NOT_FOUND");
    for (const p of [w.FO, w.MGR, w.FIN, w.DOC]) expect(await code(w.as(p, (db) => freeWork(db, dayAt(), dayAt())))).toBe("ERR_FORBIDDEN");
    expect(await w.as(w.BOWN, (db) => freeWork(db, dayAt(-1), dayAt(1)))).toEqual([]);
    expect(await code(w.as(w.BOWN, (db) => freeWork(db, dayAt(), dayAt(), w.A.b1)))).toBe("ERR_NOT_FOUND");
    expect(await w.as(w.AU, (db) => freeWork(db, dayAt(-1), dayAt(1)))).not.toEqual([]);
    for (const t of ["line_discount_reasons", "visit_free_items"]) for (const p of [w.BOWN, BDOC]) expect((await w.as(p, (db) => db.query(`select 1 from ${t}`))).rowCount).toBe(0);
    expect((await w.as(w.FO, (db) => db.query(`select 1 from visit_free_items`))).rowCount).toBe(0); // the desk never reads why
    expect((await w.as(w.FO2, (db) => db.query(`select 1 from line_discount_reasons`))).rowCount).toBe(0);
  });
});
