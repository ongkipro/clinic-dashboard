// VF-3 (PR-70, PR-83, PR-9; migration 0507): the Halaman Pasien. A link and a one-time code made by the clinic (no WhatsApp needed), or by an online booking;
// wrong code, old, ended and expired link, another number, a merged record, another clinic; the patient's own confirm, move and cancel within the limit, and a
// request instead where a DP or the limit stands in the way; answers before the visit stay unchecked until the intake is sent. Synthetic data (MIG-2).
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleAftercarePost } from "../../src/app/api/v1/public/aftercare/handler";
import { receiveDeposit } from "../../src/modules/cashier/deposits/deposits";
import { publish } from "../../src/modules/catalog/catalog";
import { openIntake, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake";
import { saveRoutine } from "../../src/modules/clinical/routine/routine";
import { aftercarePage, hashOf, otpHashOf, sendAftercareOtp, verifyAftercareOtp } from "../../src/modules/crm/aftercare/aftercare";
import { answerRequest, endPageLinks, makePageLink, pageRequests, pageStatus, previsitAnswers, type MadeLink } from "../../src/modules/crm/patient-page/links";
import { askClinic, cancelVisit, confirmVisit, freeTimes, leavePage, moveVisit, pageFromBooking, payDeposit, payments, practicePaid, sendAnswers } from "../../src/modules/crm/patient-page/page";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { getPublicBookingSlots, requestPublicBookingOtp, verifyPublicBookingOtpAndBook } from "../../src/modules/public-site/booking/db";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { mockSecret, sign } from "../../src/modules/payments/mock";
import { enableMockPort, pageDeposits, receiveMockWebhook } from "../../src/modules/payments/payments";
import { setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { changeSetting } from "../../src/modules/settings/settings";
import type { IsolationEnv } from "../isolation/case";
import { ensureBookableSeed } from "../isolation/cases/public-booking.cases";
import { addDays, code, dayAt, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let CS: P, MKT: P;
let svc: { itemId: string; versionId: string };
let n = 0;
const H = 3_600_000;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
const rule = (batas_ubah: number, dp_booking = true) => w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking, batas_ubah }, reason: "Uji halaman" }));

beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs");
  MKT = await w.person(w.A, "marketing");
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "HP-UJI" }, {
    name: "Facial Halaman", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 400_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Hindari matahari.", eligibility: [{ role: "doctor", mode: "performs" }],
    resources: [{ kind: "room", code: "treatment" }], booking_dp_enabled: true, booking_dp_amount: 100_000,
  } as never, "Layanan baru"));
  if (v.approvalId) await w.as(w.FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
  svc = v;
  await w.as(w.OWN, (db) => setHours(db, w.A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }))));
  await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Ruang 1", kind: "treatment" }));
  await w.as(w.OWN, (db) => setServices(db, w.A.b1, [svc.itemId, w.facial]));
  const monday = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
  for (const week of new Set([0, 7].map((i) => monday(dayAt(i))))) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(week, i)).filter((d) => d >= dayAt());
    await w.as(w.OWN, (db) => setWeek(db, w.A.b1, week, [w.DOC.staffId], days.map((d) => ({ staffId: w.DOC.staffId, date: d, starts: "08:00", ends: "20:00", kind: "work" as const }))));
  }
  await rule(24);
}, 300_000);
afterAll(() => w?.close());

async function patient(name = "Pasien Halaman", phone: string | null = `+6285811${String(100000 + ++n)}`) {
  const id = await w.patient(w.A, w.A.b1, name);
  if (phone) await q(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [w.A.tenantId, id, phone]);
  return { id, phone };
}
type Shown = Extract<MadeLink, { shown: true }>;
const make = async (pid: string, by: P = w.FO) => (await w.as(by, (db) => makePageLink(db, key(), pid))) as Shown;
const tokenOf = (l: Shown) => l.path.replace("/aftercare/", "");
async function open(pid: string, by: P = w.FO) {
  const l = await make(pid, by), token = tokenOf(l);
  const r = await verifyAftercareOtp(w.app, token, l.code);
  if (!r.ok) throw new Error(r.reason);
  return { token, session: r.sessionToken };
}
const content = async (who: { token: string; session: string }) => {
  const p = await aftercarePage(w.app, who.token, who.session);
  if (p.state !== "verified" || !p.page) throw new Error(p.state);
  return p.page;
};
const state = async (token: string, session: string | null = null) => (await aftercarePage(w.app, token, session)).state;
async function guardOff<T>(table: string, fn: () => Promise<T>): Promise<T> {
  await w.h.admin.query(`alter table ${table} disable trigger ${table}_guard`);
  try { return await fn(); } finally { await w.h.admin.query(`alter table ${table} enable always trigger ${table}_guard`); }
}
let slot = 0;
/** A booking of tomorrow or later at a full quarter, each its own time, with its room and doctor kept. `at`: hours from now instead. */
async function book(pid: string, o: { days?: number; at?: Date; st?: "booked" | "held"; tenant?: PackageWorld["A"] } = {}) {
  const at = o.at ?? new Date(Date.parse(`${dayAt(o.days ?? 2)}T01:00:00Z`) + slot++ * H / 2);
  const end = new Date(at.getTime() + H / 2);
  const id = await guardOff("appointments", async () => {
    await w.h.admin.query(`select set_config('app.tenant_id', $1, false)`, [w.A.tenantId]);
    try {
      return (await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until, channel, created_by, created_as)
        values ($1, $2, $3, $4, $5, $6, $7, $8, case when $8 = 'held' then now() + interval '1 hour' end, 'phone', $9, 'fo_cashier') returning id`,
        [w.A.tenantId, w.A.b1, pid, svc.versionId, w.DOC.staffId, at, end, o.st ?? "booked", w.FO.staffId]))[0].id as string;
    } finally { await w.h.admin.query(`select set_config('app.tenant_id', '', false)`); }
  });
  await guardOff("resource_reservations", () => q(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    select $1, $2, $3, x.kind, x.id, $4, $5 from (select 'staff' kind, $6::uuid id union all select 'room', id from rooms where branch_id = $2) x`, [w.A.tenantId, w.A.b1, id, at, end, w.DOC.staffId]));
  return id;
}
const apt = async (id: string) => (await q(`select state, state_reason reason, state_changed_by by, rescheduled_to next, starts_at at, created_as made, performer_staff_id staff, channel from appointments where id = $1`, [id]))[0];

describe("the link and the code the clinic hands over", () => {
  it("opens without any WhatsApp number: link and code shown once, hashes stored; the code works once, on this phone for 7 days", async () => {
    const pt = await patient();
    const k = key();
    const l = (await w.as(w.FO, (db) => makePageLink(db, k, pt.id))) as Shown;
    expect(l.path).toMatch(/^\/aftercare\/[A-Za-z0-9_-]{43}$/);
    expect(l.code).toMatch(/^[0-9]{6}$/);
    expect(await w.as(w.FO, (db) => makePageLink(db, k, pt.id))).toEqual({ shown: false }); // pressed twice: one link, its text is gone
    const token = tokenOf(l);
    const row = (await q(`select * from patient_pages where patient_id = $1`, [pt.id]));
    expect(row).toHaveLength(1);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row[0]).toMatchObject({ token_hash: hashOf(token), code_hash: otpHashOf(token, l.code), origin: "staff", made_by: w.FO.staffId });
    const before = await aftercarePage(w.app, token, null);
    expect(before).toMatchObject({ state: "otp_sent", code_by: "staff", can_send: false, masked_phone: `•••• ${pt.phone!.slice(-4)}` });
    expect(JSON.stringify(before)).not.toContain("Pasien Halaman");
    // no approved number: the page does not pretend a code is on its way
    expect(await sendAftercareOtp(w.app, token, "203.0.113.1")).toEqual({ ok: false, reason: "number_not_sending" });
    const r = await verifyAftercareOtp(w.app, token, l.code);
    expect(r).toMatchObject({ ok: true, seconds: 604_800 });
    expect(await verifyAftercareOtp(w.app, token, l.code)).toEqual({ ok: false, reason: "otp_expired" });
    const session = (r as { sessionToken: string }).sessionToken;
    expect((await content({ token, session })).name).toBe("Pasien Halaman");
    expect((await aftercarePage(w.app, token, session, new Date(Date.now() + 8 * 24 * H))).state).toBe("ready");
    expect((await aftercarePage(w.app, token, session, new Date(Date.now() + 91 * 24 * H))).state).toBe("link_expired");
    await leavePage(w.app, { token, session });
    expect(await state(token, session)).toBe("ready");
  });
  it("five wrong codes lock it; a code older than a day needs a new one", async () => {
    const l = await make((await patient()).id), token = tokenOf(l);
    expect(await verifyAftercareOtp(w.app, token, l.code, new Date(Date.now() + 25 * H))).toEqual({ ok: false, reason: "otp_expired" });
    const wrong = l.code === "000000" ? "111111" : "000000";
    for (let i = 4; i >= 1; i--) expect(await verifyAftercareOtp(w.app, token, wrong)).toEqual({ ok: false, reason: "otp_invalid", attempts_remaining: i });
    expect(await verifyAftercareOtp(w.app, token, wrong)).toEqual({ ok: false, reason: "otp_locked", attempts_remaining: 0 });
    expect(await verifyAftercareOtp(w.app, token, l.code)).toEqual({ ok: false, reason: "otp_locked" });
    expect(await state(token)).toBe("otp_locked");
  });
  it("a new link ends the old one; ending, another number and a merged record close it at once", async () => {
    const pt = await patient();
    const old = await open(pt.id), now = await open(pt.id);
    expect([await state(old.token, old.session), await state(now.token, now.session)]).toEqual(["ended", "verified"]);
    expect(await verifyAftercareOtp(w.app, old.token, "123456")).toEqual({ ok: false, reason: "ended" });
    expect(await why(confirmVisit(w.app, old, await book(pt.id)))).toBe("ERR_FORBIDDEN:session");
    // as patient_update writes it: the old number stays, no longer the first
    await guardOff("contact_points", () => q(`update contact_points set is_primary = false where patient_id = $1`, [pt.id]));
    await q(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', '+628581199999')`, [w.A.tenantId, pt.id]);
    expect(await state(now.token, now.session)).toBe("ended");
    expect((await q(`select ended_reason r from patient_pages where patient_id = $1 order by created_at`, [pt.id])).map((r) => r.r)).toEqual(["new_link", "number_changed"]);
    const third = await open(pt.id);
    expect(await w.as(CS, (db) => endPageLinks(db, key(), pt.id))).toBe(1);
    expect(await state(third.token, third.session)).toBe("ended");
    expect(await w.as(CS, (db) => endPageLinks(db, key(), pt.id))).toBe(0);
    const gone = await patient("Pasien Ganda"), into = await patient("Pasien Ganda");
    const g = await open(gone.id);
    const guards = (await q(`select tgname from pg_trigger where tgrelid = 'patient_merges'::regclass and not tgisinternal`)).map((r) => r.tgname as string);
    await q(`alter table patient_merges disable trigger user`);
    await q(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Data ganda sintetis', $4, 'records_officer')`, [w.A.tenantId, into.id, gone.id, w.OWN.staffId]);
    for (const t of guards) await q(`alter table patient_merges enable always trigger ${t}`);
    expect(await state(g.token, g.session)).toBe("ended");
    expect(await why(make(gone.id))).toBe("ERR_VERSION_CONFLICT:merged");
  });
  it("the roles: front office, Central CS, BC and manager; no other role, no other clinic; written to the audit", async () => {
    const pt = await patient();
    for (const by of [w.FO, CS, w.BC, w.MGR]) expect(await code(make(pt.id, by))).toBe("ok");
    for (const by of [w.DOC, w.NUR, w.PH, w.FIN, w.AU, MKT, w.OWN]) {
      expect(await code(make(pt.id, by))).toBe("ERR_FORBIDDEN");
      expect(await code(w.as(by, (db) => pageStatus(db, pt.id)))).toBe("ERR_FORBIDDEN");
      expect(await code(w.as(by, (db) => endPageLinks(db, key(), pt.id)))).toBe("ERR_FORBIDDEN");
    }
    expect(await code(make(pt.id, w.BMGR))).toBe("ERR_NOT_FOUND");
    expect(await code(w.as(w.BMGR, (db) => pageStatus(db, pt.id)))).toBe("ERR_NOT_FOUND");
    expect(await w.as(w.FO, (db) => pageStatus(db, pt.id))).toMatchObject({ link: { origin: "staff", opened_at: null }, phone: true, aftercare: 0 });
    expect((await q(`select count(*)::int c from audit_events where reason_code = 'patient_page_made' and tenant_id = $1`, [w.A.tenantId]))[0].c).toBeGreaterThanOrEqual(4);
    expect(await code(w.app.query(`select id from patient_pages`))).toBe("raw:42501");
    await expect(q(`delete from patient_pages`)).rejects.toThrow();
  });
});

describe("the appointment, changed by the patient", () => {
  it("confirms, moves to a free time and cancels; the desk sees who did it, the place is free again, a second press changes nothing", async () => {
    const pt = await patient();
    const a = await book(pt.id), who = await open(pt.id);
    expect((await content(who)).appointments).toMatchObject([{ id: a, service: "Facial Halaman", state: "booked", can: "self", limit_hours: 24, deposit: null }]);
    await confirmVisit(w.app, who, a);
    await confirmVisit(w.app, who, a);
    expect(await apt(a)).toMatchObject({ state: "confirmed", by: null });
    const day = dayAt(4), free = await freeTimes(w.app, who, a, day);
    expect(free.length).toBeGreaterThan(20);
    expect(free[0]).toMatchObject({ time: "08.00", same: true });
    expect((await apt(a)).state).toBe("confirmed"); // looking changes nothing
    expect((await q(`select count(*)::int c from resource_reservations where appointment_id = $1 and active`, [a]))[0].c).toBe(2);
    const next = await moveVisit(w.app, who, a, free[3].starts_at);
    expect(await moveVisit(w.app, who, a, free[3].starts_at)).toBe(next);
    expect(await apt(a)).toMatchObject({ state: "rescheduled", next, by: null, reason: "Dipindah pasien lewat Halaman Pasien" });
    expect(await apt(next)).toMatchObject({ state: "booked", made: "patient_online", channel: "phone", staff: w.DOC.staffId });
    expect((await content(who)).appointments.map((x) => x.id)).toEqual([next]);
    await cancelVisit(w.app, who, next);
    expect(await why(cancelVisit(w.app, who, next))).toBe("ERR_VERSION_CONFLICT:not_scheduled");
    expect(await apt(next)).toMatchObject({ state: "cancelled", by: null });
    expect((await q(`select count(*)::int c from resource_reservations where appointment_id = any($1) and active`, [[a, next]]))[0].c).toBe(0);
    expect((await q(`select type from domain_events where aggregate_id = any($1) order by occurred_at`, [[a, next]])).map((r) => r.type)).toEqual(["AppointmentConfirmed", "AppointmentRescheduled", "AppointmentCancelled"]);
  });
  it("two patients press the same time: one gets it; a wild time is refused", async () => {
    const [x, y] = [await patient(), await patient()];
    const [a, b] = [await book(x.id), await book(y.id)];
    const [p, r] = [await open(x.id), await open(y.id)];
    const at = (await freeTimes(w.app, p, a, dayAt(5)))[10].starts_at;
    const out = await Promise.all([why(moveVisit(w.app, p, a, at)), why(moveVisit(w.app, r, b, at))]);
    expect(out.sort()).toEqual(["ERR_VERSION_CONFLICT:slot_taken", "ok"]);
    for (const bad of [new Date(Date.now() - H).toISOString(), `${dayAt(200)}T03:00:00Z`, new Date(Date.parse(at) + 60_000).toISOString()]) expect(await why(moveVisit(w.app, r, b, bad))).toMatch(/^ERR_(INVALID_INPUT:start|VERSION_CONFLICT:not_scheduled)$/);
    expect(await freeTimes(w.app, out[0] === "ok" ? p : r, (await content(p)).appointments[0].id, dayAt(200)).catch(() => [])).toEqual([]);
  });
  it("a held DP, an unpaid hold or the limit: the page says what happens to the DP and asks the clinic instead", async () => {
    const pt = await patient();
    const paid = await book(pt.id), late = await book(pt.id, { at: new Date(Math.ceil((Date.now() + 3 * H) / (H / 4)) * (H / 4)) });
    await w.as(w.FO, (db) => receiveDeposit(db, key(), paid, { method: "cash", cashTendered: 100_000 }));
    const who = await open(pt.id);
    const seen = Object.fromEntries((await content(who)).appointments.map((x) => [x.id, x]));
    expect(seen[paid]).toMatchObject({ can: "deposit", deposit: { amount: 100_000, result: "moved_to_balance" } });
    expect(seen[late]).toMatchObject({ can: "late", deposit: null });
    expect(await why(cancelVisit(w.app, who, paid))).toBe("ERR_VERSION_CONFLICT:ask_deposit");
    expect(await why(moveVisit(w.app, who, paid, `${dayAt(5)}T05:00:00Z`))).toBe("ERR_VERSION_CONFLICT:ask_deposit");
    expect(await why(freeTimes(w.app, who, paid, dayAt(5)))).toBe("ERR_VERSION_CONFLICT:ask_deposit");
    expect(await why(cancelVisit(w.app, who, late))).toBe("ERR_VERSION_CONFLICT:ask_late");
    expect((await q(`select state from booking_deposits where appointment_id = $1`, [paid]))[0].state).toBe("held"); // the page never decides a DP
    const k = key(), ask = { kind: "pindah" as const, appointment_id: paid, wish_on: dayAt(6), wish_part: "sore", note: "Setelah jam kerja" };
    const id = await askClinic(w.app, who, k, ask);
    expect(await askClinic(w.app, who, k, ask)).toBe(id);
    expect(await why(askClinic(w.app, who, k, { kind: "keluhan", note: "Kulit merah setelah tindakan" }))).toBe("ERR_VERSION_CONFLICT:sent_before");
    expect(await why(askClinic(w.app, who, k, { ...ask, note: "Catatan lain" }))).toBe("ERR_VERSION_CONFLICT:sent_before");
    expect(await why(askClinic(w.app, who, key(), { kind: "batal", appointment_id: paid }))).toBe("ERR_VERSION_CONFLICT:asked_already");
    expect((await content(who)).appointments.find((x) => x.id === paid)!.asked).toBe("pindah");
    // the desk and Central CS see it, are told and answer; another branch and clinic do not
    expect(await w.as(w.FO, (db) => pageRequests(db, { appointment: paid }))).toMatchObject([{ id, kind: "pindah", wish_part: "sore", patient_id: pt.id, appointment_open: true }]);
    expect((await w.as(CS, (db) => pageRequests(db))).some((r) => r.id === id)).toBe(true);
    expect(await w.as(w.FO2, (db) => pageRequests(db))).toEqual([]);
    expect(await w.as(w.BMGR, (db) => pageRequests(db))).toEqual([]);
    expect(await code(w.as(w.DOC, (db) => pageRequests(db)))).toBe("ERR_FORBIDDEN");
    expect((await q(`select recipient_role r from notifications where subject_id = $1 and settled_at is null order by 1`, [id])).map((r) => r.r)).toEqual(["central_cs", "fo_cashier", "manager"]);
    for (const by of [w.FO2, w.BMGR]) expect(await code(w.as(by, (db) => answerRequest(db, key(), id, "Sudah dipindah")))).toBe("ERR_NOT_FOUND");
    expect(await code(w.as(w.BC, (db) => answerRequest(db, key(), id, "Sudah dipindah")))).toBe("ERR_FORBIDDEN");
    const done = key();
    await w.as(w.FO, (db) => answerRequest(db, done, id, "Sudah kami pindah ke Jumat."));
    await w.as(w.FO, (db) => answerRequest(db, done, id, "Sudah kami pindah ke Jumat."));
    expect(await why(w.as(CS, (db) => answerRequest(db, key(), id, "Lagi")))).toBe("ERR_VERSION_CONFLICT:done_already");
    expect((await content(who)).requests).toMatchObject([{ id, done: true, answer: "Sudah kami pindah ke Jumat." }]);
  });
  it("nobody reaches an appointment that is not hers, and a question needs words and has a limit", async () => {
    const mine = await patient(), other = await patient();
    const a = await book(other.id), who = await open(mine.id);
    for (const run of [() => confirmVisit(w.app, who, a), () => cancelVisit(w.app, who, a), () => freeTimes(w.app, who, a, dayAt(4)), () => moveVisit(w.app, who, a, `${dayAt(4)}T05:00:00Z`),
      () => askClinic(w.app, who, key(), { kind: "batal", appointment_id: a })]) expect(await code(run())).toBe("ERR_NOT_FOUND");
    expect(await why(askClinic(w.app, who, key(), { kind: "tanya" }))).toBe("ERR_INVALID_INPUT:note");
    for (let i = 0; i < 5; i++) await askClinic(w.app, who, key(), { kind: "tanya", note: `Pertanyaan ${i}` });
    expect(await why(askClinic(w.app, who, key(), { kind: "tanya", note: "Satu lagi" }))).toBe("ERR_VERSION_CONFLICT:too_many");
    expect(await why(confirmVisit(w.app, { ...who, session: "x".repeat(43) }, a))).toBe("ERR_FORBIDDEN:session");
  });
});

describe("the answers before the visit (PR-9)", () => {
  it("stand unchecked beside the intake, are read by the care team of the branch only, and become checked when the intake is sent", async () => {
    const pt = await patient();
    const who = await open(pt.id);
    expect(await why(sendAnswers(w.app, who, key(), { allergy: "Penisilin" }))).toBe("ERR_VERSION_CONFLICT:no_appointment");
    await book(pt.id);
    const k = key();
    await sendAnswers(w.app, who, k, { allergy: "Penisilin", medication: "Tidak ada" });
    await sendAnswers(w.app, who, k, { allergy: "Penisilin", medication: "Tidak ada" });
    expect((await q(`select count(*)::int c from patient_previsit_answers where patient_id = $1`, [pt.id]))[0].c).toBe(1);
    // the answer of the first press was lost and she adds an allergy: never dropped under "terkirim" (outside review 037 of 25 December)
    expect(await why(sendAnswers(w.app, who, k, { allergy: "Penisilin dan lidokain", medication: "Tidak ada" }))).toBe("ERR_VERSION_CONFLICT:sent_before");
    expect(await why(sendAnswers(w.app, who, key(), { diagnosis: "x" } as never))).toBe("ERR_INVALID_INPUT:answers");
    expect((await content(who)).answers).toMatchObject({ answers: { allergy: "Penisilin" }, checked: false });
    const v = await w.visit(pt.id, w.A.b1);
    for (const by of [w.BC, w.DOC, w.NUR]) expect(await w.as(by, (db) => previsitAnswers(db, v))).toMatchObject({ answers: { allergy: "Penisilin", medication: "Tidak ada" }, checked: false });
    for (const by of [w.FO, CS, w.MGR, w.OWN, w.FIN]) expect(await code(w.as(by, (db) => previsitAnswers(db, v)))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as({ ...w.DOC, branch: w.A.b2 }, (db) => previsitAnswers(db, v)))).toBe("ERR_NOT_FOUND");
    expect((await q(`select count(*)::int c from patient_clinical_facts where patient_id = $1`, [pt.id]).catch(() => [{ c: 0 }]))[0].c).toBe(0);
    const { intakeId } = await w.as(w.BC, (db) => openIntake(db, key(), v));
    await w.as(w.BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Kusam", facts: [{ kind: "allergy", value: "Penisilin" }] }));
    await w.as(w.BC, (db) => sendIntake(db, key(), intakeId));
    expect(await w.as(w.DOC, (db) => previsitAnswers(db, v))).toMatchObject({ checked: true });
    expect((await q(`select checked_by, visit_id from patient_previsit_answers where patient_id = $1`, [pt.id]))[0]).toEqual({ checked_by: w.BC.staffId, visit_id: v });
  });
});

describe("the page itself", () => {
  it("shows sessions left, plan, receipts and aftercare; no diagnosis, no condition", async () => {
    const pt = await patient();
    const pack = await w.packageItem("HP-PAKET", 1_000_000, [{ serviceItemId: w.facial, count: 5 }], 90);
    await w.sell(w.FO, pt.id, pack, 1_000_000);
    await w.visitWith(pt.id, w.A.b1, [w.facialV]);
    const page = await content(await open(pt.id));
    expect(page.packages).toMatchObject([{ name: "Paket HP-PAKET", left: 5 }]);
    expect(page.plan).toMatchObject([{ name: "Facial Paket", stage: 1, qty: 1, done: 0 }]);
    expect(page.receipts).toHaveLength(1);
    expect(page.receipts[0]).toMatchObject({ total: 1_000_000, void: false });
    expect(JSON.stringify(page)).not.toMatch(/Kondisi uji|diagnos/i);
  });
  it("shows the newest home routine of the clinic, without ids, in the order of the sheet; none written, none shown", async () => {
    const pt = await patient();
    const who = await open(pt.id);
    expect((await content(who)).routine).toEqual([]);
    await w.visit(pt.id, w.A.b1);
    const line = (name: string, more: object) => ({ id: key(), name, medicine: false, morning: true, evening: false, use: "Oles tipis.", every: "daily", ...more });
    await w.as(w.BC, (db) => saveRoutine(db, key(), pt.id, 0, [line("Sabun Uji", {})]));
    await w.as(w.BC, (db) => saveRoutine(db, key(), pt.id, 1, [line("Sabun Uji", { evening: true }), line("Serum Uji", { morning: false, evening: true, every: "twice_week", stop_days: 5 })]));
    const { routine } = await content(who);
    expect(routine).toEqual([{ name: "Sabun Uji", morning: true, evening: true, use: "Oles tipis.", every: "daily" }, { name: "Serum Uji", morning: false, evening: true, use: "Oles tipis.", every: "twice_week", stop_days: 5 }]);
    expect((await content(await open((await patient()).id))).routine).toEqual([]);
  });
  it("after an online booking: one link for the patient, opened by its ticket, never for another booking or clinic", async () => {
    const env = { owner: w.owner, app: w.app, worker: w.worker, victimSecret: () => {}, actor: { tenantId: w.B.tenantId, branchId: w.B.b1 }, victim: { tenantId: w.B.tenantId, branchId: w.B.b1 } } as never as IsolationEnv;
    const s = await ensureBookableSeed(env, w.B.tenantId, w.B.b1);
    const free = await getPublicBookingSlots(w.app, { slug: s.slug, treatmentSlug: s.treatmentSlug, branchSlug: s.branchSlug, date: s.slotDate });
    if (free.state !== "open") throw new Error(free.state);
    const intentToken = `hp-${key()}`, commandKey = `pubbook:${key()}`;
    await requestPublicBookingOtp(w.app, { slug: s.slug, treatmentSlug: s.treatmentSlug, branchSlug: s.branchSlug, slotStartIso: free.slots[0].startsAt, sourceTag: "situs", phoneE164: "+628111000771", patientName: "Baru Sintetis", birthDate: "1991-02-03",
      sex: "female", otpCode: "123456", intentToken, clientIp: "10.0.8.1", promoWish: false }, { ...process.env, DEPLOY_ENV: "local" });
    process.env.BOOKING_HOST = "booking.localhost:3000";
    const p = { slug: s.slug, intentToken, commandKey };
    expect(await pageFromBooking(w.app, p)).toBeNull(); // not booked yet
    expect((await verifyPublicBookingOtpAndBook(w.app, { slug: s.slug, intentToken, otpCode: "123456", commandKey })).state).toMatch(/held|confirmed/);
    expect(await pageFromBooking(w.app, { ...p, intentToken: "lain" })).toBeNull();
    expect(await pageFromBooking(w.app, { ...p, slug: "klinik-lain-sintetis" })).toBeNull();
    const url = await pageFromBooking(w.app, p);
    expect(url).toMatch(/^https?:\/\/booking\.localhost:3000\/aftercare\/[A-Za-z0-9_-]{43}#kode=\d{6}$/);
    expect(await pageFromBooking(w.app, p)).toBeNull();
    const [token, ticket] = url!.split("/aftercare/")[1].split("#kode=");
    const r = await verifyAftercareOtp(w.app, token, ticket);
    if (!r.ok) throw new Error(r.reason);
    expect(await content({ token, session: r.sessionToken })).toMatchObject({ name: "Baru Sintetis", appointments: [{ timezone: "Asia/Jakarta" }] });
    // S-patient-1, 2: the clinic she knows (name, colour and address of its published site), of this clinic only and only while the site is published
    const look = async () => { const x = await aftercarePage(w.app, token, null); return "clinic_name" in x ? [x.clinic_name, x.accent, x.site_slug] : [x.state]; };
    await q(`update public_sites set accent_hex = '#7A1F3D' where tenant_id = $1`, [w.B.tenantId]);
    const brand = (await q(`select brand_name from public_sites where tenant_id = $1`, [w.B.tenantId]))[0].brand_name;
    expect(await look()).toEqual([brand, "#7A1F3D", s.slug]);
    const mine = await aftercarePage(w.app, tokenOf(await make((await patient()).id)), null);
    expect(mine).toMatchObject({ site_slug: null });
    expect(JSON.stringify(mine)).not.toContain(brand);
    await q(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [w.B.tenantId]);
    const closed = await look();
    expect(closed[1]).not.toBe("#7A1F3D");
    expect(closed).not.toContain(s.slug);
    await q(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [w.B.tenantId]);
  });
});

describe("the address the page writes to", () => {
  it("opens one session per link, and a command works with the session of its own link only", async () => {
    const env = { DEPLOY_ENV: "local", BOOKING_HOST: "booking.localhost:3000" };
    const post = (body: Record<string, unknown>, cookies: Record<string, string> = {}) => handleAftercarePost(new NextRequest("http://booking.localhost:3000/api/v1/public/aftercare", {
      method: "POST", body: JSON.stringify(body),
      headers: { host: env.BOOKING_HOST, origin: "http://booking.localhost:3000", "sec-fetch-site": "same-origin", "content-type": "application/json", cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ") },
    }), w.app, { env });
    const [one, two] = [await patient("Pasien Satu"), await patient("Pasien Dua")];
    const [l1, l2] = [await make(one.id), await make(two.id)], [t1, t2] = [tokenOf(l1), tokenOf(l2)];
    const id = await book(one.id, { days: 4 });
    expect((await (await post({ action: "verify", token: t1, code: l2.code })).json()).step).not.toBe("done");
    const [c1, c2] = [(await post({ action: "verify", token: t1, code: l1.code })).cookies.getAll()[0], (await post({ action: "verify", token: t2, code: l2.code })).cookies.getAll()[0]];
    expect(c1.name).not.toBe(c2.name);
    expect(c1).toMatchObject({ httpOnly: true, sameSite: "lax" });
    const confirm = { action: "confirm", token: t1, appointment: id };
    expect((await (await post(confirm)).json()).ok).toBe(false); // no session
    expect((await (await post(confirm, { [c1.name]: c2.value })).json()).ok).toBe(false); // the session of another link
    expect((await (await post({ ...confirm, token: t2 }, { [c2.name]: c2.value })).json()).ok).toBe(false); // somebody else's appointment
    expect((await apt(id)).state).toBe("booked");
    expect((await (await post(confirm, { [c1.name]: c1.value })).json()).ok).toBe(true);
    expect((await apt(id)).state).toBe("confirmed");
    expect((await post({ action: "delete", token: t1 }, { [c1.name]: c1.value })).status).toBe(400);
  });
});

describe("Bayar DP from the page (0650)", () => {
  const RING: KekRing = { current: 1, keys: new Map([[1, Buffer.alloc(32, 9)]]) };
  const held = async (who: { id: string }) => book(who.id, { st: "held" });
  const mine = async (who: { token: string; session: string }) => payments(w.app, who);
  const money = async () => (await q(`select (select count(*) from booking_deposits)::int d, (select count(*) from receipts)::int r, (select count(*) from payments)::int p`))[0];
  const charge = async (id: string) => (await q(`select * from deposit_charges where id = $1`, [id]))[0];
  const send = async (c: Record<string, unknown>, o: { state?: string; amount?: number; event?: string; bad?: boolean } = {}) => {
    const raw = JSON.stringify({ event_id: o.event ?? `uji_${key()}`, order_ref: c.order_ref, state: o.state ?? "paid", amount: o.amount ?? Number(c.amount), provider: c.provider, provider_account: c.provider_account, environment: c.environment });
    const secret = mockSecret(w.A.tenantId, String(c.provider_account), 1)!;
    return receiveMockWebhook(w.app, raw, o.bad ? sign(Buffer.alloc(32, 1), raw) : sign(secret, raw));
  };
  beforeAll(async () => { setKekRingForTests(RING); process.env.DEPLOY_ENV = "local"; });
  afterAll(() => setKekRingForTests(undefined));

  it("without a payment port nothing can be paid here; with it the held booking shows its DP, and pressing twice opens one payment", async () => {
    const pt = await patient(), who = await open(pt.id), id = await held(pt);
    expect(await mine(who)).toEqual([]);
    expect(await why(payDeposit(w.app, who, id))).toBe("ERR_VERSION_CONFLICT:pay_off");
    await w.as(w.OWN, (db) => enableMockPort(db));
    expect(await mine(who)).toMatchObject([{ appointment_id: id, due: 100_000, charge: null }]);
    const c = await payDeposit(w.app, who, id);
    expect(await payDeposit(w.app, who, id)).toBe(c);
    expect(await mine(who)).toMatchObject([{ charge: { id: c, amount: 100_000, state: "pending", flag: null } }]);
    expect(await charge(c)).toMatchObject({ is_simulated: true, channel: "qris", state: "pending" });
  });

  it("paid: the time is booked and it is never money; the same answer again changes nothing", async () => {
    const pt = await patient(), who = await open(pt.id), id = await held(pt), before = await money();
    const c = await payDeposit(w.app, who, id);
    expect(await practicePaid(w.app, who, c)).toBe("applied");
    expect(await apt(id)).toMatchObject({ state: "booked", by: null });
    expect(await practicePaid(w.app, who, c)).toBe("duplicate");
    expect((await send(await charge(c))).outcome).toBe("duplicate"); // another event about the same payment
    expect(await money()).toEqual(before);
    expect((await mine(who))[0]).toMatchObject({ due: null, charge: { state: "paid", flag: null } });
    expect((await q(`select count(*)::int n from domain_events where type = 'AppointmentBooked' and aggregate_id = $1`, [id]))[0].n).toBe(1);
    expect((await w.as(w.FO, (db) => pageDeposits(db))).find((x) => x.id === c)).toMatchObject({ patient: { id: pt.id, name: "Pasien Halaman" }, amount: 100_000, flag: null, simulated: true });
    const aud = await w.person(w.A, "auditor"); // the auditor reads without a name
    expect((await w.as(aud, (db) => pageDeposits(db))).find((x) => x.id === c)?.patient).toMatchObject({ name: null, mrn: expect.stringMatching(/^\*\*\*/) });
    expect(await why(payDeposit(w.app, who, id))).toBe("ERR_VERSION_CONFLICT:not_scheduled");
  });

  it("a forged signature, another amount and a failed payment book nothing", async () => {
    const pt = await patient(), who = await open(pt.id), id = await held(pt), c = await charge(await payDeposit(w.app, who, id));
    expect(await send(c, { bad: true })).toEqual({ status: 401, outcome: "rejected_signature" });
    expect((await send(c, { amount: 1 })).outcome).toBe("rejected_amount");
    expect((await apt(id)).state).toBe("held");
    expect((await send(c, { state: "failed" })).outcome).toBe("applied");
    expect((await apt(id)).state).toBe("held");
    const again = await payDeposit(w.app, who, id); // she may try again
    expect(again).not.toBe(c.id);
    expect(await practicePaid(w.app, who, again)).toBe("applied");
  });

  it("paid after the time was let go, or after the desk took the DP: flagged for the desk, the appointment stays as it is", async () => {
    const pt = await patient(), who = await open(pt.id), late = await held(pt), c = await payDeposit(w.app, who, late);
    await guardOff("appointments", () => q(`update appointments set hold_until = now() - interval '1 minute' where id = $1`, [late]));
    expect(await practicePaid(w.app, who, c)).toBe("flagged");
    expect((await apt(late)).state).toBe("held");
    expect((await mine(who)).find((x) => x.appointment_id === late)?.charge?.flag).toBe("paid_after_expiry");
    expect(await why(payDeposit(w.app, who, late))).toBe("ERR_VERSION_CONFLICT:hold_expired");
    const other = await patient(), o = await open(other.id), id = await held(other), oc = await payDeposit(w.app, o, id);
    await w.as(w.FO, (db) => receiveDeposit(db, key(), id, { method: "transfer", details: { bank: "BCA", reference: "TRF123456" } } as never));
    expect(await practicePaid(w.app, o, oc)).toBe("flagged");
    expect((await q(`select count(*)::int n from booking_deposits where appointment_id = $1`, [id]))[0].n).toBe(1);
    const desk = await w.as(w.FO, (db) => pageDeposits(db));
    expect(desk.slice(0, 2).map((x) => x.flag).sort()).toEqual(["paid_after_cash", "paid_after_expiry"]);
    // the desk took the DP and the appointment has ended since: still money twice, not a payment after the hold
    const third = await patient(), t = await open(third.id), gone = await held(third), tc = await payDeposit(w.app, t, gone);
    await w.as(w.FO, (db) => receiveDeposit(db, key(), gone, { method: "transfer", details: { bank: "BCA", reference: "TRF123457" } } as never));
    await guardOff("appointments", () => q(`update appointments set state = 'no_show', state_changed_by = $2, state_changed_at = now() where id = $1`, [gone, w.FO.staffId]));
    expect(await practicePaid(w.app, t, tc)).toBe("flagged");
    expect((await charge(tc)).review_flag).toBe("paid_after_cash");
  });

  it("the clinic changes its payment port: the open charge of the old one is closed and she pays with the new one", async () => {
    const pt = await patient(), who = await open(pt.id), id = await held(pt), old = await payDeposit(w.app, who, id);
    await guardOff("payment_port_configs", () => q(`update payment_port_configs set active = false where tenant_id = $1`, [w.A.tenantId])).catch(() => q(`update payment_port_configs set active = false where tenant_id = $1`, [w.A.tenantId]));
    await w.as(w.OWN, (db) => enableMockPort(db));
    expect(await mine(who)).toMatchObject([{ due: 100_000, charge: null }]);
    const now = await payDeposit(w.app, who, id);
    expect(now).not.toBe(old);
    expect((await charge(old)).state).toBe("expired");
    expect(await practicePaid(w.app, who, now)).toBe("applied");
    expect((await apt(id)).state).toBe("booked");
  });

  it("the desk list: another branch and another clinic see nothing of it, a doctor and Central CS are refused", async () => {
    expect((await w.as(w.FO, (db) => pageDeposits(db))).length).toBeGreaterThan(0);
    const there = await w.person(w.A, "fo_cashier", w.A.b2), B = await w.person(w.B, "owner");
    expect(await w.as(there, (db) => pageDeposits(db))).toEqual([]);
    expect(await w.as(B, (db) => pageDeposits(db))).toEqual([]);
    for (const p of [w.DOC, CS]) expect(await why(w.as(p, (db) => pageDeposits(db))), p.role).toMatch(/^ERR_FORBIDDEN/);
  });

  it("only the patient's own booking behind her own session; never in production; the row refuses real money, deletion and a second payment", async () => {
    const pt = await patient(), who = await open(pt.id), id = await held(pt), c = await payDeposit(w.app, who, id);
    const other = await open((await patient("Pasien Lain")).id);
    expect(await why(payDeposit(w.app, other, id))).toBe("ERR_NOT_FOUND:appointment not found");
    expect(await why(practicePaid(w.app, other, c))).toBe("ERR_NOT_FOUND:charge not found");
    expect(await mine(other)).toEqual([]);
    expect(await why(payDeposit(w.app, { ...who, session: other.session }, id))).toBe("ERR_FORBIDDEN:session");
    const foreign = await open(await w.patient(w.B, w.B.b1, "Pasien Klinik Lain"), w.BMGR);
    expect(await why(payDeposit(w.app, foreign, id))).toBe("ERR_NOT_FOUND:appointment not found");
    expect(await why(practicePaid(w.app, foreign, c))).toBe("ERR_NOT_FOUND:charge not found");
    expect(await mine(foreign)).toEqual([]);
    expect(await why(payDeposit(w.app, { ...who, session: foreign.session }, id))).toBe("ERR_FORBIDDEN:session");
    expect((await charge(c)).state).toBe("pending");
    process.env.DEPLOY_ENV = "production";
    try {
      expect(await why(practicePaid(w.app, who, c))).not.toBe("ok");
      expect((await send(await charge(c))).status).toBe(404);
    } finally { process.env.DEPLOY_ENV = "local"; }
    expect((await apt(id)).state).toBe("held");
    const raw = (sql: string) => q(sql, [c]).then(() => "ok", (e) => e.code);
    expect(await raw(`delete from deposit_charges where id = $1`)).toBe("42501");
    expect(await raw(`update deposit_charges set amount = 1 where id = $1`)).toBe("42501");
    expect(await raw(`insert into deposit_charges (tenant_id, branch_id, appointment_id, config_id, provider, provider_account, environment, channel, amount, order_ref, expires_at, is_simulated)
      select tenant_id, branch_id, appointment_id, config_id, provider, provider_account, environment, channel, amount, 'ABCDEF01-' || repeat('a', 32), expires_at, false from deposit_charges where id = $1`)).toBe("23514");
    for (const p of [CS, w.DOC]) expect(await w.as(p, (db) => db.query(`select 1 from deposit_charges`)).then((r) => r.rowCount, (e) => e.code), p.role).toBe("42501");
  });
});
