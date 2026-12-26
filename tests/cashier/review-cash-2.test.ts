// Second look of the outside review of the cashier (REVIEW-r-cash.md of the working notes): each test is the failing sequence of one finding. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, type KasirLine, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { cancelAppointmentByClinic, receiveDeposit, refundDepositForClinic } from "../../src/modules/cashier/deposits/deposits";
import { countPettyCash, recordMove, reverseMove } from "../../src/modules/accounting/cash/cash";
import { openShift } from "../../src/modules/cashier/shifts/shifts";
import { chooseDeposit } from "../../src/modules/cashier/deposits/outcomes";
import { payRefund, requestRefund, type RefundInput } from "../../src/modules/cashier/receivables/receivables";
import { publish } from "../../src/modules/catalog/catalog";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints";
import { createDepot, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { confirmSelection, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { changeSetting } from "../../src/modules/settings/settings";
import { markFreeCare } from "../../src/modules/treatment/free-care";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { closeVisit } from "../../src/modules/visits/visits";
import { forfeitTerms } from "./dp-forfeit";
import { dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";
import { before0634 } from "../support/before-0634";

let w: PackageWorld;
let serum: string; let rx: string;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const ALL = { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true };
type Asked = { refund_id: string; approval_id: string; state: string; kind: string };

async function bill(pid: string, ls: KasirLine[], o: { v?: string; pay?: number } = {}) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, ...(o.v ? { visitId: o.v } : {}) }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, ls));
  if (o.pay) await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: o.pay!, cashTendered: o.pay! }]));
  const lines = await sql(`select id, item_id, discount_approval_id a from invoice_lines where invoice_id = $1 order by created_at, id`, [invoiceId]) as { id: string; item_id: string; a: string | null }[];
  return { invoiceId, line: lines[0].id, lines };
}
const refund = (p: P, line: string, r: RefundInput) => w.as(p, (db) => requestRefund(db, key(), line, r)) as unknown as Promise<Asked>;
const decide = (p: P, id: string | null, yes = true) => w.as(p, (db) => decideApproval(db, id!, yes, yes ? "Setuju" : "Tidak perlu"));
const start = (v: string, item: string) => w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: item, performerId: w.DOC.staffId, identityConfirmed: true }));
const finish = (id: string) => w.as(w.DOC, (db) => finishTreatment(db, key(), id, { outcome: "completed" }));
const choose = (v: string, items: ({ planItemId: string } | { catalogVersionId: string; quantity: string })[]) => w.as(w.BC, (db) => confirmSelection(db, key(), v, { items }));
const complaint = async (pid: string) => (await w.as(w.DOC, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan uji" }))).taskId;
const refundRow = async (id: string) => (await sql(`select state, failure_code from refunds where id = $1`, [id]))[0];

async function product(code: string, registrationNo: string | null) {
  const p = await w.as(w.OWN, (db) => publish(db, { kind: "product", code }, { name: `Produk ${code}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 500_000 } as never, "Produk"));
  const stock = (await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: p.itemId, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo }))).itemId;
  return { item: p.itemId, stock };
}

beforeAll(async () => {
  w = await packageWorld();
  const p = await product("RW-SRM", null);
  serum = p.item;
  rx = (await product("RW-OBT", "DKL2012345678A1")).item;
  const main = (await sql(`select id from depots where branch_id = $1 and is_default`, [w.A.b1]))[0].id as string;
  const apt = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Tinjau", kind: "apotek" }))).depotId;
  const batch = (await w.as(w.PH, (db) => receiveStock(db, key(), null, { itemId: p.stock, batchNo: "RW-1", expiry: dayAt(300), quantity: "50", reason: "stok_awal" }))).batchId;
  await w.as(w.PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: main, toDepotId: apt, lines: [{ batchId: batch, quantity: "50" }] }));
}, 300_000);
afterAll(() => w?.close());

describe("the refund", () => {
  it("a part of the price beside a waiting part is goodwill, not the rest of an undelivered line", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], { v, pay: 600_000 });
    const one = await refund(w.FO, b.line, { amount: 200_000, reason: "Bagian satu" });
    expect(one).toMatchObject({ kind: "goodwill", state: "requested" });
    const second = () => refund(w.FO, b.line, { amount: 400_000, reason: "Bagian dua" });
    expect(await why(second())).toBe("ERR_VERSION_CONFLICT:refund_first");
    const two = await before0634(w.h.admin, second);
    expect(two).toMatchObject({ kind: "goodwill", state: "requested" });
    await decide(w.OWN, one.approval_id, false);
    expect(await w.balance(pid)).toBe(0);
  });
  it("two treatments of one service, the first free: once both are done the paid one is not refunded as undelivered", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1, discount: 600_000, why: { reason: "hadiah", note: "Hadiah uji" } }, { itemId: w.facial, quantity: 1 }], { v });
    await decide(w.OWN, b.lines.find((x) => x.a)!.a);
    await w.as(w.FO, (db) => receivePayment(db, key(), b.invoiceId, [{ method: "cash", amount: 600_000, cashTendered: 600_000 }]));
    const paid = b.lines.find((x) => !x.a)!.id;
    for (const it of items) await finish((await start(v, it)).executionId);
    expect(await refund(w.FO, paid, { amount: 600_000, reason: "Ke saldo" })).toMatchObject({ kind: "goodwill", state: "requested" });
    expect(await w.balance(pid)).toBe(0);
  });
  it("a request that is rejected leaves the approved money refund alone; one that is approved closes it when the fee takes it all", async () => {
    const k = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "RW-KON" }, { name: "Konsultasi Tinjau", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 99_000,
      category: "consultation", prep_min: 0, treatment_min: 15, buffer_min: 0, indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan",
      eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"));
    if (k.approvalId) await w.as(w.FH, (db) => db.query(`select approval_decide($1, true, null)`, [k.approvalId]));
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 200_000, reason: "Biaya konsultasi" }));
    const sold = async () => {
      const pid = await w.patient(w.A, w.A.b1);
      const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
      const b = await bill(pid, [{ itemId: serum, quantity: 1 }], { v, pay: 500_000 });
      for (const d of await sql(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [b.invoiceId])) {
        await w.as(w.PH, (db) => prepareDispensing(db, key(), d.id)); await w.as(w.PH, (db) => handOver(db, key(), d.id, { checks: ALL }));
      }
      expect(await why(w.as(w.FO, (db) => closeVisit(db, key(), v)))).toBe("ok");
      expect(await sql(`select waiver from consultation_fees where visit_id = $1`, [v])).toEqual([{ waiver: "purchase" }]);
      return b.line;
    };
    try {
      const a = await sold();
      const cash = await refund(w.FO, a, { amount: 150_000, destination: "cash", reason: "Minta uang" });
      await decide(w.OWN, cash.approval_id);
      const rest = await before0634(w.h.admin, () => refund(w.FO, a, { amount: 350_000, reason: "Sisanya" }));
      expect(rest.state).toBe("requested");
      expect(await refundRow(cash.refund_id)).toMatchObject({ state: "approved" });
      await decide(w.OWN, rest.approval_id, false);
      expect(await refundRow(cash.refund_id)).toMatchObject({ state: "approved" });
      const b = await sold();
      const first = await refund(w.FO, b, { amount: 350_000, reason: "Sisanya" });
      const money = await before0634(w.h.admin, () => refund(w.FO, b, { amount: 150_000, destination: "cash", reason: "Minta uang" }));
      await decide(w.OWN, money.approval_id);
      await decide(w.OWN, first.approval_id); // it closes the approved one itself, so no two are open (0634)
      expect([await refundRow(money.refund_id), await why(w.as(w.FO, (db) => payRefund(db, key(), money.refund_id, "cash")))])
        .toEqual([{ state: "failed", failure_code: "absorbed_by_fee" }, "ERR_VERSION_CONFLICT:refund failed"]);
    } finally {
      await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, restore: true, reason: "Kembali ke bawaan" }));
    }
  });
});

describe("linked care beside a paid treatment of the same service", () => {
  it("done first, it does not use up the paid one: that one starts, or its money goes back as not delivered", async () => {
    const linked = async () => {
      const pid = await w.patient(w.A, w.A.b1);
      const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
      const c = await complaint(pid);
      await w.as(w.DOC, (db) => markFreeCare(db, key(), v, items[0], { complaintId: c }));
      const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], { v, pay: 600_000 });
      await finish((await start(v, items[0])).executionId);
      return { v, items, b };
    };
    const one = await linked();
    expect(await why(start(one.v, one.items[1]))).toBe("ok");
    expect(await refund(w.FO, (await linked()).b.line, { amount: 600_000, reason: "Tidak jadi" })).toMatchObject({ kind: "undelivered", state: "paid" });
  });
  it("the paid one done, the other may still be marked", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    await bill(pid, [{ itemId: w.facial, quantity: 1 }], { v, pay: 600_000 });
    await finish((await start(v, items[0])).executionId);
    const c = await complaint(pid);
    expect(await why(w.as(w.DOC, (db) => markFreeCare(db, key(), v, items[1], { complaintId: c })))).toBe("ok");
  });
});

describe("the DP", () => {
  let dp: string;
  beforeAll(async () => {
    const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "RW-DP" }, { name: "Laser DP", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation",
      prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
      booking_dp_enabled: true, booking_dp_amount: 200_000 } as never, "Layanan baru"));
    if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
    dp = v.versionId;
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
    await w.as(w.OWN, forfeitTerms);
  });
  // a booking of a later day with its DP paid in cash (no slot arithmetic)
  async function paid(pid: string, days: number) {
    await sql(`alter table appointments disable trigger appointments_guard`);
    try {
      const apt = (await sql(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as, created_at)
        values ($1, $2, $3, $4, $5, now() + make_interval(days => $6), now() + make_interval(days => $6, mins => 30), 'booked', 'phone', $7, 'fo_cashier', now() - interval '3 days') returning id`,
        [w.A.tenantId, w.A.b1, pid, dp, w.DOC.staffId, days, w.FO.staffId]))[0].id as string;
      return { apt, d: (await w.as(w.FO, (db) => receiveDeposit(db, key(), apt, { method: "cash", cashTendered: 200_000 }))).deposit_id };
    } finally { await sql(`alter table appointments enable always trigger appointments_guard`); }
  }
  it("two bookings cancelled by the clinic: the money of both may be asked, also while the first request waits", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const [a, b] = [await paid(pid, 3), await paid(pid, 5)];
    for (const x of [a, b]) {
      await w.as(w.MGR, (db) => cancelAppointmentByClinic(db, key(), x.apt, "Dokter cuti"));
      await w.as(w.FO, (db) => chooseDeposit(db, key(), x.d, "balance"));
    }
    expect(await why(w.as(w.FO, (db) => chooseDeposit(db, key(), b.d, "money")))).toBe("ok");
    expect(await why(w.as(w.FO, (db) => chooseDeposit(db, key(), a.d, "money")))).toBe("ok");
    expect(await sql(`select sum(amount)::int s from refunds where patient_id = $1 and state = 'requested'`, [pid])).toEqual([{ s: 400_000 }]);
  });
  it("paid back after the clinic had cancelled: the reason stays with the DP", async () => {
    const x = await paid(await w.patient(w.A, w.A.b1), 3);
    await w.as(w.MGR, (db) => cancelAppointmentByClinic(db, key(), x.apt, "Dokter cuti"));
    await w.as(w.OWN, (db) => openShift(db, key(), { branchId: w.A.b1, openingFloat: 200_000 })); // cash leaves the drawer of who gives it (0556)
    await w.as(w.OWN, (db) => refundDepositForClinic(db, key(), x.d, { method: "cash", reason: "Pasien memilih uang" }));
    expect(await sql(`select state, decision_note from booking_deposits where id = $1`, [x.d])).toEqual([{ state: "refunded", decision_note: "Pasien memilih uang" }]);
  });
});

describe("the drawer", () => {
  it("a fill taken back after the shift was opened with a smaller float leaves that float", async () => {
    await w.as(w.MGR, (db) => countPettyCash(db, key(), null, { counted: 900_000, start: true }));
    const shift = async (float: number, back: boolean) => {
      const G = await w.person(w.A, "fo_cashier", w.A.b1);
      const m = await w.as(w.MGR, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 200_000, date: dayAt(0), drawerOf: G.staffId }));
      const { shiftId } = await w.as(G, (db) => openShift(db, key(), { openingFloat: float }));
      if (back) await w.as(w.MGR, (db) => reverseMove(db, key(), m.moveId, "Salah kasir"));
      return Number((await sql(`select expected from cash_shift_expected($1, $2) where method = 'cash'`, [w.A.tenantId, shiftId]))[0].expected);
    };
    expect([await shift(100_000, true), await shift(300_000, true), await shift(200_000, true), await shift(100_000, false)]).toEqual([100_000, 100_000, 0, 200_000]);
  });
});

describe("the bill", () => {
  it("a medicine that needs a prescription is not sold at the counter, nor added to a visit's bill", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, counter: true }));
    expect(await why(w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: rx, quantity: 1 }])))).toBe("ERR_INVALID_INPUT:needs_prescription");
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await choose(v, [{ planItemId: items[0] }]);
    expect(await why(bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: rx, quantity: 1 }], { v }))).toBe("ERR_INVALID_INPUT:needs_prescription");
    expect(await why(bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: serum, quantity: 1 }], { v }))).toBe("ok");
  });
});
