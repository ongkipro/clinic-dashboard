// Cash only leaves a drawer that holds it (AU-money-1, 0556): a refund, a payout of a balance and a DP, by the cashier with the drawer, by finance and a manager
// without one, by two people at once. DEC-098 stays: one shift per cashier, opened by itself. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMutasiIn, todayJakarta } from "../../src/app/(app)/keuangan/mutasi/data";
import { recordMove, reverseMove } from "../../src/modules/accounting/cash/cash";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { receiveDeposit, refundDepositForClinic } from "../../src/modules/cashier/deposits/deposits";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { payRefund, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { requestPayout } from "../../src/modules/cashier/refunds/refunds";
import { drawerHolds, getShift, openShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { publish } from "../../src/modules/catalog/catalog";
import { topUpBalance } from "../../src/modules/packages/packages";
import { changeSetting } from "../../src/modules/settings/settings";
import { code, dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld; let item: string; let BFIN: P; let dpVersion: string;
const PRICE = 170_000;
const DP = 200_000;
const SHORT = "ERR_VERSION_CONFLICT:drawer_short";
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const shifts = async (p: P) => sql(`select id, state, auto_opened from cash_shifts where cashier_id = $1 order by opened_at`, [p.staffId]);
const expected = async (shift: string) => Number((await sql(`select expected e from cash_shift_expected($1, $2) where method = 'cash'`, [w.A.tenantId, shift]))[0].e);
const newFo = () => w.person(w.A, "fo_cashier", w.A.b1);
const holds = (p: P, n: number, branch = w.A.b1) => w.as(p, (db) => drawerHolds(db, branch, n));
/** An approved refund in money of a service paid in cash by `by`. */
async function approved(by: P) {
  const pid = await w.patient(w.A, w.A.b1, "Pasien Kembali Uang");
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(by, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
  await w.as(by, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: PRICE, cashTendered: PRICE }]));
  const line = (await sql(`select id from invoice_lines where invoice_id = $1`, [invoiceId]))[0].id as string;
  const r = await w.as(by, (db) => requestRefund(db, key(), line, { amount: PRICE, destination: "cash", reason: "Alat rusak", cause: "clinic" }));
  await w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, true));
  return r.refund_id;
}
const state = async (id: string) => (await sql(`select state, shift_id from refunds where id = $1`, [id]))[0] as { state: string; shift_id: string | null };

beforeAll(async () => {
  w = await packageWorld();
  BFIN = await w.person(w.B, "finance");
  item = (await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "KAS-KELUAR" }, { name: "Facial Kas", tax_category: "non_object", tax_basis: "Uji", normal_price: PRICE } as never, "Layanan"))).itemId;
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "KAS-DP" }, {
    name: "Laser DP", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    resources: [{ kind: "room", code: "consultation" }], booking_dp_enabled: true, booking_dp_amount: DP,
  } as never, "Layanan baru"));
  if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
  dpVersion = v.versionId;
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
}, 300_000);
afterAll(() => w?.close());

describe("a refund in cash", () => {
  it("finance without a drawer: refused, no shift opened, the refund still waits; transfer works; the cashier with the drawer pays it", async () => {
    const FO = await newFo(), one = await approved(FO), two = await approved(FO);
    expect(await holds(w.FIN, 1)).toBe(false);
    expect(await why(w.as(w.FIN, (db) => payRefund(db, key(), one, "cash")))).toBe(SHORT);
    expect([await shifts(w.FIN), await state(one)]).toEqual([[], { state: "approved", shift_id: null }]);
    await w.as(w.FIN, (db) => payRefund(db, key(), two, "transfer", { bank: "BCA", reference: "TRF-9" }));
    expect([await shifts(w.FIN), await state(two)]).toEqual([[], { state: "paid", shift_id: null }]);
    // Mutasi Pembayaran names it by its bill and leads to it; the last movement of the day stands first
    const day = todayJakarta(), rows = (await w.as(w.FIN, (db) => loadMutasiIn(db, { from: `${day.slice(0, 8)}01`, to: day, branchId: null }))).rows;
    const number = (await sql(`select i.number from refunds r join invoices i on i.id = r.invoice_id where r.id = $1`, [two]))[0].number as string;
    expect(rows.find((r) => r.sourceId === two)).toMatchObject({ sourceRef: `Refund ${number}`, href: `/piutang/refund/${two}`, amount: -PRICE });
    expect(rows.map((r) => r.sourceId)).toEqual([...rows].sort((a, b) => b.day.localeCompare(a.day) || b.sourceId.localeCompare(a.sourceId)).map((r) => r.sourceId));

    const [s] = await shifts(FO), k = key();
    expect([await expected(s.id), await holds(FO, 2 * PRICE), await holds(FO, 2 * PRICE + 1)]).toEqual([2 * PRICE, true, false]);
    await w.as(FO, (db) => payRefund(db, k, one, "cash"));
    expect((await w.as(FO, (db) => payRefund(db, k, one, "cash"))).replayed).toBe(true); // double press
    expect([await state(one), await expected(s.id)]).toEqual([{ state: "paid", shift_id: s.id }, PRICE]);
    await w.as(FO, (db) => submitShiftCount(db, key(), s.id, { countedCash: PRICE })); // nothing to explain
    expect((await shifts(FO))[0].state).toBe("closed");
  });
  it("a manager: refused with too little, paid from the money she opened her drawer with", async () => {
    const id = await approved(await newFo()), MGR = await w.person(w.A, "manager", w.A.b1);
    const { shiftId } = await w.as(MGR, (db) => openShift(db, key(), { openingFloat: PRICE - 1 }));
    expect(await why(w.as(MGR, (db) => payRefund(db, key(), id, "cash")))).toBe(SHORT);
    expect(await expected(shiftId)).toBe(PRICE - 1);
    const other = await w.person(w.A, "manager", w.A.b1);
    const { shiftId: own } = await w.as(other, (db) => openShift(db, key(), { openingFloat: PRICE }));
    await w.as(other, (db) => payRefund(db, key(), id, "cash"));
    expect([await expected(own), (await state(id)).shift_id]).toEqual([0, own]);
  });
  it("two refunds at the same moment and money for one: one is paid, the drawer is never below zero", async () => {
    const FO = await newFo(), a = await approved(FO), b = await approved(FO);
    const [s] = await shifts(FO);
    const other = await approved(await newFo()); // paid in cash by a colleague: that money lies in the colleague's drawer
    await w.as(FO, (db) => payRefund(db, key(), other, "cash"));
    const r = await Promise.all([a, b].map((id) => why(w.as(FO, (db) => payRefund(db, key(), id, "cash")))));
    expect(r.sort()).toEqual([SHORT, "ok"]);
    expect(await expected(s.id)).toBe(0);
  });
  it("another branch and another clinic do not reach it; the drawer of one branch is not that of another", async () => {
    const FO = await newFo(), id = await approved(FO);
    for (const p of [w.FO2, w.MGR2, BFIN]) expect(await code(w.as(p, (db) => payRefund(db, key(), id, "cash")))).toBe("ERR_NOT_FOUND");
    for (const p of [w.FO2, BFIN]) expect(await code(holds(p, 1, w.A.b1))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)$/);
    expect(await code(holds(w.DOC, 1))).toBe("ERR_FORBIDDEN");
    expect(await holds(w.AU, 1)).toBe(false);
    const own = await w.as(w.OWN, (db) => openShift(db, key(), { branchId: w.A.b2, openingFloat: PRICE }));
    expect([await holds(w.OWN, PRICE, w.A.b2), await holds(w.OWN, PRICE)]).toEqual([true, false]);
    expect(await why(w.as(w.OWN, (db) => payRefund(db, key(), id, "cash")))).toBe(SHORT);
    expect(await expected(own.shiftId)).toBe(PRICE);
  });
});

it("a payout of a balance: finance is refused, the cashier who took the top-up pays", async () => {
  const FO = await newFo(), pid = await w.patient(w.A, w.A.b1, "Pasien Cair");
  await w.as(FO, (db) => topUpBalance(db, key(), pid, null, { method: "cash", amount: 90_000, cashTendered: 90_000 }));
  const r = await w.as(FO, (db) => requestPayout(db, key(), pid, null, { amount: 90_000, cause: "patient", reason: "Pasien pindah kota" }));
  await w.as(w.OWN, (db) => decideApproval(db, r.approval_id, true));
  expect(await why(w.as(w.FIN, (db) => payRefund(db, key(), r.refund_id, "cash")))).toBe(SHORT);
  await w.as(FO, (db) => payRefund(db, key(), r.refund_id, "cash"));
  expect([(await state(r.refund_id)).state, await expected((await shifts(FO))[0].id)]).toEqual(["paid", 0]);
});

it("a DP paid back: the manager without that money is refused and the appointment stays; from her own drawer it goes", async () => {
  const pid = await w.patient(w.A, w.A.b1, "Pasien DP Kembali"), MGR = await w.person(w.A, "manager", w.A.b1);
  const at = new Date(Math.floor(Date.now() / 60_000) * 60_000 + 30 * 3_600_000);
  await w.h.admin.query(`alter table appointments disable trigger appointments_guard`);
  const apt = (await sql(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
     values ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '30 minutes', 'booked', 'phone', $7, 'fo_cashier') returning id`, [w.A.tenantId, w.A.b1, pid, dpVersion, w.DOC.staffId, at, w.FO.staffId]))[0].id as string;
  await w.h.admin.query(`alter table appointments enable always trigger appointments_guard`);
  const d = (await w.as(w.FO, (db) => receiveDeposit(db, key(), apt, { method: "cash", cashTendered: 500_000 }))).deposit_id;
  const back = () => w.as(MGR, (db) => refundDepositForClinic(db, key(), d, { method: "cash", reason: "Dokter sakit" }));
  expect(await why(back())).toBe(SHORT);
  expect([await shifts(MGR), (await sql(`select state from appointments where id = $1`, [apt]))[0].state]).toEqual([[], "booked"]);
  const { shiftId } = await w.as(MGR, (db) => openShift(db, key(), { openingFloat: DP }));
  await back();
  expect(await expected(shiftId)).toBe(0);
});

it("finance reads her own shift and does not count it; the branch manager does", async () => {
  const { shiftId } = await w.as(w.FIN, (db) => openShift(db, key(), { branchId: w.A.b1, openingFloat: 50_000 }));
  expect((await w.as(w.FIN, (db) => getShift(db, shiftId))).can_count).toBe(false);
  expect((await w.as(w.MGR, (db) => getShift(db, shiftId))).can_count).toBe(true);
});

it("change put in a drawer and given to a patient is not taken back; what still lies there is", async () => {
  const FO = await newFo(), id = await approved(await newFo());
  const { shiftId } = await w.as(FO, (db) => openShift(db, key(), { openingFloat: 0 }));
  const fill = () => w.as(w.MGR, (db) => recordMove(db, key(), null, { kind: "drawer", amount: PRICE, date: dayAt(), drawerOf: FO.staffId }));
  const m = await fill();
  await w.as(FO, (db) => payRefund(db, key(), id, "cash"));
  expect(await why(w.as(w.MGR, (db) => reverseMove(db, key(), m.moveId, "Salah laci")))).toBe(SHORT);
  const n = await fill();
  await w.as(w.MGR, (db) => reverseMove(db, key(), n.moveId, "Salah laci"));
  expect(await expected(shiftId)).toBe(0);
});
