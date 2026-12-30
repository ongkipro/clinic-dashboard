// Outside review of the money parts nobody had read (REVIEW-e-money.md of the working notes): each test is the failing sequence of one finding. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approvalSubject } from "../../src/modules/approvals/inbox";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { cancelPayment, correctMethod } from "../../src/modules/cashier/corrections/corrections";
import { receiveDeposit, refundDepositForClinic } from "../../src/modules/cashier/deposits/deposits";
import { issueKasirInvoice, type KasirLine, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { settlementDesk } from "../../src/modules/accounting/cash/bank";
import { payRefund, refundOptions, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { unitLimit } from "../../src/app/(app)/piutang/refund-limit";
import { reversible } from "../../src/app/(app)/piutang/refund-model";
import { refundDetail, requestPayout, takeOffLine } from "../../src/modules/cashier/refunds/refunds";
import { promoBillTerms } from "../../src/modules/promo/offers";
import { createPromoCode } from "../../src/modules/promo/promo";
import { publish } from "../../src/modules/catalog/catalog";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord } from "../../src/modules/clinical/records/records";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { cancelPackage, decideSubstitution, requestSubstitution, reserveSession, topUpBalance } from "../../src/modules/packages/packages";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry";
import { packageExtension, restorePackage } from "../../src/modules/packages/extension";
import { answerReversal, decideReversal, requestReversal } from "../../src/modules/packages/reversal";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { refusalParts, refuseTreatment } from "../../src/modules/clinical/consent/refusal";
import { refusalText } from "../../src/modules/clinical/consent/refusal-text";
import { png } from "../support/png";
import { changeSetting } from "../../src/modules/settings/settings";
import { checkIn, closeVisit } from "../../src/modules/visits/visits";
import { stepUpForTests } from "../support/step-up";
import { forfeitTerms } from "./dp-forfeit";
import { dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let laserPack: string; let facialPack: string;
const DP = 200_000;
let dpService: { version: string; item: string }; let peel: { version: string; item: string }; let mask: { version: string; item: string };
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const cash = (amount: number) => ({ method: "cash" as const, amount, cashTendered: amount });
async function bill(pid: string, ls: KasirLine[], tenders: object[], v?: string) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), v ? { patientId: pid, visitId: v } : { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, ls));
  if (tenders.length) await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, tenders as never));
  const lines = await sql(`select id from invoice_lines where invoice_id = $1 order by created_at, id`, [invoiceId]);
  const payments = await sql(`select id, receipt_id from payments where invoice_id = $1 order by seq`, [invoiceId]);
  return { invoiceId, line: lines[0].id as string, payment: payments[0]?.id as string };
}
const correct = (by: P, payment: string, method: "cash" | "qris_manual" | "transfer", details?: Record<string, string>) =>
  w.as(by, (db) => correctMethod(db, key(), payment, { method, details, reason: "Salah tekan metode" }));
const approve = async (by: P, correction: string) => {
  const a = (await sql(`select approval_id from payment_method_corrections where id = $1`, [correction]))[0].approval_id as string;
  return w.as(by, (db) => decideApproval(db, a, true));
};
const accept = async (requestId: string) => {
  const r = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
  if (r.state !== "approved") throw new Error("not approved");
  return r.item_id;
};
const change = async (v: string, target: string, version: string) => {
  const planId = (await sql(`select plan_id from plan_items where id = $1`, [target]))[0].plan_id as string;
  const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "substitution", planId, catalogVersionId: version, stage: 2, qty: 1, reason: "Diganti dokter", targetItemId: target }));
  return accept(requestId);
};
// an appointment of the service with a DP, written as the schedule would have (its guard is off for this one statement); one that is checked in
// starts now: a minute ahead is tomorrow's at 23:59, and check-in refuses it (not_today)
const appointment = async (pid: string, startsIn: string) => {
  await w.h.admin.query(`alter table appointments disable trigger appointments_guard`);
  try {
    return (await sql(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as, created_at)
      values ($1, $2, $3, $4, $5, date_trunc('minute', now()) + $7::interval, date_trunc('minute', now()) + $7::interval + interval '1 minute', 'booked', 'phone', $6, 'fo_cashier', now()) returning id`,
      [w.A.tenantId, w.A.b1, pid, dpService.version, w.DOC.staffId, w.FO.staffId, startsIn]))[0].id as string;
  } finally { await w.h.admin.query(`alter table appointments enable always trigger appointments_guard`); }
};
const at = async (v: string, id: string) => (await sql(`select (package_covering_session(v.tenant_id, v.id, $2)).id s, treatment_payment_blocker(v, $2) b from visits v where v.id = $1`, [v, id]))[0];

beforeAll(async () => {
  w = await packageWorld();
  laserPack = await w.packageItem("EM-LAS", 1_200_000, [{ serviceItemId: w.laser, count: 1 }]);
  facialPack = await w.packageItem("EM-FAC", 600_000, [{ serviceItemId: w.facial, count: 1 }]);
  const dp = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "EM-DP" }, {
    name: "Laser DP", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    booking_dp_enabled: true, booking_dp_amount: DP,
  } as never, "Layanan baru"));
  if (dp.approvalId) await w.as(w.FH, (db) => decideApproval(db, dp.approvalId!, true));
  dpService = { version: dp.versionId, item: dp.itemId };
  const service = async (code: string, name: string) => {
    const p = await w.as(w.OWN, (db) => publish(db, { kind: "service", code }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
      indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }],
    } as never, "Layanan baru"));
    if (p.approvalId) await w.as(w.FH, (db) => db.query("select approval_decide($1, true, null)", [p.approvalId]));
    return { version: p.versionId, item: p.itemId };
  };
  peel = await service("EM-PEEL", "Peeling"); mask = await service("EM-MASK", "Masker");
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
  await w.as(w.OWN, forfeitTerms);
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya konsultasi" }));
}, 300_000);
afterAll(() => w?.close());

describe("what the approver reads of a refund", () => {
  it("money refund that brings the consultation fee back: the money that leaves, as the refund itself says", async () => {
    const serum = (await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "EM-SRM" }, { name: "Serum", tax_category: "non_object", tax_basis: "Barang", normal_price: 333_000 } as never, "Produk"))).itemId;
    const pid = await w.patient(w.A, w.A.b1);
    const v = await w.visit(pid, w.A.b1);
    const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), v));
    await w.as(w.DOC, (db) => signRecord(db, key(), examId, stepUpForTests()));
    const b = await bill(pid, [{ itemId: serum, quantity: 1 }], [cash(333_000)], v);
    await w.as(w.FO, (db) => closeVisit(db, key(), v));
    const r = await w.as(w.FO, (db) => requestRefund(db, key(), b.line, { amount: 333_000, destination: "cash", reason: "Tidak cocok" }));
    const own = await w.as(w.MGR, (db) => refundDetail(db, r.refund_id));
    expect([own.fee, own.money, own.cash]).toEqual([150_000, 183_000, 183_000]);
    const s = await w.as(w.MGR, (db) => approvalSubject(db, own.approval_id!));
    expect(s).toMatchObject({ money: 183_000, cash: 183_000, fee: 150_000 });
  });
});

describe("a payment whose method is being corrected", () => {
  it("the DP is not given back in the wrong way while its correction waits", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const apt = await appointment(pid, "3 days");
    const d = (await w.as(w.FO, (db) => receiveDeposit(db, key(), apt, { method: "cash", cashTendered: DP }))).deposit_id;
    const y = (await sql(`select y.id from payments y join booking_deposits d on d.receipt_id = y.receipt_id where d.id = $1`, [d]))[0].id as string;
    const { correctionId } = await correct(w.FO, y, "transfer", { reference: "TRF-EM-1" });
    const back = (method: "cash" | "transfer") => w.as(w.MGR, (db) => refundDepositForClinic(db, key(), d, { method, reason: "Dokter sakit", ...(method === "transfer" ? { details: { bank: "BCA", reference: "TRF-EM-2" } } : {}) }));
    expect(await why(back("cash"))).toBe("ERR_VERSION_CONFLICT:correction_pending");
    await approve(w.MGR, correctionId);
    expect(await why(back("cash"))).toBe("ERR_VERSION_CONFLICT:not_paid_in_cash");
    expect(await why(back("transfer"))).toBe("ok");
  });
  it("a refund of a bill waits for the correction too", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], [cash(600_000)]);
    const { correctionId } = await correct(w.FO, b.payment, "transfer", { reference: "TRF-EM-3" });
    const ask = () => w.as(w.FO, (db) => requestRefund(db, key(), b.line, { amount: 600_000, destination: "cash", reason: "Batal" }));
    expect(await why(ask())).toBe("ERR_VERSION_CONFLICT:correction_pending");
    await approve(w.MGR, correctionId);
    const r = await ask();
    expect((await w.as(w.MGR, (db) => refundDetail(db, r.refund_id))).cash).toBe(0);
  });
  it("the balance is not paid out while the way its top-up was paid is being corrected", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, cash(400_000) as never));
    const y = (await sql(`select y.id from payments y join balance_top_ups t on t.receipt_id = y.receipt_id where t.patient_id = $1`, [pid]))[0].id as string;
    const { correctionId } = await correct(w.FO, y, "transfer", { reference: "TRF-EM-4" });
    const out = () => w.as(w.FO, (db) => requestPayout(db, key(), pid, null, { amount: 400_000, cause: "patient", reason: "Diambil pasien" }));
    expect(await why(out())).toBe("ERR_VERSION_CONFLICT:correction_pending");
    await approve(w.MGR, correctionId);
    expect(await why(out())).toBe("ok");
  });
  it("two payments whose QRIS and cash were swapped can both be corrected", async () => {
    const one = await bill(await w.patient(w.A, w.A.b1), [{ itemId: w.facial, quantity: 1 }], [{ method: "qris_manual", amount: 600_000, details: { reference: "RRNEM00001" } }]);
    const two = await bill(await w.patient(w.A, w.A.b1), [{ itemId: w.facial, quantity: 1 }], [cash(600_000)]);
    expect(await why(correct(w.FO, two.payment, "qris_manual", { reference: "RRNEM00001" }))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    await approve(w.MGR, (await correct(w.FO, one.payment, "cash")).correctionId);
    await approve(w.MGR, (await correct(w.FO, two.payment, "qris_manual", { reference: "rrnem00001" })).correctionId);
    expect(await why(correct(w.FO, one.payment, "qris_manual", { reference: "RRNEM00001" }))).toBe("ERR_INVALID_INPUT:qris_reference_used");
  });
});

const give = async (v: string, id: string) => {
  const planId = (await sql(`select plan_id from plan_items where id = $1`, [id]))[0].plan_id as string;
  const t = await w.as(w.DOC, (db) => consentText(db, v, planId));
  await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: id, performerId: w.DOC.staffId, identityConfirmed: true }));
  await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
};

describe("a chosen treatment changed to another service, one unit of the first service on the bill", () => {
  it.each([0, 1])("the session of the new service pays the changed one, the bill the other (changed: %s)", async (no) => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, laserPack, 1_200_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    await bill(pid, [{ itemId: w.facial, quantity: 1 }], [cash(600_000)], v);
    const changed = await change(v, items[no], w.laserV);
    const session = (await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v))).sessionId;
    expect(await at(v, changed)).toEqual({ s: session, b: null });
    expect(await at(v, items[1 - no])).toEqual({ s: null, b: null });
    // whichever is done first, both can be done and the session is used
    await give(v, changed);
    await give(v, items[1 - no]);
    expect((await sql(`select state from package_sessions where id = $1`, [session]))[0].state).toBe("redeemed");
  });
  it("changed before the bill, both services on the bill, the changed one done: the session stays with the added one", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, facialPack, 600_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    const changed = await change(v, items[1], w.laserV);
    await bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: w.laser, quantity: 1 }], [cash(1_800_000)], v);
    const planId = (await sql(`select plan_id from plan_items where id = $1`, [items[0]]))[0].plan_id as string;
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "addition", planId, catalogVersionId: w.facialV, stage: 1, qty: 1, reason: "Pasien ingin sekalian" }));
    const added = await accept(requestId);
    const session = (await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v))).sessionId;
    expect(await at(v, added)).toEqual({ s: session, b: null }); // before anything is given, too
    await give(v, changed);
    expect(await at(v, added)).toEqual({ s: session, b: null });
    expect(await at(v, items[0])).toEqual({ s: null, b: null });
  });
});

describe("two chosen treatments, one changed before the bill, no package", () => {
  it.each([0, 1])("both paid: after the changed one is done the other can still start (changed: %s)", async (no) => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    const changed = await change(v, items[no], w.laserV);
    await bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: w.laser, quantity: 1 }], [cash(1_800_000)], v);
    await give(v, changed);
    expect(await at(v, items[1 - no])).toEqual({ s: null, b: null });
    await give(v, items[1 - no]);
  });
  it("changed after the bill: its first unit is used, and the unit of the other one stays", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    await bill(pid, [{ itemId: w.facial, quantity: 2 }], [cash(1_200_000)], v);
    const changed = await change(v, items[0], w.laserV);
    await give(v, changed);
    await give(v, items[1]);
  });
});

describe("a promo code that asks for one way of paying, with a minimum", () => {
  it("one of two units taken off: the payment still has to reach the minimum", async () => {
    const mk = await w.person(w.A, "marketing");
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    await w.as(mk, (db) => createPromoCode(db, key(), "EM-MIN", 5, { validFrom: day(-1), validTo: day(30), discountKind: "rupiah", discountValue: 1, itemIds: [w.laser], payMethod: "edc", payBank: "BCA", minSpend: 1_200_000 } as never));
    const pid = await w.patient(w.A, w.A.b1);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 2 }, { itemId: w.laser, quantity: 1, promoCode: "EM-MIN" } as never], []);
    const terms = async () => (await w.as(w.FO, (db) => promoBillTerms(db, b.invoiceId)))[0].amount;
    expect(await terms()).toBe(1_200_000);
    const facial = (await sql(`select id from invoice_lines where invoice_id = $1 and item_id = $2`, [b.invoiceId, w.facial]))[0].id as string;
    await w.as(w.FO, (db) => takeOffLine(db, key(), facial, { quantity: 1, cause: "patient", reason: "Batal satu" } as never));
    expect(await terms()).toBe(1_200_000);
  });
});

describe("receipt_drop_field", () => {
  it.each([["PPN {{y}} · Total {{x}}", "Total {{x}}"], ["Total {{x}} · PPN {{y}}", "Total {{x}}"], ["A {{x}} | PPN {{y}} | B {{z}}", "A {{x}} | B {{z}}"], ["Judul\nPPN {{y}}", "Judul"], ["Total {{x}} (termasuk PPN {{y}})", "Total {{x}}"], ["Total {{x}} (PPN {{y}}, NPWP {{z}})", "Total {{x}} (NPWP {{z}})"],
    ["Subtotal (Diskon {{x}}) · PPN {{y}}", "Subtotal (Diskon {{x}})"], ["(PPN {{y}}) · Total {{x}}", "Total {{x}}"], ["Total {{x}} · (PPN {{y}})", "Total {{x}}"], ["Subtotal {{s}} · (PPN {{y}}) · Total {{x}}", "Subtotal {{s}} · Total {{x}}"],
    ["Total {{x}} (PPN {{y}} · Diskon {{d}}) (PPN {{y}} · Biaya {{b}})", "Total {{x}} (Diskon {{d}}) (Biaya {{b}})"], ["Total {{x}} (PPN {{y}} · {{y}})", "Total {{x}}"], ["Total {{x}} PPN (11%) {{y}}", "Total {{x}}"], ["Total {{x}} · PPN {{y}} (11%)", "Total {{x}}"], ["PPN {{y}} (11%) · Total {{x}}", "Total {{x}}"], ["Total {{x}} (NPWP {{z}} · PPN {{y}})", "Total {{x}} (NPWP {{z}})"],
    ["Total {{x}} (lunas) · PPN {{y}}", "Total {{x}} (lunas)"], ["{{c}} · Klinik Utama · NPWP {{y}}", "{{c}} · Klinik Utama"], ["Klinik Sehat · NPWP {{y}} · {{b}}", "Klinik Sehat · {{b}}"]])("%s", async (body, left) => {
    expect((await sql(`select receipt_drop_field($1, 'y') r`, [body]))[0].r).toBe(left);
  });
});

describe("paylater money on the balance", () => {
  it("goes back at the branch that took it, whose payout the provider nets", async () => {
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode: ["tunai", "qris", "edc", "transfer", "saldo", "paylater"], provider: "mock", link_jam: 24 }, reason: "Uji paylater" }));
    const pid = await w.patient(w.A, w.A.b1);
    const open = async () => (await w.as(w.FIN, (db) => settlementDesk(db, { from: dayAt(), to: dayAt(), branchId: null }))).open.filter((o) => o.method === "paylater");
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, { method: "paylater", amount: 400_000, details: { provider: "Kredivo", reference: "KRD-EM-1" } } as never));
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, cash(100_000) as never));
    const ask = (by: P, amount: number) => w.as(by, (db) => requestPayout(db, key(), pid, null, { amount, cause: "patient", reason: "Pasien batal" }));
    expect(await why(ask(w.FO2, 400_000))).toContain("paylater_other_branch");
    const q = await ask(w.FO, 400_000);
    await ask(w.FO2, 100_000); // the rest is asked anywhere
    await w.as(w.OWN, (db) => decideApproval(db, q.approval_id!, true));
    await w.as(w.FO, (db) => payRefund(db, key(), q.refund_id, "paylater", { reference: "KRD-EM-BALIK" }));
    expect(await open()).toEqual([]);
  });
});

// second reading of 0471
describe("changed treatments and the unit each one uses", () => {
  const visit = async (versions: string[]) => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, versions);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    return { pid, v, items };
  };
  const refund = async (invoiceId: string, item: string, amount: number) => {
    const line = (await sql(`select id from invoice_lines where invoice_id = $1 and item_id = $2`, [invoiceId, item]))[0].id as string;
    await w.as(w.FO, (db) => requestRefund(db, key(), line, { amount, destination: "balance", reason: "Pasien batal", cause: "patient" } as never));
  };
  const free = async (v: string, id: string) => (await at(v, id)).b;

  it("done on its own unit while the one chosen as that service was not billed: a session for that one frees nothing else", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, laserPack, 1_200_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.laserV, w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    const changed = await change(v, items[0], w.laserV);
    await bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: w.laser, quantity: 1 }], [cash(1_800_000)], v);
    await give(v, changed);
    await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v));
    await give(v, items[1]);
    await give(v, items[2]);
  });
  it("without a confirmed choice, changed after the bill: it uses the unit it was billed as", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.laserV]);
    await bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: w.laser, quantity: 1 }], [cash(1_800_000)], v);
    const changed = await change(v, items[0], w.laserV);
    await give(v, changed);
    expect(await free(v, items[1])).toBeNull();
  });
  it("one unit asked back after the changed one was done: the unit left is not used twice, and the other service keeps its own", async () => {
    const { pid, v, items } = await visit([w.facialV, w.laserV, w.facialV]);
    const changed = await change(v, items[0], w.laserV);
    const b = await bill(pid, [{ itemId: w.laser, quantity: 2 }, { itemId: w.facial, quantity: 1 }], [cash(3_000_000)], v);
    await give(v, changed);
    await refund(b.invoiceId, w.laser, 1_200_000);
    expect(await free(v, items[1])).not.toBeNull();
    expect(await free(v, items[2])).toBeNull();
  });
  it.each([0, 1])("one changed after the bill, one before it, from different services: each uses the unit it was billed as (late: %s)", async (no) => {
    const versions = [peel.version, peel.version, peel.version]; versions[no] = w.facialV;
    const { pid, v, items } = await visit(versions);
    const early = await change(v, items[1 - no], w.laserV);
    await bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: w.laser, quantity: 1 }, { itemId: peel.item, quantity: 1 }], [cash(2_300_000)], v);
    const late = await change(v, items[no], w.laserV);
    await give(v, early);
    expect(await free(v, items[2])).toBeNull();
    await give(v, late);
    expect(await free(v, items[2])).toBeNull();
  });
  it("its money went back: it does not start on the unit of the one chosen as that service", async () => {
    const { pid, v, items } = await visit([w.facialV, w.laserV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: w.laser, quantity: 1 }], [cash(1_800_000)], v);
    const changed = await change(v, items[0], w.laserV);
    await refund(b.invoiceId, w.facial, 600_000);
    expect(await free(v, changed)).not.toBeNull();
    expect(await free(v, items[1])).toBeNull();
  });
  it("billed as the new service on one visit and done on the next: the bill of the next visit keeps its unit", async () => {
    const { pid, v, items } = await visit([w.facialV]);
    const changed = await change(v, items[0], w.laserV);
    await bill(pid, [{ itemId: w.laser, quantity: 1 }], [cash(1_200_000)], v);
    const next = await w.visitWith(pid, w.A.b1, [w.facialV, w.laserV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), next.v, { items: [{ planItemId: next.items[0] }] }));
    await bill(pid, [{ itemId: w.facial, quantity: 1 }], [cash(600_000)], next.v);
    await give(next.v, changed);
    expect(await free(next.v, next.items[0])).toBeNull();
    expect(await free(next.v, next.items[1])).not.toBeNull(); // planned, never billed: the unit of the first visit is used
  });
  it("two changed to one service, one session of it: the session of the first service goes to the unchanged one", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const las = await w.sell(w.FO, pid, laserPack, 1_200_000); const fac = await w.sell(w.FO, pid, facialPack, 600_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV, w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    await w.as(w.FO, (db) => reserveSession(db, key(), fac.pkg, v));
    await bill(pid, [{ itemId: w.facial, quantity: 1 }], [cash(600_000)], v);
    const a = await change(v, items[0], w.laserV); const b = await change(v, items[1], w.laserV);
    await w.as(w.FO, (db) => reserveSession(db, key(), las.pkg, v));
    await give(v, items[2]); await give(v, a); await give(v, b);
  });

  // third reading
  it("without a confirmed choice, changed before the bill but billed as the first service: it counts as one of those units", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV, w.facialV]);
    const changed = await change(v, items[0], w.laserV);
    await bill(pid, [{ itemId: w.facial, quantity: 2 }], [cash(1_200_000)], v);
    await give(v, changed); await give(v, items[1]);
    expect(await free(v, items[2])).toBe("payment_unpaid");
  });
  it("without a confirmed choice, billed on one visit, changed and done on the next: the unit of the first visit is used once", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const first = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    await bill(pid, [{ itemId: w.facial, quantity: 1 }], [cash(600_000)], first.v);
    const { v } = await w.visitWith(pid, w.A.b1, [peel.version]);
    const changed = await change(v, first.items[0], w.laserV);
    await give(v, changed);
    expect(await free(v, first.items[1])).toBe("payment_unpaid");
  });
  it("chosen and changed, never billed: it does not start on the unit another treatment of an earlier visit paid for", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const first = await w.visitWith(pid, w.A.b1, [w.facialV, w.laserV]);
    await bill(pid, [{ itemId: w.laser, quantity: 1 }], [cash(1_200_000)], first.v);
    const { v } = await w.visitWith(pid, w.A.b1, [peel.version]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: first.items[0] }] }));
    const changed = await change(v, first.items[0], w.laserV);
    expect(await free(v, changed)).toBe("payment_unpaid");
    expect(await free(v, first.items[1])).toBeNull();
  });
  it.each([[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]])("three changed before the bill, two of them to one service: every unit of the bill finds its treatment, however they are ordered (%s %s %s)", async (...order) => {
    const { pid, v, items } = await visit([w.facialV, peel.version, w.facialV]);
    await w.h.admin.query(`alter table selection_items disable trigger selection_items_guard`);
    try {
      for (const [i, n] of order.entries()) await w.h.admin.query(`update selection_items set id = overlay(id::text placing $2 from 25)::uuid where plan_item_id = $1`, [items[i], `00000000000${n}`]);
    } finally { await w.h.admin.query(`alter table selection_items enable always trigger selection_items_guard`); }
    const [a, b, c] = [await change(v, items[0], mask.version), await change(v, items[1], w.laserV), await change(v, items[2], w.laserV)];
    await bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: peel.item, quantity: 1 }, { itemId: w.laser, quantity: 1 }], [cash(2_300_000)], v);
    await give(v, c); await give(v, a); await give(v, b);
  });
});

describe("what is asked back from the balance", () => {
  it("an item paid from the balance, returned by the clinic: it waits for the correction of the top-up", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, cash(600_000) as never));
    const payment = (await sql(`select id from payments where patient_id = $1`, [pid]))[0].id as string;
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], [{ method: "balance", amount: 600_000 }]);
    await correct(w.FO, payment, "transfer", { bank: "BCA" });
    const ask = (destination: string) => w.as(w.FO, (db) => requestRefund(db, key(), b.line, { amount: 600_000, destination, reason: "Alat rusak", cause: "clinic", patientAgreed: true } as never));
    expect(await why(ask("cash"))).toContain("correction_pending");
    expect(await why(ask("balance"))).toBe("ok");
  });
  it("a paylater payment that never reached the balance does not make its branch the one that took it", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const later = (amount: number, reference: string) => ({ method: "paylater", amount, details: { provider: "Kredivo", reference } });
    await bill(pid, [{ itemId: w.facial, quantity: 1 }], [later(600_000, "KRD-EM-2")]);
    await w.as(w.FO2, (db) => topUpBalance(db, key(), pid, null, later(400_000, "KRD-EM-3") as never));
    const ask = (by: P) => w.as(by, (db) => requestPayout(db, key(), pid, null, { amount: 400_000, cause: "patient", reason: "Pasien batal" }));
    expect(await why(ask(w.FO))).toContain("paylater_other_branch");
    expect(await why(ask(w.FO2))).toBe("ok");
  });
  it("nor does one that was cancelled, when the item paid again in cash went to the balance", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const later = (amount: number, reference: string) => ({ method: "paylater", amount, details: { provider: "Kredivo", reference } });
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], [later(600_000, "KRD-EM-4")]);
    const receipt = (await sql(`select receipt_id from payments where id = $1`, [b.payment]))[0].receipt_id as string;
    const c = await w.as(w.FO, (db) => cancelPayment(db, key(), receipt, "Pasien memilih tunai"));
    const approval = (await sql(`select approval_id from payment_cancellations where id = $1`, [c.cancellationId]))[0].approval_id as string;
    await w.as(w.MGR, (db) => decideApproval(db, approval, true));
    await w.as(w.FO, (db) => receivePayment(db, key(), b.invoiceId, [cash(600_000)] as never));
    await w.as(w.FO, (db) => requestRefund(db, key(), b.line, { amount: 600_000, destination: "balance", reason: "Pasien batal", cause: "patient" } as never));
    await w.as(w.FO2, (db) => topUpBalance(db, key(), pid, null, later(400_000, "KRD-EM-5") as never));
    const ask = (by: P) => w.as(by, (db) => requestPayout(db, key(), pid, null, { amount: 400_000, cause: "patient", reason: "Pasien batal" }));
    expect(await why(ask(w.FO))).toContain("paylater_other_branch");
    expect(await why(ask(w.FO2))).toBe("ok");
  });
  it("money of a cancelled package waits for the correction of its payment too", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, facialPack, 600_000);
    const payment = (await sql(`select y.id from payments y join packages p on p.tenant_id = y.tenant_id join invoice_lines l on l.id = p.invoice_line_id where p.id = $1 and y.invoice_id = l.invoice_id`, [pkg]))[0].id as string;
    await correct(w.FO, payment, "transfer", { bank: "BCA" });
    await w.as(w.MGR, (db) => cancelPackage(db, key(), pkg, "Pasien pindah kota"));
    expect(await why(w.as(w.FO, (db) => requestPayout(db, key(), pid, null, { amount: 600_000, cause: "patient", reason: "Pasien batal" })))).toContain("correction_pending");
  });

  // third reading
  it("and the other way round: once that money is asked back, how the package was paid is not corrected any more", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { invoiceId, pkg } = await w.sell(w.FO, pid, facialPack, 600_000);
    const payment = (await sql(`select id from payments where invoice_id = $1`, [invoiceId]))[0].id as string;
    await w.as(w.MGR, (db) => cancelPackage(db, key(), pkg, "Pasien pindah kota"));
    const q = await w.as(w.FO, (db) => requestPayout(db, key(), pid, null, { amount: 600_000, cause: "patient", reason: "Pasien batal" }));
    expect(await why(correct(w.FO, payment, "transfer", { bank: "BCA" }))).toBe("ERR_VERSION_CONFLICT:refunded");
    await w.as(w.OWN, (db) => decideApproval(db, q.approval_id!, false, "Pasien jadi lanjut"));
    expect(await why(correct(w.FO, payment, "transfer", { bank: "BCA" }))).toBe("ok");
  });
  it("an item whose DP came from the balance, returned by the clinic: it waits for the correction of the top-up as well", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, cash(DP) as never));
    const payment = (await sql(`select id from payments where patient_id = $1`, [pid]))[0].id as string;
    const apt = await appointment(pid, "0 minutes");
    await w.as(w.FO, (db) => receiveDeposit(db, key(), apt, { method: "balance" }));
    const { visitId } = await w.as(w.FO, (db) => checkIn(db, key(), apt));
    const b = await bill(pid, [{ itemId: dpService.item, quantity: 1 }], [cash(500_000 - DP)], visitId);
    expect((await sql(`select state from booking_deposits where appointment_id = $1`, [apt]))[0].state).toBe("applied");
    await correct(w.FO, payment, "transfer", { bank: "BCA" });
    const ask = () => w.as(w.FO, (db) => requestRefund(db, key(), b.line, { amount: 500_000, destination: "cash", reason: "Alat rusak", cause: "clinic", patientAgreed: true } as never));
    expect(await why(ask())).toContain("correction_pending");
  });
  // an expired package brought back for a delay of the clinic
  it("and the other way round: once money is asked back for an item paid from the balance, how the top-up was paid is not corrected any more", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, cash(600_000) as never));
    const payment = (await sql(`select id from payments where patient_id = $1`, [pid]))[0].id as string;
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], [{ method: "balance", amount: 600_000 }]);
    await w.as(w.FO, (db) => requestRefund(db, key(), b.line, { amount: 600_000, destination: "cash", reason: "Alat rusak", cause: "clinic", patientAgreed: true } as never));
    expect(await why(correct(w.FO, payment, "transfer", { bank: "BCA" }))).toContain("refunded");
  });
  const restored = async (pkg: string) => {
    await w.backdate(pkg, 60);
    await w.setEnd(pkg, `${dayAt(-1)} 12:00:00`);
    await runPackageExpiryScan(w.worker);
    const { restore } = await w.as(w.MGR, (db) => packageExtension(db, pkg));
    return (await w.as(w.MGR, (db) => restorePackage(db, key(), pkg, { from: dayAt(-20), until: dayAt(-11), reason: "Cabang tutup", sessions: restore!.sessions, value: restore!.value }))).package_id;
  };
  it("paylater money of a package that was brought back lies in the package again, not on the balance", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const later = (amount: number, reference: string) => ({ method: "paylater", amount, details: { provider: "Kredivo", reference } });
    const { invoiceId, pkg } = await w.sell(w.FO, pid, facialPack);
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [later(600_000, "KRD-EM-6")] as never));
    await restored(pkg);
    await w.as(w.FO2, (db) => topUpBalance(db, key(), pid, null, later(400_000, "KRD-EM-7") as never));
    const ask = (by: P) => w.as(by, (db) => requestPayout(db, key(), pid, null, { amount: 400_000, cause: "patient", reason: "Pasien batal" }));
    expect(await why(ask(w.FO))).toContain("paylater_other_branch");
    expect(await why(ask(w.FO2))).toBe("ok");
  });
  it("a swap on the package brought back, paid by paylater: the money the old package still has on the balance can be asked back", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const two = await w.packageItem("EM-FA2", 1_200_000, [{ serviceItemId: w.facial, count: 2 }]);
    const { pkg } = await w.sell(w.FO, pid, two, 1_200_000);
    const done = await w.perform(pid, pkg);
    await sql(`update visits set closed_at = now(), closed_by = checked_in_by, payment = 'done' where patient_id = $1 and closed_at is null`, [pid]);
    const next = await restored(pkg);
    const { reversalId } = await w.as(w.FO, (db) => requestReversal(db, key(), done.sessionId, "Sesi tercatat pada pasien yang salah"));
    await w.as(w.DOC, (db) => answerReversal(db, key(), reversalId, true, "Saya tidak merawat pasien ini", []));
    await w.as(w.OWN, (db) => decideReversal(db, key(), reversalId, true, null));
    expect(await w.balance(pid)).toBe(600_000);
    const { substitutionId } = await w.as(w.FO, async (db) => requestSubstitution(db, key(), (await w.sessions(next))[0].id, w.laser, "Kulit sensitif"));
    await w.as(w.DOC, (db) => decideSubstitution(db, key(), substitutionId, true, null as never));
    await bill(pid, [{ itemId: w.laser, quantity: 1, substitutionId } as KasirLine], [{ method: "paylater", amount: 600_000, details: { provider: "Kredivo", reference: "KRD-EM-8" } }]);
    expect(await why(w.as(w.FO, (db) => requestPayout(db, key(), pid, null, { amount: 600_000, cause: "patient", reason: "Pasien batal" })))).toBe("ok");
  });
});

describe("what the refund form says", () => {
  const line = async (invoice: string) => (await w.as(w.FO, (db) => refundOptions(db, invoice))).lines[0];
  it("the amount that holds one more treatment back is the database's own, also when the price of one does not divide", async () => {
    const { invoiceId } = await w.as(w.MGR, async (db) => openKasirInvoice(db, key(), { patientId: await w.patient(w.A, w.A.b1) }));
    await w.as(w.MGR, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 3, discount: 50_000, why: { reason: "setia" } }])); // 583.333,33 each
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [cash(1_750_000)] as never));
    const l = await line(invoiceId);
    const left = async (asked: number) => {
      const { approval_id } = await w.as(w.MGR, (db) => requestRefund(db, key(), l.id, { amount: asked, destination: "cash", reason: "Minta uang" }));
      const n = Number((await sql(`select line_units_left($1, array[$2::uuid], 0, 'infinity', true) n`, [w.A.tenantId, l.id]))[0].n);
      await w.as(w.OWN, (db) => decideApproval(db, approval_id!, false, "Tidak perlu")); return n;
    };
    const { amount, units } = unitLimit(l);
    expect(units).toBe(3);
    expect([await left(amount - 100), await left(amount)]).toEqual([3, 2]);
  });
  it("a card payment of last week is not called today's because the rest came in cash today", async () => {
    const b = await bill(await w.patient(w.A, w.A.b1), [{ itemId: w.facial, quantity: 1 }], [{ method: "edc", amount: 200_000, details: { card_type: "Debit" } }]);
    await w.h.admin.query(`alter table payment_allocations disable trigger all`);
    try { await w.h.admin.query(`update payment_allocations set created_at = created_at - interval '7 days' where payment_id = $1`, [b.payment]); } finally { await w.h.admin.query(`alter table payment_allocations enable trigger all`); }
    await w.as(w.FO, (db) => receivePayment(db, key(), b.invoiceId, [cash(400_000)] as never));
    const l = await line(b.invoiceId);
    expect(l.methods).toEqual({ edc: 200_000, cash: 400_000 });
    expect(reversible(l, new Date().toISOString(), "Asia/Jakarta")).toBeNull();
    // and one of today is
    const now = await bill(await w.patient(w.A, w.A.b1), [{ itemId: w.facial, quantity: 1 }], [{ method: "edc", amount: 600_000, details: { card_type: "Debit" } }]);
    expect(reversible(await line(now.invoiceId), new Date().toISOString(), "Asia/Jakarta")).toContain("EDC hari ini");
  });
  it("a card payment of today that was cancelled gives no hint, a DP by card does", async () => {
    const b = await bill(await w.patient(w.A, w.A.b1), [{ itemId: w.facial, quantity: 1 }], [{ method: "edc", amount: 600_000, details: { card_type: "Debit" } }]);
    const receipt = (await sql(`select receipt_id from payments where id = $1`, [b.payment]))[0].receipt_id as string;
    const c = await w.as(w.FO, (db) => cancelPayment(db, key(), receipt, "Pasien memilih tunai"));
    await w.as(w.MGR, async (db) => decideApproval(db, (await sql(`select approval_id from payment_cancellations where id = $1`, [c.cancellationId]))[0].approval_id as string, true));
    await w.as(w.FO, (db) => receivePayment(db, key(), b.invoiceId, [cash(600_000)] as never));
    expect((await line(b.invoiceId)).last_paid_at).toBeNull();
    const pid = await w.patient(w.A, w.A.b1);
    const apt = await appointment(pid, "0 minutes");
    await w.as(w.FO, (db) => receiveDeposit(db, key(), apt, { method: "edc", details: { card_type: "Debit" } } as never));
    const { visitId } = await w.as(w.FO, (db) => checkIn(db, key(), apt));
    const d = await bill(pid, [{ itemId: dpService.item, quantity: 1 }], [cash(500_000 - DP)], visitId);
    expect((await line(d.invoiceId)).last_paid_at).not.toBeNull();
  });
});

const refuse = async (v: string, id: string) => {
  const planId = (await sql(`select plan_id from plan_items where id = $1`, [id]))[0].plan_id as string;
  const parts = await w.as(w.DOC, (db) => refusalParts(db, v, planId));
  await w.as(w.DOC, (db) => refuseTreatment(db, key(), { visitId: v, planId, items: [id], reason: "Tidak jadi", signer: "patient", shown: refusalText(parts, [id], "Tidak jadi"), signature: png() }));
};
describe("a changed treatment with a session of its new service, beside one that uses the paid unit", () => {
  // two chosen as facial, both changed to laser; one session of laser, one facial on the bill
  const twoChanged = async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, laserPack, 1_200_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    const c = [await change(v, items[0], w.laserV), await change(v, items[1], w.laserV)];
    const session = (await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v))).sessionId;
    await bill(pid, [{ itemId: w.facial, quantity: 1 }], [cash(600_000)], v);
    return { v, items: c, session };
  };
  it.each([0, 1])("the unchanged one is refused: the changed one keeps its session and leaves that unit alone (changed: %s)", async (no) => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, laserPack, 1_200_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    const changed = await change(v, items[no], w.laserV);
    const session = (await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v))).sessionId;
    await bill(pid, [{ itemId: w.facial, quantity: 1 }], [cash(600_000)], v);
    expect(await at(v, changed)).toEqual({ s: session, b: null });
    await refuse(v, items[1 - no]);
    expect(await at(v, changed)).toEqual({ s: session, b: null });
  });
  // the ids of one confirmation are in no order, so once is not enough
  it.each([0, 1, 0, 1, 0, 1, 0, 1])("two changed before the bill, one of them again after it: the session goes to the one that still needs it (again: %s)", async (no) => {
    const { v, items, session } = await twoChanged();
    const again = await change(v, items[no], peel.version);
    expect(await at(v, items[1 - no])).toEqual({ s: session, b: null });
    expect(await at(v, again)).toEqual({ s: null, b: null });
  });
  it.each([0, 1, 2, 3])("the paid unit used by the one that is done, the other changed again: it does not start on that unit too (%s)", async () => {
    const { v, items } = await twoChanged();
    const done = (await at(v, items[0])).s === null ? 0 : 1;
    await give(v, items[done]);
    const again = await change(v, items[1 - done], peel.version);
    expect((await at(v, again)).b).not.toBeNull();
  });
  it("one refused before the bill has no unit on it: the paid one that was changed to the same service can start", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.laserV, w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    const changed = await change(v, items[1], w.laserV);
    await refuse(v, items[0]);
    await bill(pid, [{ itemId: w.laser, quantity: 1 }], [cash(1_200_000)], v);
    expect(await at(v, changed)).toEqual({ s: null, b: null });
  });
  it.each([0, 1, 0, 1, 0, 1, 0, 1])("one unit of the new service on the bill, a session of the first one: the unit is used once (done first: %s)", async (first) => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, facialPack, 600_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v));
    const c = [await change(v, items[0], w.laserV), await change(v, items[1], w.laserV)];
    await bill(pid, [{ itemId: w.laser, quantity: 1 }], [cash(1_200_000)], v);
    const free = [await at(v, c[0]), await at(v, c[1])].map((x) => x.b === null);
    expect(free.filter(Boolean).length).toBeGreaterThan(0);
    const done = free[first] ? first : 1 - first;
    await give(v, c[done]);
    expect((await at(v, c[1 - done])).b).not.toBeNull();
  });
});
