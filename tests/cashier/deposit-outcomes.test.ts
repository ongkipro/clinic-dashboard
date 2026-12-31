// P07 (rulebook 1 to 5, 7, 8 and 14; migration 0262): what happens to a booking DP when the ordinary road ends. The patient came and the booked service is
// not billed, or costs less than the DP; the doctor or the clinic stops the visit; the clinic cancels or moves the date; she was here on another visit;
// the forfeit was wrong; the DP comes from the old system. Every command: wrong role, other branch, other clinic, double click. Synthetic data (MIG-2).
import { forfeitTerms } from "./dp-forfeit";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openAppPool } from "../../src/db/rls/pool";
import { APP_GROUP_ROLE } from "../../src/db/rls/context";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { applyDeposit, attachOpeningDeposit, cancelAppointmentByClinic, receiveDeposit, refundDepositForClinic } from "../../src/modules/cashier/deposits/deposits";
import {
  chooseDeposit, closeVisited, correctForfeit, depositDesk, type DeskGroup, settleDeposit, stopOfVisit, stopVisit, undoCorrection, withdrawStop,
} from "../../src/modules/cashier/deposits/outcomes";
import { noRoomToday } from "../../src/modules/cashier/deposits/holds";
import { issueKasirInvoice, type KasirLine, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { payRefund } from "../../src/modules/cashier/receivables/receivables";
import { openShift } from "../../src/modules/cashier/shifts/shifts";
import { refundDetail, requestPayout } from "../../src/modules/cashier/refunds/refunds";
import { publish } from "../../src/modules/catalog/catalog";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { cancelPackage, topUpBalance } from "../../src/modules/packages/packages";
import {
  appointmentDetail, cancelAppointment, cancelAppointmentShown, cancelByClinicShown, markNoShow, noShowResults, reschedule, rescheduleByClinic, rescheduleShown,
} from "../../src/modules/scheduling/appointments/appointments";
import { setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { unusual } from "../../src/modules/reporting/review/review";
import { changeSetting } from "../../src/modules/settings/settings";
import { checkIn, closeVisit } from "../../src/modules/visits/visits";
import { runOutboxBatch } from "../../src/workers/outbox";
import { agoToday } from "../support/dates";
import { addDays, code, dayAt, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";
import { resolveContext } from "../../src/modules/org/identity";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }) })); // the remembered drawer (0677)
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/components/ui/button", () => import("../../src/components/ui/button"));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));
const { cancelAction } = await import("../../src/app/(app)/jadwal/actions");

let w: PackageWorld;
let dp: { itemId: string; versionId: string }; // Rp500.000 with a DP of Rp200.000
let BFO: P; let CS: P;
const H = 3_600_000;
const DP = 200_000;

beforeAll(async () => {
  w = await packageWorld();
  BFO = await w.person(w.B, "fo_cashier", w.B.b1);
  CS = await w.person(w.A, "central_cs");
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "DP-LAS" }, {
    name: "Laser DP", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    resources: [{ kind: "room", code: "consultation" }], booking_dp_enabled: true, booking_dp_amount: DP,
  } as never, "Layanan baru"));
  if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
  dp = { itemId: v.itemId, versionId: v.versionId };
  await w.as(w.OWN, (db) => setHours(db, w.A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "23:45" }))));
  await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Konsul", kind: "consultation" }));
  await w.as(w.OWN, (db) => setServices(db, w.A.b1, [dp.itemId, w.facial]));
  const start = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
  for (const week of new Set([0, 7].map((n) => start(dayAt(n))))) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(week, i)).filter((d) => d >= dayAt());
    await w.as(w.OWN, (db) => setWeek(db, w.A.b1, week, [w.DOC.staffId], days.map((d) => ({ staffId: w.DOC.staffId, date: d, starts: "00:00", ends: "23:45", kind: "work" as const }))));
  }
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
  await w.as(w.OWN, forfeitTerms);
}, 300_000);
afterAll(() => w?.close());

const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
const drained = async () => {
  const worker = await openAppPool({ connectionString: w.h.urlAs(await w.h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  try {
    for (let i = 0; i < 80; i++) {
      const [x] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "dp-outcomes", limit: 200, leaseSeconds: 5 });
      expect(x.failed).toBe(0);
      if (x.done + x.skipped === 0) break;
    }
  } finally { await worker.end(); }
};
// patient balance and money between branches, per branch: in the journal and in the detailed lists
const perBranch = async (of: "books" | "lists") => Object.fromEntries((await q(of === "books"
  ? `select a.key || ':' || l.branch_id k, sum(l.credit - l.debit)::int v from journal_lines l join ledger_accounts a on a.id = l.account_id
      where l.tenant_id = $1 and a.key in ('liability_patient_balance','inter_branch_clearing') group by 1 having sum(l.credit - l.debit) <> 0 order by 1`
  : `select case ledger when 'patient_balance' then 'liability_patient_balance' else 'inter_branch_clearing' end || ':' || branch_id k, sum(amount)::int v
      from subledger_movements($1, array['patient_balance','inter_branch']) group by 1 having sum(amount) <> 0 order by 1`, [w.A.tenantId])).map((x) => [x.k, x.v]));
const dep = async (id: string) => (await q(`select state, decision_code code, amount::int amount, decision_note note from booking_deposits where id = $1`, [id]))[0];
const claim = async (id: string) => (await q(`select state, cause, refund_id from deposit_claims where deposit_id = $1`, [id]))[0];
const apState = async (id: string) => (await q(`select state, cancel_cause, state_reason from appointments where id = $1`, [id]))[0];
async function guardOff<T>(table: string, fn: () => Promise<T>): Promise<T> {
  await w.h.admin.query(`alter table ${table} disable trigger ${table}_guard`);
  try { return await fn(); } finally { await w.h.admin.query(`alter table ${table} enable always trigger ${table}_guard`); }
}
// A booking made three days ago for `hours` from now (whole minutes; no slot arithmetic, so the time of day never matters), with its DP.
async function booking(pid: string, hours: number, o: { method?: "cash" | "transfer" | "balance"; madeAgo?: number; state?: string; dep?: boolean } = {}) {
  const at = new Date(Math.floor((Date.now() + hours * H) / 60_000) * 60_000);
  const id = await guardOff("appointments", async () => (await q(
    `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as, created_at)
     values ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '1 minute', 'booked', 'phone', $7, 'fo_cashier', now() - make_interval(mins => $8)) returning id`,
    [w.A.tenantId, w.A.b1, pid, dp.versionId, w.DOC.staffId, at, w.FO.staffId, o.madeAgo ?? 3 * 1440]))[0].id as string);
  if (o.dep === false) return { apt: id, d: "" };
  const m = o.method ?? "cash";
  const r = await w.as(w.FO, (db) => receiveDeposit(db, key(), id, m === "cash" ? { method: "cash", cashTendered: DP } : { method: m }));
  return { apt: id, d: r.deposit_id };
}
/** A booking that has arrived: an open visit. The clock of the booking is now, so check-in accepts it at any time of day. */
async function arrived(name = "Pasien Datang", o: Parameters<typeof booking>[2] = {}) {
  const pid = await w.patient(w.A, w.A.b1, name);
  if (o?.method === "balance") await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, { method: "cash", amount: DP, cashTendered: DP }));
  const b = await booking(pid, 0, o);
  const { visitId } = await w.as(w.FO, (db) => checkIn(db, key(), b.apt));
  return { ...b, pid, v: visitId };
}
async function bill(v: string, pid: string, lines: KasirLine[]) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId: v, patientId: pid }));
  const r = await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, lines));
  return { inv: invoiceId, r: r as unknown as { deposit_moved?: number } };
}
const open = async (inv: string) => Number((await q(`select kasir_outstanding(tenant_id, id) o from invoices where id = $1`, [inv]))[0].o);
const seen = (v: string, branch = w.A.b1) => w.as({ ...w.DOC, branch }, (db) => openExam(db, key(), v)); // a doctor's note: the visit counts
const pending = async (invoice: string) => (await q(`select l.discount_approval_id a from invoice_lines l where l.invoice_id = $1 and l.discount_approval_id is not null`, [invoice]))[0].a as string;
const desk = async (p: P, g: DeskGroup, branch: string | null = null) => (await w.as(p, (db) => depositDesk(db, branch))).deposits.filter((x) => x.group === g).map((x) => x.id);

describe("the patient came (rulebook 1)", () => {
  it("the booked service costs less than the DP: the whole DP to the balance, the bill paid from it in the same step, the rest stays", async () => {
    const a = await arrived();
    const { inv, r } = await bill(a.v, a.pid, [{ itemId: dp.itemId, quantity: 1, discount: 350_000, why: { reason: "setia" } }]);
    // the discount waits: nothing moves yet, and the visit cannot close (DEC-093)
    expect([r.deposit_moved, (await dep(a.d)).state, await w.balance(a.pid)]).toEqual([0, "held", 0]);
    expect(await why(w.as(w.FO, (db) => settleDeposit(db, key(), a.d, "balance")))).toBe("ERR_VERSION_CONFLICT:discount_pending");
    expect(await code(w.as(w.FO, (db) => closeVisit(db, key(), a.v)))).toBe("ERR_VERSION_CONFLICT");
    await w.as(w.OWN, async (db) => decideApproval(db, await pending(inv), true, "Setuju"));
    expect(await dep(a.d)).toMatchObject({ state: "moved_to_balance", code: "arrived_not_billed" });
    expect([await open(inv), await w.balance(a.pid)]).toEqual([0, 50_000]);
  });
  it("the discount refused: the full price is there again and takes the DP as usual", async () => {
    const a = await arrived();
    const { inv } = await bill(a.v, a.pid, [{ itemId: dp.itemId, quantity: 1, discount: 350_000, why: { reason: "setia" } }]);
    await w.as(w.OWN, async (db) => decideApproval(db, await pending(inv), false, "Tidak bisa"));
    expect([(await dep(a.d)).state, await open(inv), await w.balance(a.pid)]).toEqual(["applied", 300_000, 0]);
  });
  it("another service is billed: the DP waits, one button moves it and pays that bill; a double click moves it once", async () => {
    const a = await arrived();
    const { inv } = await bill(a.v, a.pid, [{ itemId: w.facial, quantity: 1 }]);
    expect((await dep(a.d)).state).toBe("held");
    const k = key();
    const go = () => w.as(w.FO, (db) => settleDeposit(db, k, a.d, "balance"));
    const [x, y] = await Promise.all([go(), go()]);
    expect([x, y]).toEqual([x, { deposit_id: a.d, amount: DP, paid: DP }]);
    expect([await open(inv), await w.balance(a.pid), (await q(`select count(*)::int c from balance_entries where source_id = $1`, [a.d]))[0].c]).toEqual([400_000, 0, 1]);
    expect(await why(w.as(w.FO, (db) => settleDeposit(db, key(), a.d, "balance")))).toBe("ERR_VERSION_CONFLICT:deposit_decided");
  });
  it("nobody acts: closing the visit moves it when the patient was seen; closing twice moves it once", async () => {
    const a = await arrived();
    await seen(a.v);
    await w.h.admin.query(`update visits set doctor = 'done' where id = $1`, [a.v]);
    const k = key();
    await Promise.all([1, 2].map(() => w.as(w.FO, (db) => closeVisit(db, k, a.v))));
    expect(await dep(a.d)).toMatchObject({ state: "moved_to_balance", code: "arrived_not_billed" });
    expect(await w.balance(a.pid)).toBe(DP);
    // the doctor says afterwards that she stopped it: the right to money is still there, up to what is unused
    expect(await w.as(w.DOC, (db) => stopOfVisit(db, a.v))).toEqual({ cause: null, state: null, open: true });
    await w.as(w.DOC, (db) => stopVisit(db, key(), a.v, "declined"));
    expect(await claim(a.d)).toMatchObject({ state: "balance", cause: "declined" });
    expect(await desk(w.FO, "balance")).toContain(a.d);
  });
  it("a check-in alone never blocks closing, and the DP waits for the manager: balance or, with a reason, forfeited", async () => {
    const a = await arrived(); const b = await arrived();
    for (const x of [a, b]) await w.as(w.FO, (db) => closeVisit(db, key(), x.v));
    expect([(await dep(a.d)).state, (await desk(w.MGR, "stuck")).filter((x) => [a.d, b.d].includes(x)).length]).toEqual(["held", 2]);
    expect(await why(w.as(w.FO, (db) => settleDeposit(db, key(), a.d, "balance", "Pasien pulang")))).toBe("ERR_FORBIDDEN:manager_settles");
    expect(await why(w.as(w.MGR, (db) => settleDeposit(db, key(), a.d, "balance")))).toBe("ERR_INVALID_INPUT:reason");
    await w.as(w.MGR, (db) => settleDeposit(db, key(), a.d, "balance", "Pasien pulang sebelum dipanggil"));
    await w.as(w.OWN, (db) => settleDeposit(db, key(), b.d, "forfeit", "Pasien menolak menunggu"));
    expect([await dep(a.d), await dep(b.d)]).toMatchObject([{ state: "moved_to_balance", note: "Pasien pulang sebelum dipanggil" }, { state: "forfeited", code: "arrived_without_care" }]);
  });
  it("a DP already stuck on a closed visit where care was given is never forfeited", async () => {
    const a = await arrived();
    await seen(a.v);
    await w.h.admin.query(`update visits set doctor = 'done', closed_at = now(), closed_by = checked_in_by where id = $1`, [a.v]); // closed before this rule
    expect(await why(w.as(w.MGR, (db) => settleDeposit(db, key(), a.d, "forfeit", "Uji")))).toBe("ERR_VERSION_CONFLICT:patient_was_seen");
    await w.as(w.MGR, (db) => settleDeposit(db, key(), a.d, "balance", "DP lama yang tertinggal"));
    expect(await w.balance(a.pid)).toBe(DP);
  });
  it("Pakai DP on a bill whose line has less left than the DP does the same", async () => {
    const a = await arrived();
    const pre = await bill(a.v, a.pid, [{ itemId: w.facial, quantity: 1 }]);
    expect(await why(w.as(w.FO, (db) => applyDeposit(db, key(), pre.inv)))).toBe("ERR_VERSION_CONFLICT:no_line_for_deposit");
  });
});

describe("the patient was not treated (rulebook 2)", () => {
  it("the cashier records, the doctor confirms with one tap; she chooses money: held in every branch until a second person confirms and it is paid", async () => {
    const a = await arrived("Pasien Dihentikan");
    expect(await w.as(w.FO, (db) => stopVisit(db, key(), a.v, "doctor"))).toEqual({ deposit_id: a.d, state: "unconfirmed" });
    expect(await why(w.as(w.FO, (db) => chooseDeposit(db, key(), a.d, "money")))).toBe("ERR_VERSION_CONFLICT:stop_unconfirmed");
    const tap = key();
    await Promise.all([1, 2].map(() => w.as(w.DOC, (db) => stopVisit(db, tap, a.v, "doctor"))));
    expect(await claim(a.d)).toMatchObject({ state: "waiting", cause: "doctor" });
    expect(await why(w.as(w.DOC, (db) => stopVisit(db, key(), a.v, "declined")))).toBe("ERR_VERSION_CONFLICT:deposit_decided");
    const k = key();
    const ask = () => w.as(w.FO, (db) => chooseDeposit(db, k, a.d, "money", { bank: "BCA", holder: "Pasien Dihentikan", number: "1234567890" }));
    const [x, y] = await Promise.all([ask(), ask()]);
    expect(x).toEqual(y);
    expect(x).toMatchObject({ state: "asked", amount: DP });
    expect(await why(w.as(w.FO, (db) => chooseDeposit(db, key(), a.d, "money")))).toBe("ERR_VERSION_CONFLICT:already_asked");
    // the money is hers until it is paid out: no bill in any branch takes it, no other payout counts it
    const other = await w.visit(a.pid, w.A.b2);
    const { invoiceId } = await w.as(w.FO2, (db) => openKasirInvoice(db, key(), { visitId: other, patientId: a.pid }));
    await w.as(w.FO2, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
    expect(await why(w.as(w.FO2, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount: 1 }])))).toBe("ERR_BALANCE_INSUFFICIENT:held_for_refund");
    expect(await code(w.as(w.FO, (db) => requestPayout(db, key(), a.pid, null, { amount: 1, cause: "patient", reason: "Minta saldo" })))).toBe("ERR_BALANCE_INSUFFICIENT");
    const row = (await w.as(w.FO, (db) => depositDesk(db, null))).deposits.find((d) => d.id === a.d)!;
    expect([row.group, row.refund_state, Math.round((Date.parse(row.due_at!) - Date.parse(row.asked_at!)) / 86_400_000)]).toEqual(["asked", "requested", 7]);
    // the branch manager may confirm it; the one who asked may not
    const approval = (await q(`select approval_id a from refunds where id = $1`, [x.refund_id]))[0].a as string;
    expect(await code(w.as(w.FO, (db) => decideApproval(db, approval, true)))).not.toBe("ok");
    await w.as(w.MGR, (db) => decideApproval(db, approval, true, "Setuju"));
    await w.as(w.FO, (db) => payRefund(db, key(), x.refund_id!, "cash"));
    expect([await w.balance(a.pid), (await claim(a.d)).state, await desk(w.FO, "asked")]).toEqual([0, "balance", expect.not.arrayContaining([a.d])]);
    expect(await why(w.as(w.FO, (db) => chooseDeposit(db, key(), a.d, "money")))).toBe("ERR_VERSION_CONFLICT:already_asked");
  });
  it("no answer: closing the visit puts it in the balance and the money can still be asked, up to what is unused; the clinic's money is spent last", async () => {
    const a = await arrived("Pasien Belum Pilih");
    await w.as(w.MGR, (db) => stopVisit(db, key(), a.v, "clinic"));
    await w.as(w.FO, (db) => closeVisit(db, key(), a.v));
    expect([await dep(a.d), await claim(a.d)]).toMatchObject([{ state: "moved_to_balance", code: "visit_stopped" }, { state: "balance" }]);
    await w.as(w.FO, (db) => topUpBalance(db, key(), a.pid, null, { method: "cash", amount: 100_000, cashTendered: 100_000 }));
    const v = await w.visit(a.pid, w.A.b1);
    const { inv } = await bill(v, a.pid, [{ itemId: w.facial, quantity: 1 }]);
    await w.as(w.FO, (db) => receivePayment(db, key(), inv, [{ method: "balance", amount: 150_000 }]));
    const row = (await w.as(w.FO, (db) => depositDesk(db, null))).deposits.find((d) => d.id === a.d)!;
    expect(row.claimable).toBe(150_000); // 300.000 less 150.000 used: her own 100.000 went first
    // a refused request gives the amount free again and she may ask once more
    const r = await w.as(w.FO, (db) => chooseDeposit(db, key(), a.d, "money"));
    const approval = async (id: string) => (await q(`select approval_id a from refunds where id = $1`, [id]))[0].a as string;
    await w.as(w.MGR, async (db) => decideApproval(db, await approval(r.refund_id!), false, "Rekening salah"));
    expect(await w.as(w.MGR, (db) => chooseDeposit(db, key(), a.d, "money"))).toMatchObject({ amount: 150_000 });
    expect(await why(w.as(w.OWN, (db) => chooseDeposit(db, key(), a.d, "money")))).toBe("ERR_VERSION_CONFLICT:already_asked");
  });
  it("a DP in the balance does not open a way out for paylater money of the same amount", async () => {
    const a = await arrived("Pasien Belum Pilih");
    await w.as(w.MGR, (db) => stopVisit(db, key(), a.v, "clinic"));
    await w.as(w.FO, (db) => closeVisit(db, key(), a.v));
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode: ["tunai", "qris", "edc", "transfer", "saldo", "paylater"], provider: "mock", link_jam: 24 }, reason: "Uji paylater" }));
    const { invoiceId, pkg } = await w.sell(w.FO, a.pid, await w.packageItem("DP-PLT", DP, [{ serviceItemId: w.facial, count: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "paylater", amount: DP, details: { provider: "Kredivo", reference: "KRD-DP-1" } }]));
    await w.as(w.OWN, (db) => cancelPackage(db, key(), pkg, "Pasien pindah kota"));
    const out = () => w.as(w.FO, (db) => requestPayout(db, key(), a.pid, w.A.b1, { amount: DP, cause: "patient", reason: "Minta uang kembali" }));
    const ways = [];
    for (let i = 0; i < 2; i++) {
      const { refund_id } = await out();
      ways.push((await w.as(w.FO, (db) => refundDetail(db, refund_id))).by_paylater);
    }
    expect(ways.sort()).toEqual([false, true]); // the DP one way, the package money back through the provider
  });
  it("paid out once: the claim leaves the desk, also when she has other money in the balance", async () => {
    const a = await arrived("Pasien Sudah Dibayar");
    await w.as(w.DOC, (db) => stopVisit(db, key(), a.v, "doctor"));
    await w.as(w.FO, (db) => topUpBalance(db, key(), a.pid, null, { method: "cash", amount: 500_000, cashTendered: 500_000 }));
    const r = await w.as(w.FO, (db) => chooseDeposit(db, key(), a.d, "money"));
    await w.as(w.MGR, async (db) => decideApproval(db, (await q(`select approval_id a from refunds where id = $1`, [r.refund_id]))[0].a, true, "Setuju"));
    await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id!, "cash"));
    expect(await w.balance(a.pid)).toBe(500_000);
    expect((await w.as(w.FO, (db) => depositDesk(db, null))).deposits.filter((d) => d.id === a.d)).toEqual([]);
  });
  it("a stop recorded by mistake is withdrawn while the doctor has not confirmed it; nothing else changes, and it can be recorded again", async () => {
    const a = await arrived("Pasien Salah Catat");
    await w.as(w.FO, (db) => stopVisit(db, key(), a.v, "declined"));
    for (const [p, x] of [[w.NUR, "ERR_FORBIDDEN"], [w.FIN, "ERR_FORBIDDEN"], [w.AU, "ERR_FORBIDDEN"], [CS, "ERR_FORBIDDEN"], [w.FO2, "ERR_NOT_FOUND"], [w.MGR2, "ERR_NOT_FOUND"], [BFO, "ERR_NOT_FOUND"], [w.BOWN, "ERR_NOT_FOUND"]] as [P, string][])
      expect(await code(w.as(p, (db) => withdrawStop(db, key(), a.v))), p.role).toBe(x);
    const k = key();
    const [x, y] = await Promise.all([1, 2].map(() => w.as(w.FO, (db) => withdrawStop(db, k, a.v))));
    expect([x, y]).toEqual([y, { deposit_id: a.d, state: "withdrawn" }]);
    expect([(await dep(a.d)).state, (await claim(a.d)).state, await desk(w.FO, "arrived")]).toEqual(["held", "closed", expect.arrayContaining([a.d])]);
    expect(await why(w.as(w.FO, (db) => withdrawStop(db, key(), a.v)))).toBe("ERR_VERSION_CONFLICT:stop_not_open");
    expect(await w.as(w.DOC, (db) => stopOfVisit(db, a.v))).toEqual({ cause: null, state: null, open: true });
    // recorded again, now by another person, and confirmed: it can no longer be withdrawn
    await w.as(w.MGR, (db) => stopVisit(db, key(), a.v, "doctor"));
    expect(await q(`select state, opened_as from deposit_claims where deposit_id = $1`, [a.d])).toEqual([{ state: "unconfirmed", opened_as: "manager" }]);
    await w.as(w.DOC, (db) => stopVisit(db, key(), a.v, "doctor"));
    expect(await why(w.as(w.MGR, (db) => withdrawStop(db, key(), a.v)))).toBe("ERR_VERSION_CONFLICT:stop_not_open");
    expect(await claim(a.d)).toMatchObject({ state: "waiting", cause: "doctor" });
  });
  it("the doctor never confirmed and the visit is closed: withdrawn, the manager settles it, forfeit included, and a wrong forfeit still gives the money back", async () => {
    const a = await arrived("Pasien Tidak Dipastikan");
    await w.as(w.FO, (db) => stopVisit(db, key(), a.v, "doctor"));
    await w.as(w.FO, (db) => closeVisit(db, key(), a.v));
    expect([(await dep(a.d)).state, await desk(w.MGR, "unconfirmed")]).toEqual(["held", expect.arrayContaining([a.d])]);
    expect(await why(w.as(w.MGR, (db) => settleDeposit(db, key(), a.d, "forfeit", "Pasien pergi")))).toBe("ERR_VERSION_CONFLICT:patient_was_seen");
    await w.as(w.MGR, (db) => withdrawStop(db, key(), a.v));
    expect(await desk(w.MGR, "stuck")).toContain(a.d);
    await w.as(w.MGR, (db) => settleDeposit(db, key(), a.d, "forfeit", "Pasien pergi sebelum dipanggil"));
    await w.as(w.OWN, (db) => correctForfeit(db, key(), a.d, "mistake", "Ternyata dokter tidak ada"));
    expect(await claim(a.d)).toMatchObject({ state: "balance", cause: "clinic" });
    expect(await w.as(w.FO, (db) => chooseDeposit(db, key(), a.d, "money"))).toMatchObject({ state: "asked", amount: DP });
  });
  it("roles, branches and clinics; a DP that paid a bill is refunded there; one paid from the balance goes straight back", async () => {
    const a = await arrived();
    for (const [p, x] of [[w.NUR, "ERR_FORBIDDEN"], [w.FIN, "ERR_FORBIDDEN"], [w.AU, "ERR_FORBIDDEN"], [CS, "ERR_FORBIDDEN"], [w.FO2, "ERR_NOT_FOUND"], [BFO, "ERR_NOT_FOUND"], [{ ...w.DOC, branch: w.A.b2 }, "ERR_NOT_FOUND"]] as [P, string][])
      expect(await code(w.as(p, (db) => stopVisit(db, key(), a.v, "doctor"))), p.role).toBe(x);
    for (const p of [w.FO, w.DOC]) expect(await why(w.as(p, (db) => stopVisit(db, key(), a.v, "clinic"))), p.role).toBe("ERR_FORBIDDEN:clinic_cause");
    for (const [p, x] of [[w.FO, "ERR_FORBIDDEN"], [w.NUR, "ERR_FORBIDDEN"], [w.OWN, "ERR_FORBIDDEN"], [{ ...w.DOC, branch: w.A.b2 }, "ERR_NOT_FOUND"]] as [P, string][])
      expect(await code(w.as(p, (db) => stopOfVisit(db, a.v))), p.role).toBe(x);
    await bill(a.v, a.pid, [{ itemId: dp.itemId, quantity: 1 }]);
    expect(await why(w.as(w.DOC, (db) => stopVisit(db, key(), a.v, "doctor")))).toBe("ERR_VERSION_CONFLICT:deposit_on_bill");
    const s = await arrived("Pasien Saldo", { method: "balance" });
    expect(await w.as(w.DOC, (db) => stopVisit(db, key(), s.v, "doctor"))).toMatchObject({ state: "balance" });
    expect([await w.balance(s.pid), await why(w.as(w.FO, (db) => chooseDeposit(db, key(), s.d, "money")))]).toEqual([DP, "ERR_VERSION_CONFLICT:nothing_left"]);
  });
});

describe("the clinic cancels or moves the date (rulebook 3 and 4)", () => {
  it("cancelled by the clinic: it waits for her choice, is not in the balance and not forfeited; she chooses the balance once", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Dibatalkan Klinik");
    const b = await booking(pid, 5);
    expect(await w.as(w.MGR, (db) => cancelByClinicShown(db, key(), b.apt, "Alat rusak", "waiting"))).toMatchObject({ result: "waiting" });
    expect([(await dep(b.d)).state, await claim(b.d), await w.balance(pid)]).toMatchObject(["held", { state: "waiting", cause: "clinic" }, 0]);
    expect(await desk(w.FO, "waiting")).toContain(b.d);
    expect((await w.as(w.FO, (db) => appointmentDetail(db, b.apt))).deposit).toMatchObject({ state: "held", resultNow: "waiting" });
    await w.as(w.FO, (db) => chooseDeposit(db, key(), b.d, "balance"));
    expect([await dep(b.d), await w.balance(pid)]).toMatchObject([{ state: "moved_to_balance", code: "clinic_cancel" }, DP]);
    expect(await why(w.as(w.FO, (db) => chooseDeposit(db, key(), b.d, "balance")))).toBe("ERR_VERSION_CONFLICT:deposit_decided");
  });
  it("the page: the answer was lost, then another choice for the DP under the same key: refused, never \"cancelled\" over the first choice", async () => {
    const context = await resolveContext(w.app, w.MGR.acc, { tenantId: w.MGR.tenantId, actingRole: "manager", activeBranchId: w.MGR.branch });
    io.pool = w.app; io.rc = { kind: "ok", active: { context, branches: [] } };
    for (const [one, other, saldo] of [["saldo", "tunggu", DP], ["tunggu", "saldo", 0]] as const) {
      const pid = await w.patient(w.A, w.A.b1, "Pasien Dua Pilihan"), b = await booking(pid, 5), k = key();
      const press = (dp: string) => {
        const f = new FormData();
        for (const [name, v] of Object.entries({ ctx_t: w.MGR.tenantId, ctx_r: "manager", ctx_b: w.MGR.branch!, key: k, id: b.apt, cause: "klinik", reason: "Alat rusak", shown: "waiting", dp, ...(dp === "saldo" ? { deposit: b.d } : {}) })) f.set(name, v);
        return cancelAction({ n: 3 }, f);
      };
      for (let i = 0; i < 2; i++) expect(await press(one)).toMatchObject({ n: 4, ok: "Janji dibatalkan oleh klinik. DP pasien tidak hangus." });
      expect(await press(other), other).toMatchObject({ n: 3, error: expect.any(String) });
      expect(await w.balance(pid)).toBe(saldo);
    }
  });
  it("money straight away at the counter still works, and closes the choice", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const b = await booking(pid, 5);
    await w.as(w.MGR, (db) => cancelAppointmentByClinic(db, key(), b.apt, "Dokter sakit"));
    await w.as(w.MGR, (db) => openShift(db, key(), { openingFloat: DP })); // cash leaves the drawer of who gives it (0556)
    await w.as(w.MGR, (db) => refundDepositForClinic(db, key(), b.d, { method: "cash", reason: "Pasien minta uang" }));
    expect([(await dep(b.d)).state, (await claim(b.d)).state]).toEqual(["refunded", "closed"]);
  });
  it("Ubah Jadwal by the clinic inside 24 hours keeps the money; the new date needs no DP; the patient's own move forfeits it", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Dipindah Klinik");
    const b = await booking(pid, 2);
    const to = new Date(`${dayAt(3)}T10:00:00+07:00`);
    for (const p of [w.FO, CS]) expect(await why(w.as(p, (db) => rescheduleByClinic(db, key(), b.apt, to, w.DOC.staffId, "waiting", "Dokter sakit"))), p.role).toBe("ERR_FORBIDDEN:clinic_cause");
    for (const p of [w.MGR2, w.BMGR]) expect(await code(w.as(p, (db) => rescheduleByClinic(db, key(), b.apt, to, w.DOC.staffId, "waiting", "Dokter sakit")))).toMatch(/ERR_NOT_FOUND|ERR_FORBIDDEN/);
    expect(await why(w.as(w.MGR, (db) => rescheduleByClinic(db, key(), b.apt, to, w.DOC.staffId, "waiting", " ")))).toBe("ERR_INVALID_INPUT:reason");
    const k = key();
    const go = () => w.as(w.MGR, (db) => rescheduleByClinic(db, k, b.apt, to, w.DOC.staffId, "waiting", "Dokter sakit"));
    const [x, y] = await Promise.all([go(), go()]);
    expect([x.appointmentId, x.deposit]).toEqual([y.appointmentId, "waiting"]);
    expect([(await dep(b.d)).state, (await claim(b.d)).state]).toEqual(["held", "waiting"]);
    const fresh = await w.as(w.FO, (db) => appointmentDetail(db, x.appointmentId));
    expect([fresh.state, fresh.deposit, fresh.movedFrom?.deposit]).toEqual(["booked", null, "waiting"]);
    const own = await booking(await w.patient(w.A, w.A.b1), 3);
    await w.as(w.FO, (db) => reschedule(db, key(), own.apt, new Date(`${dayAt(3)}T12:00:00+07:00`), w.DOC.staffId));
    expect(await dep(own.d)).toMatchObject({ state: "forfeited", code: "patient_reschedule_after_cutoff" });
  });
  it("the clinic's reason stays on the moved booking, with or without a DP", async () => {
    for (const [i, withDp] of [true, false].entries()) {
      const b = await booking(await w.patient(w.A, w.A.b1), 6, { dep: withDp });
      await w.as(w.MGR, (db) => rescheduleByClinic(db, key(), b.apt, new Date(`${dayAt(5)}T${10 + i * 2}:00:00+07:00`), w.DOC.staffId, withDp ? "waiting" : "none", " Alat laser rusak "));
      expect(await apState(b.apt)).toMatchObject({ state: "rescheduled", state_reason: "Alat laser rusak" });
      expect((await w.as(w.FO, (db) => appointmentDetail(db, b.apt))).reason).toBe("Alat laser rusak");
    }
  });
  it("the owner's list names who declared the clinic's cause, not who recorded the patient's choice", async () => {
    const b = await booking(await w.patient(w.A, w.A.b1), 5);
    await w.as(w.MGR, (db) => cancelAppointmentByClinic(db, key(), b.apt, "Alat rusak di ruang laser"));
    await w.as(w.FO, (db) => chooseDeposit(db, key(), b.d, "balance"));
    const { rows } = await w.as(w.OWN, (db) => unusual(db, { from: dayAt(), to: dayAt() }));
    expect(rows.find((x) => x.id === b.d)).toMatchObject({ kind: "deposit_exception", amount: DP, marks: ["clinic"], by: { role: "manager" }, reason: "Alat rusak di ruang laser" });
  });
  it("choosing and settling: wrong role, other branch, other clinic; bad input", async () => {
    const b = await booking(await w.patient(w.A, w.A.b1), 5);
    await w.as(w.MGR, (db) => cancelAppointmentByClinic(db, key(), b.apt, "Dokter sakit"));
    for (const [p, x] of [[w.DOC, "ERR_FORBIDDEN"], [w.AU, "ERR_FORBIDDEN"], [CS, "ERR_FORBIDDEN"], [w.FO2, "ERR_NOT_FOUND"], [w.MGR2, "ERR_NOT_FOUND"], [BFO, "ERR_NOT_FOUND"], [w.BOWN, "ERR_NOT_FOUND"]] as [P, string][]) {
      expect(await code(w.as(p, (db) => chooseDeposit(db, key(), b.d, "balance"))), p.role).toBe(x);
      expect(await code(w.as(p, (db) => settleDeposit(db, key(), b.d, "balance"))), p.role).toBe(x);
    }
    expect(await why(w.as(w.FO, (db) => settleDeposit(db, key(), b.d, "balance")))).toBe("ERR_VERSION_CONFLICT:patient_chooses");
    expect(await why(w.as(w.OWN, (db) => chooseDeposit(db, key(), b.d, "money")))).toBe("ERR_FORBIDDEN:owner_payout");
    expect(await why(w.as(w.FO, (db) => chooseDeposit(db, key(), b.d, "money", { bank: "B", holder: "X", number: "1" })))).toBe("ERR_INVALID_INPUT:account");
    expect((await dep(b.d)).state).toBe("held"); // a refused request changes nothing
  });
});

describe("the clinic is the cause, whoever presses the button (P28, question 52; 0325)", () => {
  const ended = async (p: P) => { await w.h.admin.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [p.staffId]); };
  const with_ = (id: string, p: P) => guardOff("appointments", () => q(`update appointments set performer_staff_id = $2 where id = $1`, [id, p.staffId]));
  // A booking one hour from now, past the limit of 24 hours, whose performer the clinic has taken away.
  async function lost(how: "left" | "away", o: Parameters<typeof booking>[2] = {}) {
    const x = await w.person(w.A, "doctor", w.A.b1);
    const pid = await w.patient(w.A, w.A.b1, "Pasien Klinik Penyebab");
    if (o?.method === "balance") await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, { method: "cash", amount: DP, cashTendered: DP }));
    const b = await booking(pid, 1, o);
    await with_(b.apt, x);
    if (how === "left") await ended(x);
    else await q(`insert into staff_leave (tenant_id, branch_id, staff_id, kind, from_date, to_date, reason, created_by) select $1, $2, $3, 'sick', $4, $4, 'Sakit', $5`, [w.A.tenantId, w.A.b1, x.staffId, (await q(`select (starts_at at time zone 'Asia/Jakarta')::date::text d from appointments where id = $1`, [b.apt]))[0].d, w.MGR.staffId]);
    return { ...b, pid, x };
  }
  const past = (id: string) => guardOff("appointments", () => q(`update appointments set starts_at = now() - interval '1 day', ends_at = now() - interval '1 day' + interval '1 minute' where id = $1`, [id]));
  const shownNow = async (id: string) => (await w.as(w.FO, (db) => appointmentDetail(db, id))).deposit?.resultNow;

  it("cancelled an hour before by front office, Central CS or the manager: what was announced happens, the patient chooses, nothing is forfeited", async () => {
    for (const p of [w.FO, CS, w.MGR]) {
      const b = await lost("left");
      expect(await shownNow(b.apt), p.role).toBe("waiting");
      await w.as(p, (db) => cancelAppointment(db, key(), b.apt, "Pasien tidak jadi"));
      expect([(await dep(b.d)).state, await claim(b.d), await w.balance(b.pid)], p.role).toMatchObject(["held", { state: "waiting", cause: "clinic" }, 0]);
      expect(await desk(w.FO, "waiting")).toContain(b.d);
    }
  });
  it("the performer is away that day; a DP paid from the balance goes straight back", async () => {
    const a = await lost("away");
    await w.as(w.FO, (db) => cancelAppointment(db, key(), a.apt, "Pasien tidak jadi"));
    expect((await claim(a.d)).state).toBe("waiting");
    const b = await lost("left", { method: "balance" });
    expect(await shownNow(b.apt)).toBe("moved_to_balance");
    await w.as(w.FO, (db) => cancelAppointment(db, key(), b.apt, "Pasien tidak jadi"));
    expect([(await dep(b.d)).state, await w.balance(b.pid)]).toEqual(["moved_to_balance", DP]);
  });
  it("moved to another day: the DP waits too; pressed twice it is one move", async () => {
    const b = await lost("left");
    const k = key(); const to = new Date(`${dayAt(4)}T14:00:00+07:00`);
    const go = () => w.as(w.FO, (db) => reschedule(db, k, b.apt, to, w.DOC.staffId));
    const [x, y] = await Promise.all([go(), go()]);
    expect(x.appointmentId).toBe(y.appointmentId);
    expect([(await dep(b.d)).state, (await claim(b.d)).state]).toEqual(["held", "waiting"]);
  });
  it("Tidak Datang with nobody there to treat: said before it is pressed, and not forfeited; with the performer there it is", async () => {
    const b = await lost("left"); const ok = await booking(await w.patient(w.A, w.A.b1), 1);
    await past(b.apt); await past(ok.apt);
    await q(`update memberships set effective_from = now() - interval '9 days', effective_to = now() - interval '2 days' where id = (select membership_id from staff where id = $1)`, [b.x.staffId]); // gone before the appointment, not after it
    const said = await w.as(w.FO, (db) => noShowResults(db, w.A.b1, dayAt(-1), dayAt(1)));
    expect([said[b.apt], said[ok.apt]]).toEqual(["waiting", "forfeited"]);
    for (const id of [b.apt, ok.apt]) await w.as(w.FO, (db) => markNoShow(db, key(), id));
    expect([(await dep(b.d)).state, (await claim(b.d)).state, (await dep(ok.d)).state]).toEqual(["held", "waiting", "forfeited"]);
  });
  it("the performer lost the branch before the appointment and left the clinic after it: still the clinic, not a forfeit (0390)", async () => {
    const b = await lost("left"), kept = await lost("left");
    for (const x of [b, kept]) {
      await past(x.apt);
      await q(`update memberships set effective_from = now() - interval '9 days', effective_to = now() - interval '1 hour' where id = (select membership_id from staff where id = $1)`, [x.x.staffId]);
    }
    await q(`delete from staff_branches where staff_role_id in (select id from staff_roles where staff_id = $1)`, [b.x.staffId]);
    const said = await w.as(w.FO, (db) => noShowResults(db, w.A.b1, dayAt(-1), dayAt(1)));
    expect([said[b.apt], said[kept.apt]]).toEqual(["waiting", "forfeited"]); // the other one was there at the appointment
    await w.as(w.FO, (db) => markNoShow(db, key(), b.apt));
    expect([(await dep(b.d)).state, (await claim(b.d)).state]).toEqual(["held", "waiting"]);
  });
  it("closed as came and not served, by front office or by the manager as a no-show: the patient chooses here too, and the figures count the clinic (0390)", async () => {
    for (const [p, out] of [[w.FO, "balance"], [w.MGR, "forfeit"]] as const) {
      const b = await lost("left");
      await guardOff("appointments", () => q(`update appointments set starts_at = ${agoToday("1 minute")}, ends_at = now() + interval '1 day' where id = $1`, [b.apt]));
      await seen(await w.visit(b.pid, w.A.b1), w.A.b1);
      const k = key();
      for (let i = 0; i < 2; i++) expect(await w.as(p, (db) => closeVisited(db, k, b.apt, out, "Pasien dilayani dokter lain")), p.role).toEqual({ appointment_id: b.apt, deposit: "waiting" });
      expect([(await dep(b.d)).state, await claim(b.d), await w.balance(b.pid)], p.role).toMatchObject(["held", { state: "waiting", cause: "clinic" }, 0]);
      expect((await q(`select state, cancel_cause from appointments where id = $1`, [b.apt]))[0]).toEqual({ state: "cancelled", cancel_cause: "clinic" });
      await w.as(w.FO, (db) => chooseDeposit(db, key(), b.d, "money"));
    }
  });
  it("late, and no time left because the performer is not there: it is not closed as her lateness (0390)", async () => {
    const b = await lost("left");
    await guardOff("appointments", () => q(`update appointments set starts_at = ${agoToday("1 minute")}, ends_at = now() + interval '1 day' where id = $1`, [b.apt]));
    expect(await why(w.as(w.FO, (db) => noRoomToday(db, key(), b.apt)))).toBe("ERR_VERSION_CONFLICT:clinic_cause");
    expect([(await dep(b.d)).state, await apState(b.apt), await w.balance(b.pid)]).toMatchObject(["held", { state: "booked" }, 0]);
  });
  it("the list of results: another branch, another clinic and a role that changes no appointment read nothing", async () => {
    for (const p of [w.FO2, w.BMGR, BFO]) expect(await why(w.as(p, (db) => noShowResults(db, w.A.b1, dayAt(), dayAt())))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [w.DOC, w.NUR, w.FIN]) expect(await why(w.as(p, (db) => noShowResults(db, w.A.b1, dayAt(), dayAt()))), p.role).toMatch(/^ERR_FORBIDDEN/);
  });
  it("the same time with the same performer is no move (N9): refused, and the DP stays", async () => {
    const b = await booking(await w.patient(w.A, w.A.b1), 1);
    const at = (await q(`select starts_at t from appointments where id = $1`, [b.apt]))[0].t as Date;
    expect(await why(w.as(w.FO, (db) => rescheduleShown(db, key(), b.apt, at, w.DOC.staffId, "forfeited")))).toBe("ERR_INVALID_INPUT:same_slot");
    expect(await why(w.as(w.MGR, (db) => rescheduleByClinic(db, key(), b.apt, at, w.DOC.staffId, "waiting", "Alat rusak")))).toBe("ERR_INVALID_INPUT:same_slot");
    expect((await dep(b.d)).state).toBe("held");
  });
});

describe("she was here on another visit that day (rulebook 5 and 7)", () => {
  // A visit of today with a doctor's note, and a booking of today whose hour has passed. It lasts a day, so no later start fits today and a no-show may be
  // marked now, at any time of day (0277).
  async function sameDay(branch: string, care = true) {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Walk-in");
    const b = await booking(pid, 0);
    await guardOff("appointments", () => w.h.admin.query(`update appointments set starts_at = ${agoToday("1 minute")}, ends_at = now() + interval '1 day' where id = $1`, [b.apt]));
    const v = await w.visit(pid, branch);
    if (care) await seen(v, branch);
    return { ...b, pid, v };
  }
  it("no action forfeits it from here, whoever presses; staff close it as came and not served, the DP to the balance", async () => {
    const a = await sameDay(w.A.b1);
    const d = (await w.as(w.FO, (db) => appointmentDetail(db, a.apt))).deposit!;
    expect([d.resultNow, d.noShowNow, d.visited]).toEqual(["visited_here", "visited_here", "here"]);
    for (const p of [w.FO, w.MGR]) {
      expect(await why(w.as(p, (db) => markNoShow(db, key(), a.apt))), p.role).toBe("ERR_VERSION_CONFLICT:visited_here");
      expect(await why(w.as(p, (db) => cancelAppointment(db, key(), a.apt, "Batal"))), p.role).toBe("ERR_VERSION_CONFLICT:visited_here");
      expect(await why(w.as(p, (db) => reschedule(db, key(), a.apt, new Date(`${dayAt(4)}T10:00:00+07:00`), w.DOC.staffId))), p.role).toBe("ERR_VERSION_CONFLICT:visited_here");
    }
    expect(await why(w.as(w.FO, (db) => closeVisited(db, key(), a.apt, "forfeit", "Slot kosong")))).toBe("ERR_FORBIDDEN:manager_settles");
    const k = key();
    const [x, y] = await Promise.all([1, 2].map(() => w.as(w.FO, (db) => closeVisited(db, k, a.apt, "balance"))));
    expect([x, y]).toEqual([y, { appointment_id: a.apt, deposit: "moved_to_balance" }]);
    expect([await dep(a.d), await apState(a.apt), await w.balance(a.pid)]).toMatchObject([{ code: "visited_not_served" }, { state: "cancelled", state_reason: "Pasien datang, layanan tidak dilakukan" }, DP]);
  });
  it("she came: K12 does not count it as a late cancellation or a no-show, and it stays one of the bookings", async () => {
    const k12 = async () => {
      const r = (await w.as(w.OWN, async (db) => (await db.query(`select dashboard_kpi('k12', $1::date, $2::date, $3) r`, [dayAt(-1), dayAt(1), w.A.b1])).rows[0].r)) as { by_dim: Record<string, number> };
      return { booked: Number(r.by_dim.booked ?? 0), bad: Number(r.by_dim.late_cancel ?? 0) + Number(r.by_dim.no_show ?? 0) };
    };
    const a = await sameDay(w.A.b1);
    const before = await k12();
    await w.as(w.FO, (db) => closeVisited(db, key(), a.apt, "balance"));
    expect(await k12()).toEqual(before);
  });
  it("the manager may still choose the ordinary no-show rule, with a reason", async () => {
    const a = await sameDay(w.A.b1);
    expect(await why(w.as(w.MGR, (db) => closeVisited(db, key(), a.apt, "forfeit")))).toBe("ERR_INVALID_INPUT:reason");
    await w.as(w.MGR, (db) => closeVisited(db, key(), a.apt, "forfeit", "Pasien membiarkan slot kosong"));
    expect([await dep(a.d), (await apState(a.apt)).state]).toMatchObject([{ state: "forfeited", code: "no_show", note: "Pasien membiarkan slot kosong" }, "no_show"]);
  });
  it("another branch: front office is refused, the manager decides; a check-in without care does not count", async () => {
    const a = await sameDay(w.A.b2);
    expect(await why(w.as(w.FO, (db) => markNoShow(db, key(), a.apt)))).toBe("ERR_VERSION_CONFLICT:visited_elsewhere");
    expect(await why(w.as(w.FO, (db) => closeVisited(db, key(), a.apt, "balance")))).toBe("ERR_FORBIDDEN:manager_settles");
    await w.as(w.MGR, (db) => markNoShow(db, key(), a.apt));
    expect((await dep(a.d)).state).toBe("forfeited");
    const empty = await sameDay(w.A.b1, false);
    expect(await why(w.as(w.FO, (db) => closeVisited(db, key(), empty.apt, "balance")))).toBe("ERR_VERSION_CONFLICT:not_visited");
    expect(await why(w.as(w.FO, (db) => markNoShow(db, key(), empty.apt)))).toBe("ERR_VERSION_CONFLICT:patient_is_here"); // while that visit is open
    await w.as(w.FO, (db) => closeVisit(db, key(), empty.v));
    await w.as(w.FO, (db) => markNoShow(db, key(), empty.apt));
    expect((await dep(empty.d)).state).toBe("forfeited");
    for (const [p, x] of [[w.DOC, "ERR_FORBIDDEN"], [w.FIN, "ERR_FORBIDDEN"], [w.BMGR, "ERR_NOT_FOUND"]] as [P, string][])
      expect(await code(w.as(p, (db) => closeVisited(db, key(), empty.apt, "balance"))), p.role).toBe(x);
  });
  it("booked inside the limit: 30 minutes from the payment to think again, then the ordinary rule", async () => {
    const one = await booking(await w.patient(w.A, w.A.b1), 4, { madeAgo: 5 });
    expect((await w.as(w.FO, (db) => appointmentDetail(db, one.apt))).deposit!.resultNow).toBe("moved_to_balance");
    await w.as(w.FO, (db) => cancelAppointmentShown(db, key(), one.apt, "Pasien berubah pikiran", "moved_to_balance"));
    expect(await dep(one.d)).toMatchObject({ state: "moved_to_balance", code: "patient_cancel_grace" });
    const two = await booking(await w.patient(w.A, w.A.b1), 6, { madeAgo: 50 });
    await guardOff("booking_deposits", () => w.h.admin.query(`update booking_deposits set received_at = now() - interval '31 minutes' where id = $1`, [two.d]));
    await w.as(w.FO, (db) => cancelAppointment(db, key(), two.apt, "Pasien batal"));
    expect((await dep(two.d)).state).toBe("forfeited");
  });
});

describe("a wrong forfeit is corrected by a new entry (rulebook 8)", () => {
  async function forfeited(by: P = w.FO, pid?: string) {
    const p = pid ?? await w.patient(w.A, w.A.b1, "Pasien Hangus");
    const b = await booking(p, 0);
    await guardOff("appointments", () => w.h.admin.query(`update appointments set starts_at = now() - interval '1 day', ends_at = now() - interval '1 day' + interval '1 minute' where id = $1`, [b.apt]));
    await w.as(by, (db) => markNoShow(db, key(), b.apt));
    return { ...b, pid: p };
  }
  it("a mistake: the balance and the no-show mark, both entries stay, money may be asked; twice is refused, a double click is one", async () => {
    const a = await forfeited();
    for (const [p, x] of [[w.FO, "ERR_FORBIDDEN"], [w.FIN, "ERR_FORBIDDEN"], [w.AU, "ERR_FORBIDDEN"], [w.MGR2, "ERR_NOT_FOUND"], [w.BMGR, "ERR_NOT_FOUND"]] as [P, string][])
      expect(await code(w.as(p, (db) => correctForfeit(db, key(), a.d, "mistake", "Salah pilih baris"))), p.role).toBe(x);
    const k = key();
    const go = () => w.as(w.MGR, (db) => correctForfeit(db, k, a.d, "mistake", "Salah pilih baris"));
    const [x, y] = await Promise.all([go(), go()]);
    expect(x).toEqual(y);
    expect([await w.balance(a.pid), (await dep(a.d)).state, await apState(a.apt)]).toMatchObject([DP, "forfeited", { state: "cancelled", cancel_cause: "clinic" }]);
    expect(await why(w.as(w.OWN, (db) => correctForfeit(db, key(), a.d, "emergency", "Lagi")))).toBe("ERR_VERSION_CONFLICT:already_corrected");
    expect(await w.as(w.FO, (db) => chooseDeposit(db, key(), a.d, "money"))).toMatchObject({ state: "asked", amount: DP });
    expect(await why(w.as(w.OWN, (db) => undoCorrection(db, key(), x.correction_id, "Keliru")))).toBe("ERR_VERSION_CONFLICT:already_asked");
    await expect(w.h.admin.query(`delete from deposit_corrections where id = $1`, [x.correction_id])).rejects.toThrow();
    await expect(w.h.admin.query(`delete from deposit_claims where deposit_id = $1`, [a.d])).rejects.toThrow();
  });
  it("who pressed it does not correct it alone; an emergency once in 12 months by the manager, then the owner, also after a merge of the patient", async () => {
    const own = await forfeited(w.MGR);
    expect(await why(w.as(w.MGR, (db) => correctForfeit(db, key(), own.d, "mistake", "Salah pilih")))).toBe("ERR_FORBIDDEN:own_forfeit");
    const one = await forfeited(); const two = await forfeited(w.FO, one.pid);
    await w.as(w.MGR, (db) => correctForfeit(db, key(), one.d, "emergency", "Keadaan darurat keluarga"));
    expect((await apState(one.apt)).state).toBe("no_show"); // goodwill: she did not come
    expect(await claim(one.d)).toBeUndefined(); // to the balance only
    expect(await why(w.as(w.MGR, (db) => correctForfeit(db, key(), two.d, "emergency", "Darurat lagi")))).toBe("ERR_FORBIDDEN:emergency_owner");
    await w.as(w.OWN, (db) => correctForfeit(db, key(), two.d, "emergency", "Darurat lagi"));
    expect(await w.balance(one.pid)).toBe(2 * DP);
  });
  it("two emergencies of one patient at the same moment: the manager gets one, the other is the owner's", async () => {
    const one = await forfeited(); const two = await forfeited(w.FO, one.pid);
    const r = await Promise.all([one, two].map((x) => why(w.as(w.MGR, (db) => correctForfeit(db, key(), x.d, "emergency", "Keadaan darurat keluarga")))));
    expect([...r].sort()).toEqual(["ERR_FORBIDDEN:emergency_owner", "ok"]);
    expect(await w.balance(one.pid)).toBe(DP);
  });
  it("a correction is on the owner's list on the day it was made, with who and why", async () => {
    const a = await forfeited();
    const c = await w.as(w.MGR, (db) => correctForfeit(db, key(), a.d, "mistake", "Salah pilih baris jadwal"));
    const { rows } = await w.as(w.OWN, (db) => unusual(db, { from: dayAt(), to: dayAt() }));
    expect(rows.find((x) => x.id === c.correction_id)).toMatchObject({ kind: "deposit_exception", amount: DP, marks: ["corrected"], by: { role: "manager" }, reason: "Salah pilih baris jadwal" });
  });
  it("the owner takes a wrong correction back once, only while the money is there; the books show income, its reversal and the income again", async () => {
    const a = await forfeited();
    const c = await w.as(w.MGR, (db) => correctForfeit(db, key(), a.d, "mistake", "Salah pilih baris"));
    expect(await code(w.as(w.MGR, (db) => undoCorrection(db, key(), c.correction_id, "Keliru")))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(w.BOWN, (db) => undoCorrection(db, key(), c.correction_id, "Keliru")))).toBe("ERR_NOT_FOUND");
    const k = key();
    await Promise.all([1, 2].map(() => w.as(w.OWN, (db) => undoCorrection(db, k, c.correction_id, "Ternyata memang tidak datang"))));
    expect([await w.balance(a.pid), (await apState(a.apt)).state, (await claim(a.d)).state]).toEqual([0, "no_show", "closed"]);
    expect(await why(w.as(w.OWN, (db) => undoCorrection(db, key(), c.correction_id, "Lagi")))).toBe("ERR_VERSION_CONFLICT:already_reversed");
    expect(await why(w.as(w.OWN, (db) => correctForfeit(db, key(), a.d, "mistake", "Sekali lagi")))).toBe("ERR_VERSION_CONFLICT:already_corrected");
    await drained();
    const books = await q(`select a.key, sum(l.debit)::int d, sum(l.credit)::int c from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
       where e.tenant_id = $1 and (e.source_id = $2 or e.source_id in (select id from balance_entries where source_id = $2)) and a.key in ('other_income','liability_patient_balance','liability_booking_dp') group by 1 order by 1`, [w.A.tenantId, a.d]);
    expect(books).toEqual([{ key: "liability_booking_dp", d: DP, c: DP }, { key: "liability_patient_balance", d: DP, c: DP }, { key: "other_income", d: DP, c: 2 * DP }]);
    expect(await perBranch("books")).toEqual(await perBranch("lists"));
  });
  it("a correction taken back when the oldest money of the balance came in at another branch: each branch keeps the right balance", async () => {
    const a = await forfeited();
    await w.as(w.FO2, (db) => topUpBalance(db, key(), a.pid, null, { method: "cash", amount: DP, cashTendered: DP }));
    const c = await w.as(w.MGR, (db) => correctForfeit(db, key(), a.d, "mistake", "Salah pilih baris"));
    await w.as(w.OWN, (db) => undoCorrection(db, key(), c.correction_id, "Ternyata memang tidak datang"));
    await drained();
    const legs = await q(`select a.key, l.branch_id = $2 as here, l.debit::int d, l.credit::int c from balance_entries b join journal_entries e on e.posting_key = 'balance_crossed:' || b.id
       join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id where b.kind = 'dp_correction_undo' and b.source_id = $1 order by 1, 2`, [a.d, w.A.b1]);
    expect(legs).toEqual([{ key: "inter_branch_clearing", here: false, d: 0, c: DP }, { key: "inter_branch_clearing", here: true, d: DP, c: 0 },
      { key: "liability_patient_balance", here: false, d: DP, c: 0 }, { key: "liability_patient_balance", here: true, d: 0, c: DP }]);
    expect(await perBranch("books")).toEqual(await perBranch("lists"));
  });
  it("used money is not taken back", async () => {
    const a = await forfeited();
    const c = await w.as(w.MGR, (db) => correctForfeit(db, key(), a.d, "emergency", "Darurat"));
    const { inv } = await bill(await w.visit(a.pid, w.A.b1), a.pid, [{ itemId: w.facial, quantity: 1 }]);
    await w.as(w.FO, (db) => receivePayment(db, key(), inv, [{ method: "balance", amount: 1_000 }]));
    expect(await code(w.as(w.OWN, (db) => undoCorrection(db, key(), c.correction_id, "Keliru")))).toBe("ERR_BALANCE_INSUFFICIENT");
  });
});

describe("a DP from the old system (rulebook 14)", () => {
  async function imported(name = "Siti Aminah", amount = 300_000) {
    const pid = await w.patient(w.A, w.A.b1, name);
    await w.h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', '+6281234567890')`, [w.A.tenantId, pid]);
    const d = await guardOff("booking_deposits", async () => {
      await w.h.admin.query("set session_replication_role = replica");
      try {
        return (await q(`insert into booking_deposits (tenant_id, branch_id, patient_id, is_opening, opening_batch_id, method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, cutoff_hours, command_key, received_by, received_as)
          values ($1, $2, $3, true, gen_random_uuid(), 'cash', $6, 'exempt_medical', false, $6, 0, 24, $4, $5, 'owner') returning id`, [w.A.tenantId, w.A.b1, pid, key(), w.OWN.staffId, amount]))[0].id as string;
      } finally { await w.h.admin.query("set session_replication_role = origin"); }
    });
    return { pid, d };
  }
  /** What the database itself tells this role about the DP, past the server code: the readers, the row, and every table it may select from. */
  const atDatabase = (p: P, a: { pid: string; d: string }) => w.as(p, async (db) => {
    const one = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows;
    const tables = (await one(`select c.oid::regclass::text t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','p') and has_table_privilege(c.oid, 'select') order by 1`)).map((r) => r.t as string);
    const found: string[] = [];
    let shut = 0;
    for (const t of tables) {
      await one("savepoint t");
      try { if ((await one(`select 1 from ${t} x where to_jsonb(x)::text ~ '[^0-9]319000[^0-9]' limit 1`)).length) found.push(t); }
      catch (e) { if ((e as { code?: string }).code !== "42501") throw e; shut++; await one("rollback to savepoint t"); } // a policy that refuses instead of hiding
    }
    const desk = (await one(`select deposit_desk(null) r`))[0].r as { deposits: { id: string; amount: number | null }[] };
    const options = p.role === "finance" || p.role === "auditor" ? [] : (await one(`select import_opening_deposit_options($1) r`, [a.pid]))[0].r as { id: string; amount: number | null }[];
    return {
      tables: tables.length - shut, found, rows: (await one(`select amount::int a from booking_deposits where id = $1`, [a.d])).map((r) => r.a as number),
      desk: desk.deposits.filter((x) => x.id === a.d).map((x) => x.amount), options: options.filter((x) => x.id === a.d).map((x) => x.amount), text: JSON.stringify([desk, options]),
    };
  });
  it("0659: the database itself does not tell front office the amount before the match; every other reader still gets it", async () => {
    const a = await imported("Siti Aminah", 319_000); // an amount no other row has
    const fo = await atDatabase(w.FO, a);
    expect(fo.tables).toBeGreaterThan(100);
    expect([fo.rows, fo.desk, fo.options, fo.found, fo.text.includes("319000")]).toEqual([[], [null], [null], [], false]);
    for (const p of [w.OWN, w.MGR, w.FIN, w.AU]) {
      const seen = await atDatabase(p, a);
      expect([seen.rows, seen.desk, seen.options, seen.found.includes("booking_deposits")], p.role).toEqual([[319_000], [319_000], ["owner", "manager"].includes(p.role) ? [319_000] : [], true]);
    }
    // another branch and another clinic see nothing at all, as before
    for (const p of [w.FO2, BFO]) expect((await w.as(p, (db) => db.query(`select 1 from booking_deposits where id = $1`, [a.d]))).rowCount, p.tenantId).toBe(0);
    // a reversed import comes back with the same amount, so its row stays shut too
    await guardOff("booking_deposits", () => q(`update booking_deposits set state = 'opening_reversed', decided_at = received_at, decided_by = $2, decided_as = 'owner', decision_code = 'opening_import_reversed' where id = $1`, [a.d, w.OWN.staffId]));
    expect([(await atDatabase(w.FO, a)).rows, (await atDatabase(w.MGR, a)).rows]).toEqual([[], [319_000]]);
  });
  it("the server code blanks it as well, should the database ever answer it again", async () => {
    const answer = (role: string) => ({ query: async () => ({ rows: [{ r: { role, staff_id: "x", deposits: [{ group: "imported", amount: 319_000 }, { group: "arrived", amount: 5 }], forfeited: [], corrections: [] } }] }) }) as never;
    const amounts = async (role: string) => (await depositDesk(answer(role), null)).deposits.map((x) => x.amount);
    expect([await amounts("fo_cashier"), await amounts("manager")]).toEqual([[null, 5], [319_000, 5]]);
  });
  it("0659: an ordinary DP, and an imported one that went to the balance, stay readable for front office", async () => {
    const [a, b] = [await arrived("Pasien DP Biasa"), await imported("Siti Aminah", 321_000)];
    await w.as(w.MGR, (db) => settleDeposit(db, key(), b.d, "balance"));
    expect([(await atDatabase(w.FO, a)).rows, (await atDatabase(w.FO, a)).desk, (await atDatabase(w.FO, b)).rows]).toEqual([[DP], [DP], [321_000]]);
  });
  it("0659: three wrong tries on one DP, by whoever of front office, then only the manager or the owner; each stands in Log Audit without the amount", async () => {
    const a = await imported("Siti Aminah", 323_000), other = await imported("Siti Aminah", 323_000);
    const { apt } = await booking(a.pid, 0, { dep: false }), { apt: apt2 } = await booking(other.pid, 0, { dep: false });
    const FO1B = await w.person(w.A, "fo_cashier", w.A.b1);
    const right = { name: "Siti Aminah", phone: "081234567890", amount: 323_000 };
    const link = (p: P, c?: Partial<typeof right>, k = key(), d = a.d, at = apt) => w.as(p, (db) => attachOpeningDeposit(db, k, d, at, c && { ...right, ...c }));
    const tries = async () => (await q(`select action, outcome, staff_id, branch_id, reason from audit_events where object_id = $1 and reason_code = 'opening_deposit_refused' order by seq`, [a.d]));
    // a form that is not complete is no try, another branch and another clinic do not count against this DP
    expect(await why(link(w.FO, { phone: "" }))).toBe("ERR_INVALID_INPUT:match_details");
    expect([await code(link(w.FO2, { amount: 1 })), await code(link(BFO, { amount: 1 }))]).toEqual(["ERR_FORBIDDEN", "ERR_NOT_FOUND"]);
    expect(await tries()).toEqual([]);
    // one answer, whichever of the three differs
    const k = key();
    expect(await link(w.FO, { amount: 322_000 }, k)).toEqual({ refused: "match_manager", replayed: false });
    expect(await link(w.FO, { amount: 322_000 }, k)).toEqual({ refused: "match_manager", replayed: true }); // sent twice: one try
    expect(await link(w.FO, { name: "Siti Amina" })).toEqual({ refused: "match_manager", replayed: false });
    expect(await tries()).toHaveLength(2);
    expect(await link(FO1B, { phone: "081234567891" })).toEqual({ refused: "match_manager", replayed: false });
    for (const p of [w.FO, FO1B]) expect(await link(p, {}), p.staffId).toEqual({ refused: "match_limit", replayed: false }); // the right answer
    const row = { action: "access_denied", outcome: "denied", branch_id: w.A.b1, reason: null };
    expect(await tries()).toEqual([{ ...row, staff_id: w.FO.staffId }, { ...row, staff_id: w.FO.staffId }, { ...row, staff_id: FO1B.staffId }]);
    expect((await q(`select appointment_id from booking_deposits where id = $1`, [a.d]))[0].appointment_id).toBeNull();
    // the count is of this DP only, and the manager is not held by it
    expect(await link(w.FO, { name: " siti  aminah ", phone: "0812-3456-7890" }, key(), other.d, apt2)).toMatchObject({ depositId: other.d, appointmentId: apt2 });
    expect(await link(w.MGR)).toMatchObject({ depositId: a.d, appointmentId: apt });
  });
  it("the owner or the manager moves it to the balance; front office does not; it is never forfeited", async () => {
    const a = await imported();
    expect(await desk(w.MGR, "imported")).toContain(a.d);
    expect(await why(w.as(w.FO, (db) => settleDeposit(db, key(), a.d, "balance")))).toBe("ERR_FORBIDDEN:manager_settles");
    expect(await why(w.as(w.MGR, (db) => settleDeposit(db, key(), a.d, "forfeit", "Sudah lama")))).toBe("ERR_INVALID_INPUT:opening_kept");
    await w.as(w.MGR, (db) => settleDeposit(db, key(), a.d, "balance"));
    expect([await w.balance(a.pid), (await dep(a.d)).code]).toEqual([300_000, "opening_to_balance"]);
  });
  it("front office links it only when name, phone and amount match the old list; a no-show then puts it in the balance", async () => {
    const a = await imported("Siti Aminah", 317_000); // an amount no other row of this clinic has
    const { apt } = await booking(a.pid, 0, { dep: false });
    const link = (p: P, c?: Parameters<typeof attachOpeningDeposit>[4]) => w.as(p, (db) => attachOpeningDeposit(db, key(), a.d, apt, c));
    expect(await why(link(w.FO))).toBe("ERR_INVALID_INPUT:match_details");
    for (const c of [{ name: "Siti Aminah", phone: "081234567891", amount: 317_000 }, { name: "Siti Amina", phone: "081234567890", amount: 317_000 }, { name: "Siti Aminah", phone: "081234567890", amount: 250_000 }])
      expect(await link(w.FO, c)).toMatchObject({ refused: "match_manager" });
    // what the desk has to type never reaches its browser before the match: not in the data, not on the page, not in DP Perlu Diputuskan
    const seen = async (by: P) => {
      const context = await resolveContext(w.app, by.acc, { tenantId: by.tenantId, actingRole: by.role, activeBranchId: by.branch });
      io.pool = w.app; io.rc = { kind: "ok", active: { context, branches: [] } };
      const { loadPatient } = await import("../../src/app/(app)/kasir/paket-saldo/data");
      const { default: Page } = await import("../../src/app/(app)/kasir/paket-saldo/[patientId]/page");
      const { loadDesk } = await import("../../src/app/(app)/kasir/dp/data");
      const page = (Page({ params: Promise.resolve({ patientId: a.pid }), searchParams: Promise.resolve({}) }) as ReactElement<{ children: ReactElement<{ children: ReactElement }> }>).props.children.props.children;
      const d = await loadDesk();
      const { default: Desk } = await import("../../src/app/(app)/kasir/dp/page");
      const body = (Desk() as ReactElement<{ children: ReactElement<{ children: ReactElement<{ children: ReactElement }> }> }>).props.children.props.children.props.children;
      return { data: JSON.stringify(await loadPatient(a.pid)), html: renderToStaticMarkup(await (page.type as (p: unknown) => Promise<ReactElement>)(page.props)), whole: JSON.stringify(d), dp: renderToStaticMarkup(await (body.type as () => Promise<ReactElement>)()), paid: d.kind === "ok" && Array.isArray(d.paid), desk: d.kind === "ok" ? d.desk.deposits.find((x) => x.id === a.d) : null };
    };
    const shown = /317[.]?000/;
    const blind = await seen(w.FO), lead = await seen(w.MGR);
    expect([shown.test(blind.data), shown.test(blind.html), blind.desk?.amount]).toEqual([false, false, null]);
    expect([blind.paid, shown.test(blind.whole), shown.test(blind.dp)]).toEqual([true, false, false]); // all that DP Perlu Diputuskan loads, the online payments too
    expect([blind.dp.includes("Siti Aminah"), shown.test(lead.whole), shown.test(lead.dp)]).toEqual([true, true, true]);
    expect(blind.html).toContain("Jumlah DP di daftar DP lama");
    expect(blind.html).not.toContain("Belum ada DP booking");
    expect([shown.test(lead.data), shown.test(lead.html), Number(lead.desk?.amount)]).toEqual([true, true, 317_000]);
    // three wrong tries were made above, so front office is out, with the right answer too
    expect(await link(w.FO, { name: "Siti Aminah", phone: "081234567890", amount: 317_000 })).toMatchObject({ refused: "match_limit" });
    await link(w.MGR);
    const after = await seen(w.FO);
    expect([shown.test(after.data), shown.test(after.html)]).toEqual([true, true]);
    expect((await atDatabase(w.FO, a)).rows).toEqual([317_000]); // attached: front office reads the row again
    await guardOff("appointments", () => w.h.admin.query(`update appointments set starts_at = now() - interval '1 day', ends_at = now() - interval '1 day' + interval '1 minute' where id = $1`, [apt]));
    await w.as(w.FO, (db) => markNoShow(db, key(), apt));
    expect([await dep(a.d), await w.balance(a.pid)]).toMatchObject([{ state: "moved_to_balance", code: "no_show_opening" }, 317_000]);
  });
});

describe("the books after all of it", () => {
  it("the balances, the DPs and the VAT tie out with their entries, for one day and for the days around it", async () => {
    for (const [from, to] of [[dayAt(-1), dayAt()], [dayAt(), dayAt()]]) {
      const r = await w.as(w.FIN, (db) => rollforward(db, { from, to, branchId: null }));
      for (const k of ["patient_balance", "booking_dp", "vat"] as const) expect([k, r.checks[k].mismatches ?? 0, r.checks[k].stored_mismatches ?? 0]).toEqual([k, 0, 0]);
      expect(r.ledgers.booking_dp.closing).toBe(Number((await q(`select coalesce(sum(vat_base), 0) s from booking_deposits where tenant_id = $1 and state = 'held'`, [w.A.tenantId]))[0].s));
    }
  });
});

describe("DP Perlu Diputuskan", () => {
  it("branch roles read their branch, the owner all or one, the auditor masked; others and another clinic nothing", async () => {
    const a = await arrived("Pasien Daftar");
    expect([await desk(w.FO, "arrived"), await desk(w.OWN, "arrived", w.A.b2), await desk(w.OWN, "arrived")]).toEqual([expect.arrayContaining([a.d]), [], expect.arrayContaining([a.d])]);
    const row = (await w.as(w.AU, (db) => depositDesk(db, null))).deposits.find((d) => d.id === a.d)!;
    expect([row.patient.name, row.patient.mrn]).toEqual([null, expect.stringMatching(/^\*\*\*/)]);
    for (const p of [w.DOC, w.NUR, w.PH, w.BC, CS]) expect(await code(w.as(p, (db) => depositDesk(db, null))), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(w.FO, (db) => depositDesk(db, w.A.b2)))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(BFO, (db) => depositDesk(db, w.A.b1)))).toBe("ERR_FORBIDDEN");
    expect(await w.as(BFO, (db) => depositDesk(db, null))).toMatchObject({ deposits: [], forfeited: [], corrections: [] });
    const count = async (p: P) => w.as(p, async (db) => (await db.query(`select (select count(*) from deposit_claims)::int + (select count(*) from deposit_corrections)::int c`)).rows[0].c as number);
    expect([await count(BFO), await count(w.FO2), await count(w.DOC), (await count(w.FO)) > 0]).toEqual([0, 0, 0, true]);
  });
});
