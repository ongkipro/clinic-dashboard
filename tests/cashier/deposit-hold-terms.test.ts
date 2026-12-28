// P08 (rulebook DEPOSIT-06, 10 to 12, 15 to 18, 21; migration 0277): the lawyer's lock on DP, the terms stored at the booking and at the receipt (the milder binds),
// DP by manual QRIS, DP for new patients only, the no-show time of a booking with a DP, a late patient, and an online booking that waits for its DP. Every
// command: wrong role, other branch, other clinic, double click. Synthetic data (MIG-2).
import { forfeitTerms } from "./dp-forfeit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { receiveDeposit, refundDepositForClinic } from "../../src/modules/cashier/deposits/deposits";
import {
  arriveLate, bookAgain, deskFacts, endHold, holdProof, lapsedHolds, lateArrivals, lateOptions, noRoomToday, recordLateMoney, releaseSlot, waiveDeposit,
} from "../../src/modules/cashier/deposits/holds";
import { closeVisited, depositDesk, settleDeposit } from "../../src/modules/cashier/deposits/outcomes";
import { depositLegal, recordDepositLegal, type LegalAnswer } from "../../src/modules/cashier/deposits/terms";
import { requestPayout } from "../../src/modules/cashier/refunds/refunds";
import { publish } from "../../src/modules/catalog/catalog";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { topUpBalance } from "../../src/modules/packages/packages";
import { getPublicBookingCatalog, getPublicBookingSlots, requestPublicBookingOtp, verifyPublicBookingOtpAndBook } from "../../src/modules/public-site/booking/db";
import { appointmentDetail, cancelAppointment, markNoShow, reschedule, rescheduleByClinic } from "../../src/modules/scheduling/appointments/appointments";
import { lateness } from "../../src/modules/scheduling/lateness";
import { setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { changeSetting } from "../../src/modules/settings/settings";
import type { IsolationEnv } from "../isolation/case";
import { ensureBookableSeed } from "../isolation/cases/public-booking.cases";
import { book } from "../../src/modules/scheduling/booking/booking";
import { addDays, code, dayAt, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let dp: { itemId: string; versionId: string }; // Rp500.000 with a DP of Rp200.000, 30 minutes
let BFO: P; let CS: P;
const DP = 200_000, MIN = 60_000, H = 60 * MIN;
const hour = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit" }));
const day = it.runIf(hour >= 1 && hour < 21); // needs free time left today in Jakarta

const service = async (c: string, more: Record<string, unknown> = {}) => {
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: c }, {
    name: `Layanan ${c}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    resources: [{ kind: "room", code: "consultation" }], booking_dp_enabled: true, booking_dp_amount: DP, ...more,
  } as never, "Layanan baru"));
  if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
  return { itemId: v.itemId, versionId: v.versionId };
};
const rule = (batas_ubah = 24, dp_booking = true) => w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking, batas_ubah }, reason: "Uji DP" }));
beforeAll(async () => {
  w = await packageWorld();
  BFO = await w.person(w.B, "fo_cashier", w.B.b1);
  CS = await w.person(w.A, "central_cs");
  dp = await service("DP-UJI");
  await w.as(w.OWN, (db) => setHours(db, w.A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "23:45" }))));
  await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Konsul", kind: "consultation" }));
  await w.as(w.OWN, (db) => setServices(db, w.A.b1, [dp.itemId, w.facial]));
  const start = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
  for (const week of new Set([0, 7].map((n) => start(dayAt(n))))) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(week, i)).filter((d) => d >= dayAt());
    await w.as(w.OWN, (db) => setWeek(db, w.A.b1, week, [w.DOC.staffId], days.map((d) => ({ staffId: w.DOC.staffId, date: d, starts: "00:00", ends: "23:45", kind: "work" as const }))));
  }
  await rule();
}, 300_000);
afterAll(() => w?.close());

const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
const dep = async (id: string) => (await q(`select state, decision_code code, amount::int amount, cutoff_hours cut, forfeits, method from booking_deposits where id = $1`, [id]))[0];
const apt = async (id: string) => (await q(`select state, state_reason reason, hold_until from appointments where id = $1`, [id]))[0];
const busy = async (id: string) => (await q(`select kind, starts_at from resource_reservations where appointment_id = $1 and active order by kind`, [id])) as { kind: string; starts_at: Date }[];
async function guardOff<T>(table: string, fn: () => Promise<T>): Promise<T> {
  await w.h.admin.query(`alter table ${table} disable trigger ${table}_guard`);
  try { return await fn(); } finally { await w.h.admin.query(`alter table ${table} enable always trigger ${table}_guard`); }
}
// The duty of the test world ends at 23.45 in Jakarta: a time after 23.00 would be refused, so it moves an hour on, into the next day.
const quarter = (ms: number) => {
  const t = Math.floor(ms / (15 * MIN)) * 15 * MIN;
  return new Date((t / MIN + 7 * 60) % (24 * 60) >= 23 * 60 ? t + H : t);
};
type Made = { state?: "booked" | "held"; hold?: number; version?: string; madeAgo?: number; channel?: string; reserve?: boolean; minutes?: number };
/** A booking at `at`, made `madeAgo` minutes ago, set by hand so that the time of day never matters. `hold`: minutes from now until the hold ends. */
async function put(pid: string, at: Date, o: Made = {}) {
  const end = new Date(at.getTime() + (o.minutes ?? 30) * MIN);
  const id = await guardOff("appointments", async () => {
    const run = () => q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until, channel, created_by, created_as, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(mins => $9), $10, $11, $12, now() - make_interval(mins => $13)) returning id`,
      [w.A.tenantId, w.A.b1, pid, o.version ?? dp.versionId, w.DOC.staffId, at, end, o.state ?? "booked", o.state === "held" ? o.hold ?? 60 : null, o.channel ?? "online",
        o.channel ? w.FO.staffId : null, o.channel ? "fo_cashier" : "patient_online", o.madeAgo ?? 60]);
    // the terms trigger reads the clinic from the session, as every writer binds it
    await w.h.admin.query(`select set_config('app.tenant_id', $1, false)`, [w.A.tenantId]);
    try { return (await run())[0].id as string; } finally { await w.h.admin.query(`select set_config('app.tenant_id', '', false)`); }
  });
  if (o.reserve) await guardOff("resource_reservations", () => q(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    select $1, $2, $3, x.kind, x.id, $4, $5 from (select 'staff' kind, $6::uuid id union all select 'room', id from rooms where branch_id = $2 and kind = 'consultation') x`, [w.A.tenantId, w.A.b1, id, at, end, w.DOC.staffId]));
  return id;
}
const patient = (name = "Pasien Tahan") => w.patient(w.A, w.A.b1, name);
const cash = (id: string, by = w.FO) => w.as(by, (db) => receiveDeposit(db, key(), id, { method: "cash", cashTendered: DP })).then((r) => r.deposit_id);
const soon = (hours: number) => new Date(Math.floor((Date.now() + hours * H) / MIN) * MIN);
/** Every command refuses other branches and clinics as if the booking did not exist, and clinical roles by role. */
async function refuses(run: (by: P) => Promise<unknown>, role: P = w.DOC) {
  expect(await code(run(role))).toBe("ERR_FORBIDDEN");
  expect(await code(run(w.FO2))).toBe("ERR_NOT_FOUND");
  expect(await code(run(BFO))).toBe("ERR_NOT_FOUND");
}

describe("the DP terms are switched on by the owner (DEPOSIT-15, 0332)", () => {
  const stamp = (env: string) => q(`update platform_environment set deploy_env = $1 where id = 1`, [env]);
  const answer = (over: Partial<LegalAnswer> = {}): LegalAnswer => ({ kind: "approved", approvedOn: dayAt(), responsible: "Pemilik Sintetis", termsVersion: 2, forfeits: false, maxAmount: DP, ...over }) as LegalAnswer;
  it("real patients: DP cannot be switched on and is not taken before the owner recorded it; a withdrawn answer closes it again", async () => {
    const pid = await patient();
    const a = await put(pid, soon(48));
    await stamp("production");
    try {
      expect(await code(rule())).toBe("ERR_NOT_AVAILABLE");
      expect(await why(cash(a))).toBe("ERR_NOT_AVAILABLE:deposit_off");
      expect(await w.as(w.OWN, depositLegal)).toMatchObject({ practice: false, approved: false, version: 2, history: [] });
      for (const by of [w.MGR, w.FO, w.FIN]) expect(await code(w.as(by, (db) => recordDepositLegal(db, key(), answer())))).toBe("ERR_FORBIDDEN");
      expect(await code(w.as(w.MGR, depositLegal))).toBe("ERR_FORBIDDEN");
      expect(await why(w.as(w.OWN, (db) => recordDepositLegal(db, key(), answer({ termsVersion: 1 } as never))))).toBe("ERR_VERSION_CONFLICT:terms_changed");
      expect(await why(w.as(w.OWN, (db) => recordDepositLegal(db, key(), answer({ approvedOn: dayAt(3) }))))).toBe("ERR_INVALID_INPUT:approved_on");
      expect(await why(w.as(w.OWN, (db) => recordDepositLegal(db, key(), { kind: "withdrawn", approvedOn: dayAt(), responsible: "Pemilik Sintetis" })))).toBe("ERR_VERSION_CONFLICT:not_approved");
      // the variant that costs the patient money: the clinic's own adviser and the warning, both
      const lose = { forfeits: true, lawyer: "Penasihat Sintetis", warned: true };
      for (const over of [{ ...lose, warned: false }, { ...lose, lawyer: "" }, { ...lose, lawyer: undefined }, { ...lose, lawyer: "\t\t\t" }, { ...lose, lawyer: "---" }, { ...lose, lawyer: 12345 }]) expect(await code(w.as(w.OWN, (db) => recordDepositLegal(db, key(), answer(over as never))))).toBe("ERR_INVALID_INPUT");
      expect(await code(w.as(w.OWN, (db) => recordDepositLegal(db, key(), answer({ responsible: "  " } as never))))).toBe("ERR_INVALID_INPUT");
      const k = key();
      const first = await w.as(w.OWN, (db) => recordDepositLegal(db, k, answer({ maxAmount: DP - 1 } as never)));
      expect(await w.as(w.OWN, (db) => recordDepositLegal(db, k, answer({ maxAmount: DP - 1 } as never)))).toEqual(first);
      expect(await w.as(w.BOWN, depositLegal)).toMatchObject({ approved: false, history: [] });
      await rule();
      expect(await why(cash(a))).toBe("ERR_NOT_AVAILABLE:deposit_over_limit");
      await w.as(w.OWN, (db) => recordDepositLegal(db, key(), answer()));
      expect(await w.as(w.OWN, depositLegal)).toMatchObject({ approved: true, forfeits: false, responsible: "Pemilik Sintetis", approved_on: dayAt() });
      const d = await cash(a);
      expect(await dep(d)).toMatchObject({ state: "held", forfeits: false });
      const body = (await q(`select r.body from receipts r join booking_deposits d on d.receipt_id = r.id where d.id = $1`, [d]))[0].body as string;
      expect(body).toContain("Uang muka (DP) Rp200.000 adalah bagian dari harga layanan");
      expect(body).not.toContain("menjadi hak klinik");
      await w.as(w.OWN, (db) => recordDepositLegal(db, key(), { kind: "withdrawn", approvedOn: dayAt(), responsible: "Pemilik Sintetis" }));
      expect(await why(cash(await put(await patient(), soon(48))))).toBe("ERR_NOT_AVAILABLE:deposit_off");
      const h = await w.as(w.OWN, depositLegal);
      expect(h.history.map((x) => x.kind)).toEqual(["withdrawn", "approved", "approved"]);
      expect(h.approved).toBe(false);
      await expect(q(`update deposit_legal_approvals set max_amount = 1`)).rejects.toThrow();
    } finally {
      await stamp("local");
    }
  });
});

describe("the terms of a DP (DEPOSIT-16 and 18)", () => {
  it("nothing recorded: no DP is ever forfeited, also after a late change and a no-show, and the text says she may ask for the money (UU 8/1999 Pasal 18(1)c)", async () => {
    const pid = await patient();
    const gone = await put(pid, soon(-25)), late = await put(await patient(), soon(3));
    const d = await cash(gone), e = await cash(late);
    expect([await dep(d), await dep(e)]).toMatchObject([{ forfeits: false, cut: 24 }, { forfeits: false, cut: 24 }]);
    await w.as(w.FO, (db) => markNoShow(db, key(), gone));
    await w.as(w.FO, (db) => cancelAppointment(db, key(), late, "Pasien berhalangan"));
    expect([await dep(d), await dep(e)]).toMatchObject([{ state: "moved_to_balance", code: "no_show_kept" }, { state: "moved_to_balance" }]);
    expect(await w.balance(pid)).toBe(DP);
    const body = (await q(`select r.body from receipts r join booking_deposits d on d.receipt_id = r.id where d.id = $1`, [d]))[0].body as string;
    expect(body).toContain("Anda juga dapat memintanya kembali sebagai uang");
    expect(body).toContain("Mohon beri tahu kami paling lambat 24 jam sebelumnya");
    expect(body).not.toMatch(/hak klinik|persetujuan klinik|\{/);
    await w.as(w.OWN, forfeitTerms); // the tests below are about the other text
    expect([(await dep(d)).state, (await dep(e)).state]).toEqual(["moved_to_balance", "moved_to_balance"]);
  });
  it("a rule changed between booking and payment: the milder of the two binds, in both directions, and is printed", async () => {
    for (const [atBooking, atReceipt] of [[24, 48], [48, 24]]) {
      await rule(atBooking);
      const a = await put(await patient(), soon(36));
      await rule(atReceipt);
      const d = await cash(a);
      expect(await dep(d)).toMatchObject({ cut: 24, forfeits: true });
      expect((await q(`select stage, cutoff_hours c from appointment_deposit_terms where appointment_id = $1 order by stage`, [a]))).toEqual([{ stage: "booking", c: atBooking }, { stage: "receipt", c: 24 }]);
      const body = (await q(`select r.body from receipts r join booking_deposits d on d.receipt_id = r.id where d.id = $1`, [d]))[0].body as string;
      expect(body).toContain("paling lambat 24 jam sebelumnya");
      expect(body).toContain("kurang dari 24 jam sebelumnya, atau tidak datang tanpa kabar, DP menjadi hak klinik");
    }
    await rule();
  });
  it("a limit of 0 hours has no forfeit: a no-show keeps the money in the balance", async () => {
    await rule(0);
    const pid = await patient();
    const a = await put(pid, soon(-25));
    const d = await cash(a);
    await rule();
    expect(await dep(d)).toMatchObject({ cut: 0, forfeits: false });
    await w.as(w.FO, (db) => markNoShow(db, key(), a));
    expect(await dep(d)).toMatchObject({ state: "moved_to_balance", code: "no_show_kept" });
    expect(await w.balance(pid)).toBe(DP);
  });
  it("a DP taken under the ordinary rule is still forfeited", async () => {
    const a = await put(await patient(), soon(-25));
    const d = await cash(a);
    await w.as(w.FO, (db) => markNoShow(db, key(), a));
    expect(await dep(d)).toMatchObject({ state: "forfeited", code: "no_show" });
  });
});

describe("DP by manual QRIS (DEPOSIT-21)", () => {
  it("needs its reference, once per clinic, stands in the shift and goes back by transfer", async () => {
    const a = await put(await patient(), soon(40)), b = await put(await patient(), soon(44));
    const pay = (id: string, details?: Record<string, string>) => w.as(w.FO, (db) => receiveDeposit(db, key(), id, { method: "qris_manual", ...(details ? { details } : {}) }));
    expect(await why(pay(a))).toBe("ERR_INVALID_INPUT:qris_reference");
    expect(await why(pay(a, { reference: "12" }))).toBe("ERR_INVALID_INPUT:qris_reference");
    expect(await why(pay(a, { reference: "RRN-778812", bank: "BCA" }))).toBe("ERR_INVALID_INPUT:qris_reference");
    const { deposit_id: d } = await pay(a, { reference: "RRN-778812" });
    expect(await dep(d)).toMatchObject({ method: "qris_manual", state: "held" });
    expect(await why(pay(b, { reference: "rrn-778812" }))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    expect((await q(`select p.method, p.amount::int, a.method am from payments p join payment_allocations a on a.payment_id = p.id where a.booking_deposit_id = $1`, [d]))).toEqual([{ method: "qris_manual", amount: DP, am: "qris_manual" }]);
    expect(await why(w.as(w.MGR, (db) => refundDepositForClinic(db, key(), d, { method: "cash", reason: "Dokter sakit" })))).toBe("ERR_VERSION_CONFLICT:not_paid_in_cash");
    await w.as(w.MGR, (db) => refundDepositForClinic(db, key(), d, { method: "transfer", reason: "Dokter sakit", details: { bank: "BCA", reference: "TRF-1" } }));
    expect((await dep(d)).state).toBe("refunded");
  });
});

describe("DP for new patients only (DEPOSIT-10)", () => {
  it("a patient who came once pays none, a new one does; the front office can waive it", async () => {
    const s = await service("DP-BARU", { booking_dp_new_only: true });
    const fresh = await patient(), known = await patient();
    await w.visit(known, w.A.b1, "now() - interval '40 days'");
    const a = await put(fresh, soon(50), { version: s.versionId }), b = await put(known, soon(52), { version: s.versionId });
    expect((await q(`select required from appointment_deposit_terms where appointment_id = any($1) order by required desc`, [[a, b]])).map((r) => r.required)).toEqual([true, false]);
    expect((await w.as(w.FO, (db) => deskFacts(db, a))).asked).toBe(true);
    expect((await w.as(w.FO, (db) => deskFacts(db, b))).asked).toBe(false);
    expect(await why(cash(b))).toBe("ERR_NOT_AVAILABLE:deposit_not_asked");
    await cash(a);
    const c = await put(await patient(), soon(54), { version: s.versionId, state: "held" });
    await refuses((by) => w.as(by, (db) => waiveDeposit(db, key(), c, "Pasien langganan cabang lain")));
    expect(await code(w.as(CS, (db) => waiveDeposit(db, key(), c, "Pasien langganan")))).toBe("ERR_FORBIDDEN");
    expect(await why(w.as(w.FO, (db) => waiveDeposit(db, key(), c, " ")))).toBe("ERR_INVALID_INPUT:reason");
    const k = key();
    const r = await w.as(w.FO, (db) => waiveDeposit(db, k, c, "Pasien langganan cabang lain"));
    expect(await w.as(w.FO, (db) => waiveDeposit(db, k, c, "Pasien langganan cabang lain"))).toEqual(r);
    expect(await apt(c)).toMatchObject({ state: "booked", hold_until: null });
    expect(await why(cash(c))).toBe("ERR_NOT_AVAILABLE:deposit_not_asked");
  });
  it("a booking made by the clinic can wait for its DP (0651): as long as an online one, only of who is asked for it, and only while DP is on", async () => {
    const s = await service("DP-MEJA", { booking_dp_new_only: true, online_bookable: true });
    // day 6: the other tests book 3 to 5 days from the present minute, and on day 4 those met these fixed hours at some times of the day
    const at = (n: number, h: string) => new Date(`${dayAt(n)}T${h}:00+07:00`);
    const make = (pid: string, startsAt: Date, versionId = s.versionId, hold = true, channel: "whatsapp" | "online" = "whatsapp") => w.as(CS, (db) => book(db, key(), { branchId: w.A.b1, patientId: pid, versionId, startsAt, channel, hold }));
    await w.as(w.OWN, (db) => setServices(db, w.A.b1, [dp.itemId, w.facial, s.itemId]));
    const known = await patient();
    await w.visit(known, w.A.b1, "now() - interval '40 days'");
    const r = await make(await patient(), at(6, "10:00"));
    expect(r.state).toBe("held");
    expect(Math.abs(r.holdUntil!.getTime() - Date.now() - 24 * H)).toBeLessThan(5 * MIN);
    await cash(r.appointmentId); // the Kasir takes it and the time is hers
    expect((await apt(r.appointmentId)).state).toBe("booked");
    expect((await make(known, at(6, "11:00"))).state).toBe("booked"); // not asked of a patient who came before
    const online = await make(await patient(), at(6, "15:00"), s.versionId, true, "online"); // the channel changes nothing
    expect(online.state).toBe("held");
    expect(Math.abs(online.holdUntil!.getTime() - Date.now() - 24 * H)).toBeLessThan(5 * MIN);
    expect((await make(await patient(), at(6, "12:00"), s.versionId, false)).state).toBe("booked"); // the front office lets it go
    await rule(24, false);
    try {
      expect((await make(await patient(), at(6, "13:00"))).state).toBe("booked");
      expect((await make(await patient(), at(6, "14:00"), s.versionId, true, "online")).state).toBe("booked");
    } finally { await rule(); }
  });
  it("a new date the clinic asked for needs no DP", async () => {
    const a = await put(await patient(), soon(60));
    await cash(a);
    const at = quarter(Date.now() + 4 * 24 * H + 3 * H);
    const { appointmentId: next } = await w.as(w.MGR, (db) => rescheduleByClinic(db, key(), a, at, null, "waiting", "Dokter cuti"));
    expect((await w.as(w.FO, (db) => deskFacts(db, next))).asked).toBe(false);
  });
});

describe("the no-show time (DEPOSIT-06)", () => {
  day("a booking with a DP is a no-show only after the last hour the service could still begin; without a DP as before", async () => {
    const pid = await patient();
    const a = await put(pid, soon(-0.5)), b = await put(await patient(), soon(-0.5));
    const d = await cash(a);
    const x = await w.as(w.FO, (db) => appointmentDetail(db, a)); // open until 23:45, 30 minutes: last start 23:15
    expect(x.noShowFrom.toLocaleTimeString("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" })).toBe("23:15");
    expect(await why(w.as(w.FO, (db) => markNoShow(db, key(), a)))).toMatch(/^ERR_INVALID_INPUT/);
    await w.as(w.FO, (db) => markNoShow(db, key(), b));
    expect((await dep(d)).state).toBe("held");
    // she was treated on another visit that day: that is decided without waiting for the last hour
    const v = await w.visit(pid, w.A.b1);
    await w.as(w.DOC, (db) => openExam(db, key(), v));
    await w.as(w.MGR, (db) => closeVisited(db, key(), a, "forfeit", "Datang untuk hal lain"));
    expect((await dep(d)).state).toBe("forfeited");
  });
  it("the next morning she stands in the list of DPs to decide", async () => {
    const pid = await patient("Pasien Kemarin");
    const a = await put(pid, soon(-25));
    const d = await cash(a);
    const of = async (by: P) => (await w.as(by, (db) => depositDesk(db, null))).deposits.filter((x) => x.id === d).map((x) => x.group);
    expect(await of(w.FO)).toEqual(["missed"]);
    expect(await of(BFO)).toEqual([]);
    await w.as(w.FO, (db) => markNoShow(db, key(), a));
    expect(await of(w.FO)).toEqual([]);
  });
});

describe("scenario PR-8: lateness default off", () => {
  day("30 minutes late at a branch that set nothing: slot, booking and DP stay until staff free the slot; the branch's own minutes move that moment", async () => {
    const a = await put(await patient(), soon(-0.5), { reserve: true });
    const d = await cash(a);
    const kept = async () => [(await apt(a)).state, (await dep(d)).state, (await busy(a)).map((r) => r.kind)];
    expect(await w.as(w.FO, (db) => lateness(db, w.A.b1))).toBeNull();
    expect(await kept()).toEqual(["booked", "held", ["room", "staff"]]);
    await w.as(w.MGR, (db) => changeSetting(db, { key: "SET-15", branchId: w.A.b1, value: 45, reason: "Uji terlambat" }));
    try {
      expect(await why(w.as(w.FO, (db) => releaseSlot(db, key(), a)))).toBe("ERR_INVALID_INPUT:before_release_time");
      expect(await kept()).toEqual(["booked", "held", ["room", "staff"]]);
    } finally {
      await w.as(w.MGR, (db) => changeSetting(db, { key: "SET-15", branchId: w.A.b1, value: null, reason: "Uji terlambat selesai" }));
    }
    await w.as(w.FO, (db) => releaseSlot(db, key(), a)); // by hand: only room and staff time go
    expect(await kept()).toEqual(["booked", "held", []]);
  });
});

describe("a late patient keeps booking and DP (DEPOSIT-06)", () => {
  day("Lepas Slot frees the room 15 minutes after the start and nothing else", async () => {
    const early = await put(await patient(), soon(-0.1), { reserve: true });
    expect(await why(w.as(w.FO, (db) => releaseSlot(db, key(), early)))).toBe("ERR_INVALID_INPUT:before_release_time");
    await guardOff("resource_reservations", () => q(`update resource_reservations set active = false where appointment_id = $1`, [early]));
    const a = await put(await patient(), soon(-0.4), { reserve: true });
    const d = await cash(a);
    await refuses((by) => w.as(by, (db) => releaseSlot(db, key(), a)));
    const k = key();
    await w.as(CS, (db) => releaseSlot(db, k, a));
    await w.as(CS, (db) => releaseSlot(db, k, a)); // double click
    expect(await busy(a)).toEqual([]);
    expect((await apt(a)).state).toBe("booked");
    expect((await dep(d)).state).toBe("held");
    expect(await why(w.as(w.FO, (db) => releaseSlot(db, key(), a)))).toBe("ERR_VERSION_CONFLICT:slot_released");
    expect(await q(`select kind from appointment_late_notes where appointment_id = $1`, [a])).toEqual([{ kind: "released" }]);
  });
  day("Datang Terlambat Hari Ini moves the room to the new time; the options leave everything as it was", async () => {
    const a = await put(await patient(), soon(-0.4), { reserve: true });
    const d = await cash(a);
    await refuses((by) => w.as(by, (db) => lateOptions(db, a)));
    const o = await w.as(w.FO, (db) => lateOptions(db, a));
    expect(o).toMatchObject({ today: true, reserved: true, deposit: DP, expectedAt: null });
    expect(await busy(a)).toHaveLength(2);
    const at = o.times.at(-1)!;
    expect(at.getTime()).toBeGreaterThan(Date.now());
    await refuses((by) => w.as(by, (db) => arriveLate(db, key(), a, at)));
    expect(await why(w.as(w.FO, (db) => arriveLate(db, key(), a, new Date(at.getTime() + 24 * H))))).toBe("ERR_INVALID_INPUT:start");
    const k = key();
    await w.as(w.FO, (db) => arriveLate(db, k, a, at));
    await w.as(w.FO, (db) => arriveLate(db, k, a, at));
    expect((await busy(a)).map((r) => [r.kind, r.starts_at.toISOString()])).toEqual([["room", at.toISOString()], ["staff", at.toISOString()]]);
    const x = await w.as(w.FO, (db) => appointmentDetail(db, a));
    expect(x.rooms).toHaveLength(1);
    expect(x.state).toBe("booked");
    expect((await dep(d)).state).toBe("held");
    expect((await w.as(w.FO, (db) => deskFacts(db, a))).expectedAt).toEqual(at);
    // Hari Ini reads the new time for its row; another branch and another clinic read nothing
    expect(await w.as(w.FO, (db) => lateArrivals(db, [a, d]))).toEqual({ [a]: at });
    for (const by of [w.FO2, BFO]) expect(await w.as(by, (db) => lateArrivals(db, [a]))).toEqual({});
    expect(await why(w.as(w.FO, (db) => releaseSlot(db, key(), a)))).toBe("ERR_INVALID_INPUT:before_release_time");
    const other = await put(await patient(), soon(-0.4));
    expect(await why(w.as(w.FO, (db) => arriveLate(db, key(), other, at)))).toBe("ERR_VERSION_CONFLICT:slot_taken");
    expect(await why(w.as(w.FO, (db) => noRoomToday(db, key(), a)))).toBe("ERR_VERSION_CONFLICT:still_room");
    await guardOff("resource_reservations", () => q(`update resource_reservations set active = false where appointment_id = $1`, [a]));
  });
  day("no time left today: the booking ends and the DP goes to the balance", async () => {
    const pid = await patient();
    const a = await put(pid, soon(-0.4));
    const none = await put(await patient(), soon(-0.4));
    const d = await cash(a);
    await q(`update rooms set is_active = false where branch_id = $1`, [w.A.b1]);
    try {
      await refuses((by) => w.as(by, (db) => noRoomToday(db, key(), a)));
      expect(await why(w.as(w.FO, (db) => noRoomToday(db, key(), none)))).toBe("ERR_VERSION_CONFLICT:no_deposit");
      const k = key();
      await w.as(w.FO, (db) => noRoomToday(db, k, a));
      await w.as(w.FO, (db) => noRoomToday(db, k, a));
    } finally {
      await q(`update rooms set is_active = true where branch_id = $1`, [w.A.b1]);
    }
    expect(await dep(d)).toMatchObject({ state: "moved_to_balance", code: "late_no_room" });
    expect(await apt(a)).toMatchObject({ state: "cancelled" });
    expect(await w.balance(pid)).toBe(DP);
  });
});

describe("an online booking that waits for its DP (DEPOSIT-11 and 12)", () => {
  it("a sent proof keeps the slot until the start; ending the hold frees it without a no-show", async () => {
    const at = soon(30);
    const a = await put(await patient(), at, { state: "held", hold: 5, reserve: true });
    await refuses((by) => w.as(by, (db) => holdProof(db, key(), a, "TRF-900100")));
    expect(await why(w.as(w.FO, (db) => holdProof(db, key(), a, "x")))).toBe("ERR_INVALID_INPUT:reference");
    const k = key();
    await w.as(CS, (db) => holdProof(db, k, a, "TRF-900100"));
    await w.as(CS, (db) => holdProof(db, k, a, "TRF-900100"));
    expect((await apt(a)).hold_until).toEqual(at);
    expect(await why(w.as(CS, (db) => holdProof(db, key(), a, "TRF-900101")))).toBe("ERR_VERSION_CONFLICT:already_noted");
    await refuses((by) => w.as(by, (db) => endHold(db, key(), a, "Bukti tidak benar")));
    const e = key();
    await w.as(w.FO, (db) => endHold(db, e, a, "Bukti tidak benar"));
    await w.as(w.FO, (db) => endHold(db, e, a, "Bukti tidak benar"));
    expect(await busy(a)).toEqual([]);
    expect((await apt(a)).state).toBe("held"); // lapsed, never a no-show
    expect(await why(cash(a))).toBe("ERR_VERSION_CONFLICT:hold_expired");
    expect(await why(w.as(w.FO, (db) => waiveDeposit(db, key(), a, "Terlambat")))).toBe("ERR_VERSION_CONFLICT:hold_expired");
  });
  it("a lapsed hold loses no money: it stands in the list, can be booked again and late money is written down once", async () => {
    const pid = await patient("Pasien Lewat Batas");
    const at = quarter(Date.now() + 3 * 24 * H + 5 * H);
    const a = await put(pid, at, { state: "held", hold: -30, madeAgo: 24 * 60 });
    const listed = async (by: P) => (await w.as(by, (db) => lapsedHolds(db, w.A.b1))).map((x) => x.id);
    expect(await listed(w.FO)).toContain(a);
    expect(await code(listed(w.DOC))).toBe("ERR_FORBIDDEN");
    expect(await code(listed(w.FO2))).toBe("ERR_NOT_FOUND");
    expect(await code(listed(BFO))).toBe("ERR_NOT_FOUND");
    const money = { amount: DP, reference: "TRF-445566", sentAt: new Date(Date.now() - 60 * MIN), outcome: "same_time" as const };
    expect(await why(w.as(w.FO, (db) => recordLateMoney(db, key(), a, money)))).toBe("ERR_VERSION_CONFLICT:not_rebooked");
    await refuses((by) => w.as(by, (db) => bookAgain(db, key(), a)));
    const k = key();
    const r = await w.as(w.FO, (db) => bookAgain(db, k, a));
    expect(await w.as(w.FO, (db) => bookAgain(db, k, a))).toEqual(r);
    expect(r.state).toBe("held");
    const until = (await apt(r.appointment_id)).hold_until as Date;
    expect(Math.abs(until.getTime() - Date.now() - 24 * H)).toBeLessThan(5 * MIN);
    expect(await busy(r.appointment_id)).toHaveLength(2);
    expect(await why(w.as(w.FO, (db) => bookAgain(db, key(), a)))).toMatch(/^ERR_VERSION_CONFLICT/);
    expect(await listed(w.FO)).not.toContain(a);
    await refuses((by) => w.as(by, (db) => recordLateMoney(db, key(), a, money)));
    expect(await code(w.as(CS, (db) => recordLateMoney(db, key(), a, money)))).toBe("ERR_FORBIDDEN");
    expect((await w.as(w.FO, (db) => recordLateMoney(db, key(), a, money))).on_time).toBe(true);
    const b = await put(await patient(), at, { state: "held", hold: -30, madeAgo: 24 * 60 });
    expect(await why(w.as(w.FO, (db) => recordLateMoney(db, key(), b, { ...money, outcome: "refund" })))).toBe("ERR_INVALID_INPUT:reference_used");
    expect((await w.as(w.FO, (db) => recordLateMoney(db, key(), b, { ...money, reference: "TRF-445567", sentAt: new Date(Date.now() - 10 * MIN), outcome: "refund" }))).on_time).toBe(false);
    expect((await w.as(w.FO, (db) => deskFacts(db, b))).notes.map((n) => [n.kind, n.outcome, n.on_time])).toEqual([["late_money", "refund", false]]);
    const taken = await put(await patient(), at, { state: "held", hold: -30, madeAgo: 24 * 60 });
    expect(await why(w.as(w.FO, (db) => bookAgain(db, key(), taken)))).toBe("ERR_VERSION_CONFLICT:slot_taken");
    await cash(r.appointment_id); // the money is taken the ordinary way
    expect((await apt(r.appointment_id)).state).toBe("booked");
  });
  it("how long a hold runs: 24 hours, or 2 hours before the start, never less than SET-17, never past the start", async () => {
    await w.h.admin.query(`select set_config('app.tenant_id', $1, false)`, [w.A.tenantId]);
    const now = new Date("2026-06-01T03:00:00Z");
    const until = async (h: number) => ((await q(`select extract(epoch from booking_hold_until($1, $2) - $2::timestamptz)::float / 60 m`, [new Date(now.getTime() + h * H), now]))[0].m as number);
    expect(await Array.fromAsync([72, 26, 10, 2.1, 1, 0.1], until)).toEqual([1440, 1440, 480, 10, 10, 6]);
    await w.h.admin.query(`select set_config('app.tenant_id', '', false)`);
  });
});

describe("the public booking page's database", () => {
  it("shows the same rule to everybody, holds one unpaid booking per number and asks a known patient of a new-only service nothing", async () => {
    const env = { owner: w.owner, app: w.app, worker: w.worker, victimSecret: () => {}, actor: { tenantId: w.B.tenantId, branchId: w.B.b1 }, victim: { tenantId: w.B.tenantId, branchId: w.B.b1 } } as never as IsolationEnv;
    const s = await ensureBookableSeed(env, w.B.tenantId, w.B.b1);
    const set = (sql: string) => guardOff("catalog_versions", () => q(`update catalog_versions set ${sql} where tenant_id = $1 and item_id = $2 and state = 'active'`, [w.B.tenantId, s.serviceItemId]));
    await set("booking_dp_enabled = true, booking_dp_amount = 50000");
    await w.as(w.BOWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 12 }, reason: "Uji DP online" }));
    let n = 0;
    const book = async (slot: number, name: string, phone: string) => {
      const intentToken = `token-${++n}-${key()}`, otpCode = "123456";
      const sent = await requestPublicBookingOtp(w.app, { slug: s.slug, treatmentSlug: s.treatmentSlug, branchSlug: s.branchSlug, slotStartIso: s.slots[slot].startsAt, sourceTag: "situs", phoneE164: phone, patientName: name,
        birthDate: "1991-02-03", sex: "female", otpCode, intentToken, clientIp: `10.0.0.${n}` }, { ...process.env, DEPLOY_ENV: "local" });
      expect(sent.state).toBe("otp_sent");
      return verifyPublicBookingOtpAndBook(w.app, { slug: s.slug, intentToken, otpCode, commandKey: `pubbook:${key()}` });
    };
    const cat = await getPublicBookingCatalog(w.app, s.slug);
    if (cat.state !== "open") throw new Error("closed");
    expect(cat.treatments[0]).toMatchObject({ dpRequired: true, dpAmount: 50_000, dpNewOnly: false });
    expect(cat.branches[0].dpTerms).toContain("Uang muka (DP) Rp{jumlah}");
    expect(cat.branches[0].dpTerms).toContain("paling lambat 12 jam sebelumnya");
    const held = await book(0, "Sari Sintetis", "+628111000222");
    if (held.state !== "held") throw new Error(held.state);
    expect(Math.abs(new Date(held.holdUntil!).getTime() - Date.now() - 24 * H)).toBeLessThan(5 * MIN);
    await expect(book(-1 + s.slots.length, "Adik Sintetis", "+628111000222")).rejects.toThrow("hold_exists");
    expect((await book(-1 + s.slots.length, "Orang Lain", "+628111000333")).state).toBe("held");
    // only new patients pay: she has been here before
    await set("booking_dp_new_only = true");
    const pid = (await q(`select p.id from patients p where p.tenant_id = $1 and p.full_name = 'Sari Sintetis'`, [w.B.tenantId]))[0].id as string;
    await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '9 days')`, [w.B.tenantId, w.B.b1, pid, BFO.staffId]);
    const cat2 = await getPublicBookingCatalog(w.app, s.slug);
    expect(cat2.state === "open" && cat2.treatments[0]).toMatchObject({ dpRequired: true, dpNewOnly: true });
    const mid = Math.floor(s.slots.length / 2);
    expect((await book(mid, "Sari Sintetis", "+628111000222")).state).toBe("confirmed");
  });
});

describe("the promo box of the online booking (0345)", () => {
  it("is a wish the desk sees, not a consent; without the tick, under 18, after a consent or for another clinic there is nothing", async () => {
    const env = { owner: w.owner, app: w.app, worker: w.worker, victimSecret: () => {}, actor: { tenantId: w.B.tenantId, branchId: w.B.b1 }, victim: { tenantId: w.B.tenantId, branchId: w.B.b1 } } as never as IsolationEnv;
    const s = await ensureBookableSeed(env, w.B.tenantId, w.B.b1);
    let n = 0;
    const book = async (name: string, phone: string, promoWish: boolean, birthDate = "1991-02-03") => {
      const intentToken = `wish-${++n}-${key()}`, otpCode = "123456";
      const open = await getPublicBookingSlots(w.app, { slug: s.slug, treatmentSlug: s.treatmentSlug, branchSlug: s.branchSlug, date: s.slotDate });
      if (open.state !== "open") throw new Error(open.state);
      const slot = open.slots[0].startsAt; // the first one still free
      expect((await requestPublicBookingOtp(w.app, { slug: s.slug, treatmentSlug: s.treatmentSlug, branchSlug: s.branchSlug, slotStartIso: slot, sourceTag: "situs", phoneE164: phone, patientName: name, birthDate, sex: "female", otpCode, intentToken,
        clientIp: `10.0.9.${n}`, promoWish }, { ...process.env, DEPLOY_ENV: "local" })).state).toBe("otp_sent");
      expect(["held", "confirmed"]).toContain((await verifyPublicBookingOtpAndBook(w.app, { slug: s.slug, intentToken, otpCode, commandKey: `pubbook:${key()}` })).state);
      return (await q(`select id from patients where tenant_id = $1 and full_name = $2`, [w.B.tenantId, name]))[0].id as string;
    };
    const wish = async (by: Parameters<typeof w.as>[0], id: string) => (await w.as(by, (db) => db.query(`select patient_promo_wish($1) as at`, [id]))).rows[0].at as Date | null;
    const yes = await book("Mau Promo Sintetis", "+628111000551", true);
    const no = await book("Tidak Promo Sintetis", "+628111000552", false);
    const teen = await book("Remaja Sintetis", "+628111000553", true, new Date(Date.now() - 16 * 366 * 86_400_000).toISOString().slice(0, 10));
    expect((await wish(BFO, yes))?.getTime()).toBeGreaterThan(Date.now() - 5 * MIN);
    expect([await wish(BFO, no), await wish(BFO, teen)]).toEqual([null, null]);
    expect((await q(`select count(*)::int c from consents where patient_id = $1`, [yes]))[0].c).toBe(0); // nothing was agreed yet
    expect(await wish(w.FO, yes)).toBeNull(); // another clinic
    expect(await wish(w.BOWN, yes)).toBeNull(); // a role that records no consent
    const text = (await q(`insert into consent_texts (tenant_id, purpose, version, body, effective_from, created_at, created_by, created_as) values ($1, 'marketing_wa', 1, 'Teks sintetis untuk pesan promo klinik ini.', now(), now(), $2, 'owner') returning id`, [w.B.tenantId, w.BOWN.staffId]))[0].id as string;
    await w.as(BFO, (db) => db.query(`select consent_grant($1, 'marketing_wa', $2, 'in_person')`, [yes, text]));
    expect(await wish(BFO, yes)).toBeNull();
    // a second record of the same person, merged into the first: what the first agreed counts for both (0411)
    const twice = await book("Mau Promo Ganda Sintetis", "+628111000554", true);
    expect(await wish(BFO, twice)).not.toBeNull();
    const guards = (await q(`select tgname from pg_trigger where tgrelid = 'patient_merges'::regclass and not tgisinternal`)).map((r) => r.tgname as string);
    await q(`alter table patient_merges disable trigger user`);
    await q(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Data ganda sintetis', $4, 'records_officer')`, [w.B.tenantId, yes, twice, w.BOWN.staffId]);
    for (const g of guards) await q(`alter table patient_merges enable always trigger ${g}`);
    expect([await wish(BFO, yes), await wish(BFO, twice)]).toEqual([null, null]);
  });
});

describe("what a patient's change does stays as it was", () => {
  it("in time: to the balance; too late: the clinic's", async () => {
    const pid = await patient();
    const a = await put(pid, soon(40)), b = await put(pid, soon(5), { madeAgo: 3 * 1440 });
    const da = await cash(a), db_ = await cash(b);
    await w.as(w.FO, (db) => reschedule(db, key(), a, quarter(Date.now() + 5 * 24 * H), null));
    await w.as(w.FO, (db) => cancelAppointment(db, key(), b, "Pasien batal"));
    expect([(await dep(da)).state, (await dep(db_)).state]).toEqual(["moved_to_balance", "forfeited"]);
  });
});

// ── Second pass (migration 0282) ────────────────────────────────────────────────────────────────────────────────────────────
/** The booking came: a visit of that booking, closed without care. */
async function cameAndLeft(pid: string, apt: string) {
  const v = await w.visit(pid, w.A.b1);
  await guardOff("visits", () => q(`update visits set appointment_id = $2, kind = 'booked', closed_at = clock_timestamp(), closed_by = $3 where id = $1`, [v, apt, w.MGR.staffId]));
  await guardOff("appointments", () => q(`update appointments set state = 'arrived', state_changed_at = clock_timestamp(), state_changed_by = $2 where id = $1`, [apt, w.FO.staffId]));
  return v;
}
describe("a DP whose terms have no forfeit is never forfeited (DEPOSIT-16 and 18)", () => {
  it("not by the manager on a closed visit either; the list says so", async () => {
    await rule(0);
    const pid = await patient(), a = await put(pid, soon(-2));
    const d = await cash(a);
    await rule();
    await cameAndLeft(pid, a);
    const row = async () => (await w.as(w.MGR, (db) => depositDesk(db, null))).deposits.find((x) => x.id === d);
    expect(await row()).toMatchObject({ group: "stuck", care: false, forfeits: false });
    expect(await why(w.as(w.MGR, (db) => settleDeposit(db, key(), d, "forfeit", "Pasien pergi")))).toBe("ERR_VERSION_CONFLICT:no_forfeit");
    expect((await dep(d)).state).toBe("held");
    await w.as(w.MGR, (db) => settleDeposit(db, key(), d, "balance", "Pasien pergi"));
    expect(await w.balance(pid)).toBe(DP);
  });
});

describe("a patient who says before the start that she comes later (DEPOSIT-06)", () => {
  day("a later time that is free keeps booking and DP; without one the DP goes to the balance", async () => {
    const pid = await patient(), a = await put(pid, soon(0.3));
    const d = await cash(a);
    const o = await w.as(w.FO, (db) => lateOptions(db, a));
    expect(o.times.length).toBeGreaterThan(0);
    expect(await why(w.as(w.FO, (db) => noRoomToday(db, key(), a)))).toBe("ERR_VERSION_CONFLICT:still_room");
    await q(`update rooms set is_active = false where branch_id = $1`, [w.A.b1]);
    try {
      await w.as(w.FO, (db) => noRoomToday(db, key(), a));
    } finally {
      await q(`update rooms set is_active = true where branch_id = $1`, [w.A.b1]);
    }
    expect(await dep(d)).toMatchObject({ state: "moved_to_balance", code: "late_no_room" });
    const early = await put(await patient(), soon(0.3));
    const kept = await cash(early);
    const to = (await w.as(w.FO, (db) => lateOptions(db, early))).times[0];
    await w.as(w.FO, (db) => arriveLate(db, key(), early, to));
    expect([(await dep(kept)).state, (await w.as(w.FO, (db) => lateOptions(db, early))).expectedAt?.getTime()]).toEqual(["held", to.getTime()]);
    const next = await put(await patient(), soon(25));
    await cash(next);
    expect(await why(w.as(w.FO, (db) => noRoomToday(db, key(), next)))).toBe("ERR_INVALID_INPUT:not_today");
  });
});

describe("late money stays in sight until it is in the books (DEPOSIT-12)", () => {
  const list = async (id: string, by: P = w.FO) => (await w.as(by, (db) => lapsedHolds(db, w.A.b1))).find((x) => x.id === id);
  const late = async (outcome: "balance" | "refund" | "other_time", reference: string, amount = DP) => {
    const pid = await patient("Pasien Uang Telat"), a = await put(pid, soon(60), { state: "held", hold: -30, madeAgo: 24 * 60 });
    await w.as(w.FO, (db) => recordLateMoney(db, key(), a, { amount, reference, sentAt: new Date(Date.now() - 10 * MIN), outcome }));
    return { pid, a };
  };
  const top = (pid: string, amount: number, method: "cash" | "transfer", reference?: string) =>
    w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, method === "cash" ? { method, amount, cashTendered: amount } : { method, amount, ...(reference ? { details: { reference } } : {}) }));
  it("kept as a balance: gone from the list when the transfer is entered, not by cash or another sum", async () => {
    const { pid, a } = await late("balance", "TRF-700001");
    expect(await list(a)).toMatchObject({ step: "receive", outcome: "balance", reference: "TRF-700001", lateAmount: DP, patientId: pid });
    await top(pid, DP, "cash");
    await top(pid, DP + 1, "transfer");
    expect(await list(a)).toMatchObject({ step: "receive" });
    await top(pid, DP, "transfer");
    expect(await list(a)).toBeUndefined();
  });
  it("the same reference is enough, whatever the letters", async () => {
    const { pid, a } = await late("other_time", "TRF-70000a", 150_000);
    await top(pid, 175_000, "transfer", "trf-70000A");
    expect(await list(a)).toBeUndefined();
  });
  it("money that goes back stays until the refund is asked for", async () => {
    const { pid, a } = await late("refund", "TRF-700003");
    await top(pid, DP, "transfer");
    expect(await list(a)).toMatchObject({ step: "refund" });
    await w.as(w.FO, (db) => requestPayout(db, key(), pid, null, { amount: DP, cause: "clinic", reason: "Uang DP terlambat dikembalikan" } as never));
    expect(await list(a)).toBeUndefined();
  });
  it("a booking made again whose DP does not come either stands in the list too, and its late money can be noted", async () => {
    const at = quarter(Date.now() + 4 * 24 * H + 8 * H);
    const a = await put(await patient("Pasien Dua Kali"), at, { state: "held", hold: -30, madeAgo: 24 * 60 });
    const { appointment_id: b } = await w.as(w.FO, (db) => bookAgain(db, key(), a));
    expect(await list(b)).toBeUndefined();
    await guardOff("appointments", () => q(`update appointments set hold_until = now() - interval '1 minute' where id = $1`, [b]));
    expect(await list(b)).toMatchObject({ step: "lapsed" });
    await w.as(w.FO, (db) => recordLateMoney(db, key(), b, { amount: DP, reference: "TRF-700004", sentAt: new Date(), outcome: "balance" }));
    expect(await list(b)).toMatchObject({ step: "receive" });
  });
});

describe("two people at once", () => {
  it("one DP, one new booking, one reference", async () => {
    const at = quarter(Date.now() + 5 * 24 * H + 2 * H);
    const a = await put(await patient(), soon(70));
    expect((await Promise.all([why(cash(a)), why(cash(a, w.MGR))])).sort()).toEqual(["ERR_VERSION_CONFLICT:deposit_exists", "ok"]);
    const l = await put(await patient(), at, { state: "held", hold: -30, madeAgo: 24 * 60 });
    const again = (by: P) => why(w.as(by, (db) => bookAgain(db, key(), l)));
    const r = (await Promise.all([again(w.FO), again(w.MGR)])).sort();
    expect(r[1]).toBe("ok");
    expect(r[0]).toMatch(/^ERR_VERSION_CONFLICT/);
    expect((await q(`select count(*)::int n from booking_hold_notes where appointment_id = $1 and kind = 'rebooked'`, [l]))[0].n).toBe(1);
    const [x, y] = [await put(await patient(), soon(72)), await put(await patient(), soon(74))];
    const qris = (id: string, reference: string) => why(w.as(w.FO, (db) => receiveDeposit(db, key(), id, { method: "qris_manual", details: { reference } })));
    expect((await Promise.all([qris(x, "RRN-880001"), qris(y, "rrn-880001")])).sort()).toEqual(["ERR_INVALID_INPUT:qris_reference_used", "ok"]);
  });
  it("sums and moments that cannot be are refused before a row is written", async () => {
    const a = await put(await patient(), soon(76), { state: "held", hold: -30, madeAgo: 60 });
    const t = (over: Partial<Parameters<typeof recordLateMoney>[3]>) => why(w.as(w.FO, (db) => recordLateMoney(db, key(), a, { amount: DP, reference: "TRF-700009", sentAt: new Date(Date.now() - MIN), outcome: "refund", ...over })));
    for (const amount of [0, -1, 1.5, 1e13]) expect(await t({ amount }), String(amount)).toBe("ERR_INVALID_INPUT:late_money");
    expect(await t({ sentAt: new Date(Date.now() + H) })).toBe("ERR_INVALID_INPUT:sent_at");
    expect(await t({ sentAt: new Date(Date.now() - 3 * H) })).toBe("ERR_INVALID_INPUT:sent_at");
    expect(await q(`select 1 from booking_hold_notes where appointment_id = $1`, [a])).toEqual([]);
  });
});
