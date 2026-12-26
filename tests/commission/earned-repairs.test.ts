// Repairs of P10 (0255) found by attacking it: the performer of a package session keeps within what the sales commission leaves, in whatever order things
// happen; a seller who is also a BC may name herself on the package she sells, and nowhere else; one waiting request per bill; a merge never moves the
// new-patient commission to somebody else; after a signed correction the note belongs to who the record names; the approver can open what is decided.
// Also: day border in the branch's zone, the same click twice at once, a paid batch, a write-off. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { attributeSale, correctPerformer, createRule, decideRuleVersion, markBatchPaid, myCommission, openBatch, performerTasks, type RuleValue, submitBatch } from "../../src/modules/commission/commission";
import { mergePatients, unmergePatients } from "../../src/modules/patients/merge/merge";
import { answerReversal, requestReversal, sessionReversal } from "../../src/modules/packages/reversal";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { correctRecordPerformer } from "../../src/modules/treatment/performer";
import { notesDue, signNote, visitRecord } from "../../src/modules/treatment/record";
import { shownSubject } from "../support/approval-subject";
import { stepUpForTests } from "../support/step-up";
import { key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let REG: P; let RO: P; let DOC2: P; let BC2: P;
const STEP = stepUpForTests();
const TRF = { bank: "BCA", reference: "TRF-11" };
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
  REG = await w.person(w.A, "fo_cashier", w.A.b1); RO = await w.person(w.A, "records_officer", w.A.b1); DOC2 = await w.person(w.A, "doctor", w.A.b1); BC2 = await w.person(w.A, "bc", w.A.b1);
  await sql(`insert into staff_roles (tenant_id, staff_id, role) values ($1, $2, 'bc')`, [w.A.tenantId, w.FO.staffId]); // the cashier is also a BC
  await rule("closing_bc", { kind: "percent", basisPoints: 1000 }); await rule("new_patient", { kind: "percent", basisPoints: 100 }); await rule("performer", { kind: "fixed", fixedAmount: 50_000 });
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
async function bill(pid: string, closing: P | null = null) {
  const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
  await w.as(w.FO, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }], closingBcId: closing?.staffId ?? null, guidingBcId: null }));
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
  return { v, planItem: items[0], invoiceId };
}
const pay = (invoice: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), invoice, [{ method: "transfer", amount, details: TRF }]));
const treat = async (s: { v: string; planItem: string }, by: P = w.DOC) => {
  const { executionId } = await w.as(by, (db) => startTreatment(db, key(), s.v, { planItemId: s.planItem, performerId: by.staffId, identityConfirmed: true }));
  await w.as(by, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
  return executionId;
};
const approvalOf = async (correction: string) => (await sql(`select approval_id a from commission_performer_corrections where id = $1`, [correction]))[0].a as string;

describe("a package session and the sales commission of its package", () => {
  it("the performer never gets more than the session leaves, also when the BC is named after the session", async () => {
    const item = await w.packageItem("RP-1", 100_000, [{ serviceItemId: w.facial, count: 2 }]); // 50.000 a session
    const pid = await person(w.OWN);
    const s = await w.sell(w.FO, pid, item, 100_000);
    const { executionId: e } = await w.perform(pid, s.pkg);
    expect(await net(w.DOC, "performer", "c.source_id", e)).toBe(50_000);
    await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId, reason: "Lupa dipilih saat menjual" }));
    expect(await net(w.BC, "closing_bc", "l.invoice_id", s.invoiceId)).toBe(10_000);
    expect(await net(w.DOC, "performer", "c.source_id", e)).toBe(45_000);
  });
});

describe("naming a BC", () => {
  it("a cashier who is also a BC sells a package in her own name; on a bill of a visit, or once money came in, that waits", async () => {
    const item = await w.packageItem("RP-2", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const own = await w.sell(w.FO, await person(), item);
    expect((await w.as(w.FO, (db) => attributeSale(db, key(), own.invoiceId, { closingBcId: w.FO.staffId }))).state).toBe("active");
    const paid = await w.sell(w.FO, await person(), item, 1_000_000);
    expect((await w.as(w.FO, (db) => attributeSale(db, key(), paid.invoiceId, { closingBcId: w.FO.staffId, reason: "Saya yang menjual" }))).state).toBe("pending_approval");
    const other = await w.sell(REG, await person(), item); // somebody else's sale
    expect((await w.as(w.FO, (db) => attributeSale(db, key(), other.invoiceId, { closingBcId: w.FO.staffId, reason: "Saya yang menjual" }))).state).toBe("pending_approval");
    const visit = await bill(await person());
    expect((await w.as(w.FO, (db) => attributeSale(db, key(), visit.invoiceId, { closingBcId: w.FO.staffId, reason: "Saya yang membantu" }))).state).toBe("pending_approval");
  });
  it("while a request waits nothing else is named on that bill, so the decision cannot wipe it", async () => {
    const s = await bill(await person());
    await pay(s.invoiceId, 600_000);
    await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.FO.staffId, reason: "Saya yang membantu" }));
    expect(await why(w.as(REG, (db) => attributeSale(db, key(), s.invoiceId, { guidingBcId: BC2.staffId, reason: "Lupa diisi" })))).toBe("ERR_VERSION_CONFLICT:attribution_pending");
    expect(await why(w.as(w.MGR, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.MGR.staffId, reason: "Lupa diisi" })))).toMatch(/not_a_bc|attribution_pending/);
  });
  it("the day of the sale ends at midnight in the branch's zone", async () => {
    const at = async (local: string) => {
      const s = await bill(await person());
      await paused(["invoices"], () => sql(`update invoices i set issued_at = (${local}) at time zone b.timezone from branches b where b.id = i.branch_id and i.id = $1`, [s.invoiceId]));
      return (await w.as(REG, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId, reason: "Lupa diisi" }))).state;
    };
    const today = `date_trunc('day', now() at time zone b.timezone)`;
    expect(await at(today)).toBe("active");
    expect(await at(`${today} - interval '1 second'`)).toBe("pending_approval");
  });
  it("the same click twice at once stores one", async () => {
    const s = await bill(await person());
    const k = key();
    const go = () => w.as(REG, (db) => attributeSale(db, k, s.invoiceId, { closingBcId: w.BC.staffId }));
    const [a, b] = await Promise.all([go(), go()]);
    expect(a.attributionId).toBe(b.attributionId);
  });
});

describe("a merged patient who pays the rest later", () => {
  it("nobody else gets the new-patient commission", async () => {
    const old = await person(w.FO, "Pasien Lama"); const dup = await person(REG, "Pasien Ganda");
    const s = await bill(dup);
    await pay(s.invoiceId, 200_000);
    expect(await net(REG, "new_patient", "l.invoice_id", s.invoiceId)).toBe(2_000);
    const merge = await w.as(RO, (db) => mergePatients(db, key(), old, dup, "Orang yang sama"));
    await pay(s.invoiceId, 400_000);
    expect(await net(REG, "new_patient", "l.invoice_id", s.invoiceId)).toBe(0);
    expect(await net(w.FO, "new_patient", "l.invoice_id", s.invoiceId)).toBe(0);
    await sql(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [s.v]);
    await w.as(RO, (db) => unmergePatients(db, key(), merge.mergeId, "Ternyata dua orang"));
    expect(await net(REG, "new_patient", "l.invoice_id", s.invoiceId)).toBe(6_000);
  });
});

describe("after the signed correction of the performer", () => {
  const corrected = async () => {
    const s = await bill(await person(w.OWN));
    await pay(s.invoiceId, 600_000);
    const e = await treat(s);
    await w.as(w.DOC, (db) => correctRecordPerformer(db, key(), e, DOC2.staffId, "Salah pilih nama", STEP));
    return { ...s, e };
  };
  it("the treatment note is asked of, and signed by, who the record names", async () => {
    const s = await corrected();
    const due = async (p: P) => (await w.as(p, (db) => notesDue(db))).some((x) => x.execution_id === s.e);
    expect([await due(w.DOC), await due(DOC2)]).toEqual([false, true]);
    const sign = (p: P) => w.as(p, (db) => signNote(db, key(), s.e, "Tindakan selesai tanpa kendala.", STEP));
    expect(await why(sign(w.DOC))).toBe("ERR_FORBIDDEN:performer_only");
    expect((await w.as(DOC2, (db) => visitRecord(db, s.v))).items[0]).toMatchObject({ may: "sign" });
    expect(await why(sign(DOC2))).toBe("ok");
  });
  it("the approver gets the bill to open; for a session without a bill, the patient", async () => {
    const s = await corrected();
    const { correctionId } = await w.as(w.MGR, (db) => correctPerformer(db, key(), s.e, DOC2.staffId, "Sesuai rekam medis"));
    const view = await w.as(w.OWN, async (db) => shownSubject(db, "owner", await approvalOf(correctionId)));
    expect(JSON.stringify(view)).toContain(`/kasir/${s.invoiceId}`);
    const pid = await person(w.OWN);
    const p = await w.sell(w.FO, pid, await w.packageItem("RP-3", 1_200_000, [{ serviceItemId: w.facial, count: 2 }]), 1_200_000);
    const { executionId } = await w.perform(pid, p.pkg);
    await w.as(w.DOC, (db) => correctRecordPerformer(db, key(), executionId, DOC2.staffId, "Salah pilih nama", STEP));
    const c = await w.as(w.MGR, (db) => correctPerformer(db, key(), executionId, DOC2.staffId, "Sesuai rekam medis"));
    expect(JSON.stringify(await w.as(w.OWN, async (db) => shownSubject(db, "owner", await approvalOf(c.correctionId))))).toContain(`/pasien/${pid}`);
  });
  it("a session to be given back: the question goes to who the record names, not to the first", async () => {
    const pid = await person(w.OWN);
    const p = await w.sell(w.FO, pid, await w.packageItem("RP-5", 1_200_000, [{ serviceItemId: w.facial, count: 2 }]), 1_200_000);
    const { executionId, sessionId } = await w.perform(pid, p.pkg);
    await w.as(w.DOC, (db) => correctRecordPerformer(db, key(), executionId, DOC2.staffId, "Salah pilih nama", STEP));
    const { reversalId } = await w.as(w.FO, (db) => requestReversal(db, key(), sessionId, "Sesi tercatat pada pasien yang salah"));
    expect(await sql(`select recipient_staff_id s from notifications where subject_id = $1 and type = 'session_reversal_asked'`, [sessionId])).toEqual([{ s: DOC2.staffId }]);
    const answer = (by: P) => why(w.as(by, (db) => answerReversal(db, key(), reversalId, true, "Saya tidak merawat pasien ini")));
    expect(await answer(w.DOC)).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await answer(DOC2)).toBe("ok");
    expect(JSON.stringify(await w.as(w.OWN, (db) => sessionReversal(db, sessionId)))).toContain(`"performer":"${(await sql(`select display_name n from staff where id = $1`, [DOC2.staffId]))[0].n}"`);
  });
  it("asked twice at once: one request; decided while the record changed again: refused, and it can be rejected", async () => {
    const s = await corrected();
    const k = key();
    const ask = () => w.as(w.MGR, (db) => correctPerformer(db, k, s.e, DOC2.staffId, "Sesuai rekam medis"));
    const [a, b] = await Promise.all([ask(), ask()]);
    expect(a.correctionId).toBe(b.correctionId);
    await w.as(DOC2, (db) => correctRecordPerformer(db, key(), s.e, w.DOC.staffId, "Ternyata benar yang pertama", STEP));
    const ap = await approvalOf(a.correctionId);
    expect(await why(w.as(w.OWN, (db) => decideApproval(db, ap, true)))).toBe("ERR_VERSION_CONFLICT:record_differs");
    await w.as(w.OWN, (db) => decideApproval(db, ap, false, "Rekam medis sudah kembali"));
    expect(await net(w.DOC, "performer", "c.source_id", s.e)).toBe(50_000);
    expect((await w.as(w.MGR, (db) => performerTasks(db))).some((x) => x.execution_id === s.e)).toBe(false);
  });
  it("commission already paid out: the batch stays, the first is asked back in the next one", async () => {
    const s = await corrected();
    await paused(["commission_entitlements"], () => sql(`update commission_entitlements set accrued_at = date_trunc('month', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' - interval '5 days'`));
    const period = (await sql(`select to_char((now() at time zone 'Asia/Jakarta') - interval '1 month', 'YYYY-MM') p`))[0].p as string;
    const { batchId } = await w.as(w.FIN, (db) => openBatch(db, key(), period));
    await w.as(w.FIN, (db) => submitBatch(db, key(), batchId));
    const ap = (await sql(`select approval_id a from payout_batches where id = $1`, [batchId]))[0].a as string;
    await w.as(w.OWN, (db) => decideApproval(db, ap, true));
    await w.as(w.FIN, (db) => markBatchPaid(db, key(), batchId, "transfer"));
    const lines = () => sql(`select staff_id, gross, adjustments, net_payable from payout_batch_lines where batch_id = $1 order by staff_id`, [batchId]);
    const before = await lines();
    // F11 (0474): each person who is paid hears it once, nobody else does; the notice opens the own slip
    const told = () => sql(`select recipient_staff_id s from notifications where type = 'commission_paid' and subject_id = $1 order by 1`, [batchId]);
    expect((await told()).map((x) => x.s)).toEqual(before.filter((l) => Number(l.net_payable) > 0).map((l) => l.staff_id));
    await w.as(w.FIN, (db) => markBatchPaid(db, key(), batchId, "transfer"));
    expect(await told()).toHaveLength(before.length);
    // earned two months before, paid with last month's batch: the month itself says so
    const older = (await sql(`select to_char((now() at time zone 'Asia/Jakarta') - interval '2 months', 'YYYY-MM') p`))[0].p as string;
    const mine = (month: string) => w.as(w.DOC, async (db) => (await myCommission(db, month)).paid_with);
    expect(await mine(older)).toEqual([]);
    await paused(["commission_entitlements"], () => sql(`update commission_entitlements set accrued_at = accrued_at - interval '31 days' where staff_id = $1`, [w.DOC.staffId]));
    const line = before.find((l) => l.staff_id === w.DOC.staffId)!;
    expect(await mine(older)).toEqual([{ period, state: "paid", amount: Number(line.gross) }]);
    expect(await mine(period)).toEqual([]);
    await paused(["commission_entitlements"], () => sql(`update commission_entitlements set accrued_at = accrued_at + interval '31 days' where staff_id = $1`, [w.DOC.staffId]));
    const { correctionId } = await w.as(w.FIN, (db) => correctPerformer(db, key(), s.e, DOC2.staffId, "Sesuai rekam medis"));
    await w.as(w.OWN, async (db) => decideApproval(db, await approvalOf(correctionId), true));
    expect(await lines()).toEqual(before);
    expect(await sql(`select amount::int, cause, after_payout from commission_adjustments a where fact_id = $1`, [correctionId])).toEqual([{ amount: -50_000, cause: "performer_correction", after_payout: true }]);
    expect(await net(DOC2, "performer", "c.source_id", s.e)).toBe(50_000);
  });
  it("a bill from before 0255: the amount moves whole, as the old rules gave it", async () => {
    const s = await bill(await person(w.OWN));
    await paused(["commission_rule_versions"], () => sql(`update commission_rule_versions set effective_from = now() - interval '10 days'`)); // the rules stood before that
    await paused(["invoices"], () => sql(`update invoices set issued_at = commission_earned_from() - interval '1 hour' where id = $1`, [s.invoiceId]));
    await pay(s.invoiceId, 600_000);
    const e = await treat(s);
    await w.as(w.DOC, (db) => correctRecordPerformer(db, key(), e, DOC2.staffId, "Salah pilih nama", STEP));
    const { correctionId } = await w.as(w.MGR, (db) => correctPerformer(db, key(), e, DOC2.staffId, "Sesuai rekam medis"));
    await w.as(w.OWN, async (db) => decideApproval(db, await approvalOf(correctionId), true));
    expect([await net(w.DOC, "performer", "c.source_id", e), await net(DOC2, "performer", "c.source_id", e)]).toEqual([0, 50_000]);
  });
});

describe("a very large sale", () => {
  it("Rp900 billion: exact to the rupiah, the session keeps its performer amount", async () => {
    const pid = await person(w.OWN);
    const s = await w.sell(w.FO, pid, await w.packageItem("RP-4", 900_000_000_000, [{ serviceItemId: w.facial, count: 2 }]));
    await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId }));
    await pay(s.invoiceId, 900_000_000_000);
    const { executionId } = await w.perform(pid, s.pkg);
    expect(await net(w.BC, "closing_bc", "l.invoice_id", s.invoiceId)).toBe(90_000_000_000);
    expect(await net(w.DOC, "performer", "c.source_id", executionId)).toBe(50_000);
  });
});
