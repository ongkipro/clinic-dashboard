"use server";
// Jadwal actions (UX-5, PR-83, T-045): find a patient (FO/CS, POST only, minimal projection), Buat Janji,
// load slots for Ubah Jadwal / Buat Janji (with the performer, and the next free dates when a day is full), the row
// actions and the Daftar Tunggu (PR-81, T-099): add, remove, record an offer's outcome. Each refuses a form rendered in
// another context first (HYG-009 B2-1); the database decides authority and validation. Every write carries the form's
// per-mount idempotency key. Buat Janji ends on the new appointment's page (/jadwal/[id]) and so do the forms of that page (`page`=1),
// so a reload is a read and never books or changes twice. Batalkan and Ubah Jadwal post the DP result they showed (`shown`): a request
// without one, or with another result than the one that happens, is refused.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { known } from "../kasir/retry";
import { CommandError } from "../../../lib/command";
import { keep, str, UUID } from "../../../lib/form";
import { BRANCH_CLOSED, CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { NOT_READ, unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { refundDepositForClinic } from "../../../modules/cashier/deposits/deposits";
import { chooseDeposit } from "../../../modules/cashier/deposits/outcomes";
import { findMatches, type Match } from "../../../modules/patients/patients";
import {
  appointmentDetail, calendar, cancelAppointmentShown, cancelByClinicShown, confirmAttendance, DEPOSIT_RESULTS, markNoShow, noteUnanswered, permitsExpired, permitsNotValid, rescheduleByClinic, rescheduleShown,
} from "../../../modules/scheduling/appointments/appointments";
import { book, type BookingChannel, noneWhy, slots } from "../../../modules/scheduling/booking/booking";
import { bookTogether, cancelTogether, companions, lastWith, type LastWith, MOST, moveTogether, together } from "../../../modules/scheduling/together/together";
import { bookCourse, courseSources, proposeCourse, type Source } from "../../../modules/scheduling/course/course";
import { MOST_SESSIONS } from "../../../modules/scheduling/course/pick";
import { addFriend, friendTimes } from "../../../modules/scheduling/friends/friends";
import { aboutPatients } from "../../../modules/patients/contact/contact";
import type { Wish } from "../../../modules/patients/contact/words";
import { addToWaitlist, recordOfferOutcome, removeFromWaitlist, setWishes, takeOffer, type Wishes } from "../../../modules/scheduling/waitlist/waitlist";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { DP_DRAWER_SHORT } from "../kasir/labels";
import { CHANNEL, dateLabel, localDate, time, ZONE } from "./labels";
import { parseAffectedFrom } from "./janji-text";
import { noneText } from "./none-why";

// `fields`: the message of each input that must be filled first (input name -> message).
export type JadwalState = { error?: string; ok?: string; values?: Record<string, string>; fields?: Record<string, string>; n?: number };
export type FindState = { error?: string; matches?: Match[]; more?: boolean; q?: string; n?: number };
// `permit`: the performer's permit is past its end on that date, or does not hold for another reason (a warning; the slot stays bookable).
// `free`: everybody who can do it then, the one with the fewest appointments that day first (FF-1).
export type SlotPerson = { id: string; name: string; permit: "expired" | "not_valid" | null };
export type Slot = { start: string; label: string; free: SlotPerson[] };
export type SlotState = { error?: string; slots?: Slot[]; date?: string; asked?: string; next?: { date: string; label: string }[]; why?: ReturnType<typeof noneText>; n?: number };

// Several services in one visit (FF-3): a start with each part in its order; `free` as in Slot. `days`: the services need days between them.
export type FitPart = { i: number; start: string; label: string; free: SlotPerson[] };
export type FitSlot = { start: string; label: string; end: string; parts: FitPart[] };
export type FitState = { error?: string; fits?: FitSlot[]; asked?: string; days?: number; next?: { date: string; label: string }[]; n?: number };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengubah janji. Minta front office atau manajer cabang.",
  ERR_NOT_FOUND: "Janji, pasien atau layanan tidak ditemukan. Muat ulang halaman.",
  branch_closed: BRANCH_CLOSED,
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  slot_taken: "Slot itu baru saja terisi. Pilih slot lain.",
  service_gone: "Layanan ini tidak lagi ditawarkan di cabang ini. Batalkan janji ini, lalu buat janji baru untuk layanan lain.",
  patient_overlap: "Pasien sudah punya janji di jam yang sama.",
  before_no_show_time: "Belum bisa ditandai tidak datang: tunggu sampai lewat jam janji.",
  not_scheduled: "Janji ini sudah dipindah, dibatalkan, atau dicatat datang di layar lain. Muat ulang halaman.",
  not_booked: "Janji ini sudah dikonfirmasi atau tidak terjadwal.",
  call_noted: "Panggilan ini baru saja dicatat di layar lain. Lihat jumlah terbarunya di baris ini.",
  call_too_late: "Jam janji ini sudah lewat.",
  reason: "Tulis alasan pembatalan (minimal 3 huruf).",
  start: "Jam ini tidak bisa dipilih. Pilih jam lain.",
  services: "Pilih dua sampai empat layanan untuk satu kedatangan.",
  one_day: "Semua layanan harus di hari yang sama. Pilih jamnya lagi.",
  pair_order: "Urutan layanan ini tidak boleh dalam satu hari. Pilih jamnya lagi, atau buat janji di hari lain.",
  not_together: "Janji-janji ini sudah tidak satu kedatangan. Muat ulang halaman.",
  // friends (0560)
  friends_full: "Paling banyak empat orang datang bersama.",
  same_patient: "Pasien ini sudah ada di janji bersama ini. Pilih pasien lain.",
  // a course (0560)
  course_rest: "Sisa sesinya baru saja berkurang, jadi belum ada yang disimpan. Muat ulang halaman untuk melihat sisanya.",
  sessions: "Pilih paling sedikit satu sesi.",
  one_a_day: "Dua sesi ada di hari yang sama. Pilih tanggal lain untuk salah satunya.",
  package_ends: "Ada sesi setelah paketnya berakhir. Majukan tanggalnya, atau kurangi jumlah sesi.",
  "nothing to schedule": "Sesi paket atau rencana ini sudah habis. Muat ulang halaman.",
  same_slot: "Jadwalnya sama dengan yang sekarang.",
  channel: "Pilih lewat apa janji dibuat.",
  // 0280: the ticked requests for a control visit are settled with the booking, or nothing is booked
  control_closed: "Permintaan kontrol itu baru saja diselesaikan orang lain, jadi janji ini belum dibuat. Periksa dulu janji pasien, lalu simpan lagi bila masih perlu.",
  "request not found": "Permintaan kontrol itu bukan milik pasien ini di cabang ini, jadi janji belum dibuat. Hilangkan centangnya, lalu simpan lagi.",
  deposit_result_changed: "Hasil DP berubah sejak halaman ini dibuka. Baca hasil DP terbaru di halaman ini, lalu ulangi bila sudah sesuai.",
  // waitlist (0114)
  already_waiting: "Pasien ini sudah ada di daftar tunggu layanan ini.",
  wishes: "Pilih hari dan waktu dari daftar.",
  waitlist_closed: "Pasien ini sudah tidak menunggu di daftar. Muat ulang halaman.",
  not_offered: "Slot ini sudah tidak ditawarkan ke pasien. Muat ulang halaman.",
  offer_changed: "Slot yang ditawarkan sudah berganti. Muat ulang halaman.",
  booked_appointment: "Buat janji untuk layanan ini di cabang ini dulu, lalu catat setuju.",
  // HYG-AUDIT-22 clinic-caused cancel (BILL-13)
  cause: "Pilih siapa yang membatalkan: pasien atau klinik.",
  clinic_cause: "Pembatalan karena kendala klinik hanya oleh manajer cabang atau Owner. Pilih Permintaan pasien, atau minta manajer.",
  refund: "Pilih cara mengembalikan DP dan tulis alasannya.",
  // 0249: a DP goes back the way it came
  paid_from_balance: "DP ini dibayar dari saldo. Pilih Masuk saldo pasien.",
  opening_to_balance: "DP dari data awal masuk ke saldo dulu. Pilih Masuk saldo pasien.",
  correction_pending: "Koreksi metode pembayaran ini belum diputuskan. Tunggu keputusannya di Persetujuan, lalu kembalikan uangnya.",
  not_paid_in_cash: "DP ini tidak dibayar tunai. Pilih Transfer.",
  drawer_short: DP_DRAWER_SHORT,
  not_paid_by_card: "DP ini tidak dibayar dengan EDC. Pilih Tunai atau Transfer.",
  deposit_decided: "DP ini sudah diputuskan (dipakai, dipindah, hangus, atau dikembalikan). Muat ulang halaman.",
  "deposit not found": "DP tidak ditemukan di cabang ini. Muat ulang halaman.",
  method_disabled: "Metode ini dimatikan di Pengaturan › Uang & Kasir.",
  // 0262: the patient was treated on another visit that day
  visited_here: "Pasien ini dilayani di cabang ini pada hari yang sama, jadi DP tidak hangus. Buka janjinya, lalu pilih Gabungkan bila layanannya dikerjakan, atau Datang, Layanan Tidak Dilakukan.",
  patient_is_here: "Pasien ini datang ke cabang ini pada hari janjinya, jadi janjinya bukan tidak datang. Buka janjinya, lalu pilih Gabungkan.",
  visited_elsewhere: "Pasien ini dilayani di cabang lain pada hari yang sama. Minta manajer cabang yang memutuskan.",
  move_reason: "Tulis alasan klinik mengubah jadwal (minimal 3 huruf).",
};
const done = <S extends { n?: number }>(prev: S, s: S): S => ({ ...s, n: (prev.n ?? 0) + 1 });
// A refusal before the database call keeps n, so the form keeps its key: unused, or the one to keep after an unknown outcome (HYG-AUDIT-95). Only a malformed key rotates.
const stay = <S extends { n?: number }>(prev: S, s: S): S => ({ ...s, n: prev.n ?? 0 });
const NO_HOURS = "Jam kosong belum bisa dimuat. Coba lagi.";
// `say`: what an unknown failure says; a reading stored nothing, so it does not speak of a change.
const message = (e: unknown, say?: string) => {
  // Production before the vendor go-live gate is clear (ARCH-10): a known refusal, not an unknown failure.
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("jadwal", e, say);
};

async function ctxOr<S extends { n?: number; error?: string }>(prev: S, f: FormData) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { stop: stay(prev, { error: COPY.ERR_FORBIDDEN } as S) };
  if (staleContext(f, rc.active.context)) return { stop: stay(prev, { error: STALE_CONTEXT } as S) };
  return { ctx: rc.active.context };
}

async function write(prev: JadwalState, f: FormData, work: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0], key: string) => Promise<unknown>, ok: string, path = "/jadwal"): Promise<JadwalState> {
  const c = await ctxOr(prev, f);
  if ("stop" in c) return c.stop!;
  const key = str(f, "key");
  if (!UUID.test(key)) return done(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  try {
    await withTenantContext(await appPool(), c.ctx, (db) => work(db, key));
  } catch (e) {
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-22, the kasir pattern).
    if (!known(e)) return { error: message(e), values: keep(f), n: prev.n ?? 0 };
    return done(prev, { error: message(e), values: keep(f) });
  }
  revalidatePath(path);
  return done(prev, { ok });
}

// Cari pasien (FO and Central CS): the query is in the POST body only, never in a URL or a log.
export async function findPatientAction(prev: FindState, f: FormData): Promise<FindState> {
  const c = await ctxOr(prev, f);
  if ("stop" in c) return c.stop!;
  const q = str(f, "q");
  if (q.length < 2) return done(prev, { error: "Tulis minimal 2 huruf atau angka.", q: "" });
  const kind = /^RM-?\d+$/i.test(q) ? "mrn" : /^[+0-9][0-9 ()-]{6,}$/.test(q) ? "phone" : "name";
  try {
    const m = await withTenantContext(await appPool(), c.ctx, (db) =>
      findMatches(db, kind === "mrn" ? { mrn: q.replace(/^RM(?!-)/i, "RM-") } : kind === "phone" ? { phone: q } : { name: q }));
    return done(prev, { matches: m.slice(0, 20), more: m.length > 20, q: "" });
  } catch (e) {
    return done(prev, { error: message(e, NOT_READ), q: "" });
  }
}

// Janji baru: one message per missing input, all at once.
const missing = (f: FormData) => {
  const e: Record<string, string> = {};
  if (!UUID.test(str(f, "patient"))) e.patient = "Pilih pasien.";
  if (!UUID.test(str(f, "version"))) e.version = "Pilih layanan.";
  if (!str(f, "start") || Number.isNaN(chosen(f).at.getTime())) e.start = "Pilih jam.";
  if (!Object.hasOwn(CHANNEL, str(f, "channel"))) e.channel = COPY.channel;
  return e;
};
// The DP result the form showed; none posted is a refusal, never a change without it.
const shownResult = (f: FormData) => DEPOSIT_RESULTS.find((x) => x === str(f, "shown"));
// The answer of a change made on the appointment's own page: back to that page (or the new appointment's) with what happened. A refusal
// because the DP result changed re-renders the page, so the form shows the result that now applies.
function finish(f: FormData, s: JadwalState, to: string, what: string): JadwalState {
  if (s.error === COPY.deposit_result_changed) revalidatePath(`/jadwal/${str(f, "id")}`);
  if (s.ok && str(f, "page") === "1") redirect(`/jadwal/${to}?hasil=${what}${parseAffectedFrom(str(f, "asal")) ? `&asal=${encodeURIComponent(str(f, "asal"))}` : ""}`);
  if (s.ok && str(f, "page") === "online") redirect(`/jadwal/online?${new URLSearchParams({ ...(UUID.test(str(f, "cabang")) ? { cabang: str(f, "cabang") } : {}), hasil: what })}`);
  if (s.ok && str(f, "page") === "besok") redirect(`/jadwal/daftar?${new URLSearchParams({ ...(UUID.test(str(f, "cabang")) ? { cabang: str(f, "cabang") } : {}), hari: "besok", ...(DATE.test(str(f, "dari")) ? { dari: str(f, "dari") } : {}), hasil: what })}`);
  return s;
}

const zoneOf = (f: FormData) => (Object.hasOwn(ZONE, str(f, "tz")) ? str(f, "tz") : "Asia/Jakarta");
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
async function permits(db: Parameters<typeof permitsExpired>[0], branch: string, date: string, any: boolean) {
  const expired = new Set(any ? await permitsExpired(db, branch, date) : []);
  const invalid = new Set(any ? await permitsNotValid(db, branch, date) : []);
  return (id: string) => expired.has(id) ? "expired" as const : invalid.has(id) ? "not_valid" as const : null;
}
// Valid slots of a service (Buat Janji) or of an appointment's service (Ubah Jadwal) on a date, each with everybody who is free; the radio value
// carries "start|staff" so the save books the performer the form showed (never a re-pick). A full day offers the next three dates that
// have a free slot within seven days (19:63 "tampilkan 3 slot alternatif").
export async function slotsAction(prev: SlotState, f: FormData): Promise<SlotState> {
  const c = await ctxOr(prev, f);
  if ("stop" in c) return c.stop!;
  const branch = str(f, "branch"), version = str(f, "version"), date = str(f, "date"), staff = str(f, "staff"), moving = str(f, "moving");
  if (!UUID.test(branch) || !UUID.test(version) || !DATE.test(date) || (staff && !UUID.test(staff)) || (moving && !UUID.test(moving))) return stay(prev, { error: "Pilih layanan dan tanggal." });
  const asked = [version, staff, date].join("|");
  const tz = zoneOf(f);
  const clock = new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
  const dayFmt = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  try {
    return await withTenantContext(await appPool(), c.ctx, async (db) => {
      const ask = (d: string) => slots(db, { branchId: branch, versionId: version, date: d, staffId: staff || null, moving: moving || undefined });
      const s = await ask(date);
      // performer names from the branch's calendar reader (the same projection the filter chips use); a slot whose performer is unnamed still shows
      const names = new Map<string, string>();
      if (s.length > 0) {
        // under a savepoint: a refused or failed name read only leaves the names out, never the slots
        await db.query("savepoint jadwal_names");
        try {
          for (const p of (await calendar(db, branch, date, date)).performers) names.set(p.id, p.name);
          await db.query("release savepoint jadwal_names");
        } catch {
          await db.query("rollback to savepoint jadwal_names");
        }
      }
      let why: ReturnType<typeof noneText> = null;
      if (s.length === 0) {
        await db.query("savepoint jadwal_none_why");
        try {
          const w = await noneWhy(db, { branchId: branch, versionId: version, date, staffId: staff || null, moving: moving || undefined });
          why = w ? noneText(w, { role: c.ctx.actingRole, branch, date, staff: Boolean(staff) }) : null;
          await db.query("release savepoint jadwal_none_why");
        } catch {
          await db.query("rollback to savepoint jadwal_none_why");
        }
      }
      const permit = await permits(db, branch, date, s.length > 0);
      const next: { date: string; label: string }[] = [];
      for (let i = 1; s.length === 0 && i <= 7 && next.length < 3; i++) {
        const d = addDays(date, i);
        if ((await ask(d)).length > 0) next.push({ date: d, label: dayFmt.format(new Date(`${d}T00:00:00Z`)) });
      }
      return done(prev, {
        date, next, asked, ...(why ? { why } : {}),
        slots: s.map((x) => ({ start: x.startsAt.toISOString(), label: clock.format(x.startsAt), free: x.free.map((id) => ({ id, name: names.get(id) ?? "", permit: permit(id) })) })),
      });
    });
  } catch (e) {
    return done(prev, { error: message(e, NO_HOURS), asked });
  }
}

// The times at which two to four services fit one after another on a date (FF-3), each part with everybody who is free. `moving`: the tied
// appointments that Ubah Jadwal moves, in the order of `wishes`: their own places are free and their order stays.
export async function fitAction(prev: FitState, f: FormData): Promise<FitState> {
  const c = await ctxOr(prev, f);
  if ("stop" in c) return c.stop!;
  const branch = str(f, "branch"), date = str(f, "date"), asked = str(f, "asked");
  const versions = f.getAll("version").map(String), staff = f.getAll("staff").map(String), moving = f.getAll("moving").map(String);
  if (!UUID.test(branch) || !DATE.test(date) || versions.length < 2 || versions.length > MOST || versions.length !== staff.length || !versions.every((x) => UUID.test(x))
    || !staff.every((x) => !x || UUID.test(x)) || !moving.every((x) => UUID.test(x))) return stay(prev, { error: "Pilih semua layanan dan tanggalnya.", asked });
  const tz = zoneOf(f);
  const wishes = versions.map((versionId, i) => ({ versionId, staffId: staff[i] || null }));
  try {
    return await withTenantContext(await appPool(), c.ctx, async (db) => {
      const ask = (from: string, to: string) => together(db, { branchId: branch, wishes, from, to, moving: moving.length ? moving : undefined, keep: moving.length > 0 });
      const p = await ask(date, date);
      const permit = await permits(db, branch, date, p.fits.length > 0);
      const later = p.fits.length === 0 && p.days === 0 ? [...new Set((await ask(addDays(date, 1), addDays(date, 7))).fits.map((x) => localDate(x.startsAt, tz)))].slice(0, 3) : [];
      return done(prev, {
        asked, days: p.days, next: later.map((d) => ({ date: d, label: dateLabel(d) })),
        fits: p.fits.map((x) => ({ start: x.startsAt.toISOString(), label: time(x.startsAt, tz), end: time(x.endsAt, tz),
          parts: x.parts.map((q) => ({ i: q.i, start: q.startsAt.toISOString(), label: time(q.startsAt, tz), free: q.staff.map((id) => ({ id, name: p.staff[id] ?? "", permit: permit(id) })) })) })),
      });
    });
  } catch (e) {
    return done(prev, { error: message(e, NO_HOURS), asked });
  }
}

// Jadwalkan Rangkaian (FF-8): a proposal for every session. `row`: "version|gap|staff|day|appointment", day only when somebody chose it, appointment only
// when the course is moved; `source` "kind|id|item" when it is booked: service, end of the package and the patient's own appointments come from the database.
export type CourseRow = { target: string; day: string | null; at: string | null; starts: Slot[]; why?: "none" | "ends" | "far"; other: boolean };
export type CourseState = { error?: string; asked?: string; rows?: CourseRow[]; n?: number };
export async function courseAction(prev: CourseState, f: FormData): Promise<CourseState> {
  const c = await ctxOr(prev, f);
  if ("stop" in c) return c.stop!;
  const branch = str(f, "branch"), patient = str(f, "patient"), first = str(f, "first"), asked = str(f, "asked"), [kind, id, item] = str(f, "source").split("|");
  const rows = f.getAll("row").map((x) => String(x).split("|"));
  const hour = /^([01]\d|2[0-3]):[0-5]\d$/.exec(str(f, "hour")) ? Number(str(f, "hour").slice(0, 2)) * 60 + Number(str(f, "hour").slice(3)) : null;
  const weekday = /^[0-6]$/.test(str(f, "weekday")) ? Number(str(f, "weekday")) : null;
  const moving = rows.map((x) => x[4]).filter(Boolean);
  if (![branch, patient].every((x) => UUID.test(x)) || !DATE.test(first) || rows.length < 1 || rows.length > MOST_SESSIONS
    || !rows.every(([v, gap, staff, on, own]) => (!v || UUID.test(v)) && /^\d{1,3}$/.test(gap ?? "") && (!staff || UUID.test(staff)) && (!on || DATE.test(on)) && (!own || UUID.test(own)))) return stay(prev, { error: "Isi jumlah sesi, jarak dan tanggalnya dulu.", asked });
  const tz = zoneOf(f);
  try {
    return await withTenantContext(await appPool(), c.ctx, async (db) => {
      const own = await courseSources(db, branch, patient);
      const src = moving.length ? null : own.sources.find((x) => x.kind === kind && x.id === id && x.itemId === item);
      if (!moving.length && !src?.versionId) return done(prev, { error: COPY["nothing to schedule"], asked });
      const found = await proposeCourse(db, {
        branchId: branch, tz, today: own.today, first, want: { hour, weekday }, until: src?.lastDay, busy: own.busy, moving: moving.length ? moving : undefined,
        sessions: rows.map(([v, gap, staff, on]) => ({ versionId: src?.versionId ?? v, gap: Number(gap), staffId: staff || null, on: on || undefined })),
      });
      const out: CourseRow[] = [];
      for (const x of found) {
        const permit = await permits(db, branch, x.day ?? first, x.day !== null);
        out.push({ target: x.target, day: x.day, at: x.at, why: x.why, other: x.other,
          starts: x.starts.map((q) => ({ start: q.at, label: time(new Date(q.at), tz), free: q.staff.map((p) => ({ id: p, name: x.staff[p] ?? "", permit: permit(p) })) })) });
      }
      return done(prev, { asked, rows: out });
    });
  } catch (e) {
    return done(prev, { error: message(e, NO_HOURS), asked });
  }
}
export async function courseBookAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const branch = str(f, "branch"), patient = str(f, "patient"), [kind, id, item] = str(f, "source").split("|"), list = parts(f);
  if (![branch, patient, id, item].every((x) => UUID.test(x ?? "")) || (kind !== "package" && kind !== "plan")) return stay(prev, { error: COPY["nothing to schedule"] });
  if (list.length === 0) return stay(prev, { error: "Belum ada janji yang bisa disimpan.", fields: { start: "Belum ada sesi yang dapat jam." }, values: keep(f) });
  if (!Object.hasOwn(CHANNEL, str(f, "channel"))) return stay(prev, { error: "Janji belum lengkap.", fields: { channel: COPY.channel }, values: keep(f) });
  let to = "";
  const s = await write(prev, f, async (db, key) => {
    to = (await bookCourse(db, key, { branchId: branch, patientId: patient, kind: kind as Source["kind"], sourceId: id, itemId: item, items: list.map(({ startsAt, staffId }) => ({ startsAt, staffId })),
      channel: str(f, "channel") as BookingChannel })).appointmentIds[0];
  }, "Janji tersimpan.");
  if (s.ok) redirect(`/jadwal/${to}?hasil=${list.length > 1 ? "rangkaian" : "dibuat"}`);
  return s;
}

// Datang Bersama (FF-9). With `version`: who can serve a friend at the hour of the appointment `id`, or the hours of that day at which everybody fits.
// With `date`: the hours of that day to which the whole group can move, with a person for each.
export type FriendsState = { error?: string; asked?: string; free?: SlotPerson[]; other?: string[]; times?: { start: string; label: string; parts: string[] }[]; n?: number };
export async function friendsAction(prev: FriendsState, f: FormData): Promise<FriendsState> {
  const c = await ctxOr(prev, f);
  if ("stop" in c) return c.stop!;
  const id = str(f, "id"), version = str(f, "version"), date = str(f, "date"), asked = str(f, "asked");
  if (!UUID.test(id) || (version ? !UUID.test(version) : !DATE.test(date))) return stay(prev, { error: "Pilih layanan atau tanggal.", asked });
  try {
    return await withTenantContext(await appPool(), c.ctx, async (db) => {
      const a = await appointmentDetail(db, id), tz = a.branch.timezone;
      const group = [a];
      for (const m of (await companions(db, id)).filter((x) => x.kind === "friends" && x.state !== "arrived")) group.push(await appointmentDetail(db, m.id));
      const day = version ? localDate(a.startsAt, tz) : date;
      const members = group.map((x) => ({ versionId: x.moveVersionId, staffId: x.performerId }));
      if (!version) {
        const r = await friendTimes(db, { branchId: a.branch.id, date: day, members, moving: group.map((x) => x.id) });
        return done(prev, { asked, times: r.times.map((x) => ({ start: x.startsAt.toISOString(), label: time(x.startsAt, tz), parts: x.staff.map((s, i) => `${group[i].id}|${x.startsAt.toISOString()}|${s}`) })) });
      }
      const here = (await slots(db, { branchId: a.branch.id, versionId: version, date: day })).find((x) => x.startsAt.getTime() === a.startsAt.getTime());
      if (here) {
        const names = new Map((await calendar(db, a.branch.id, day, day)).performers.map((p) => [p.id, p.name]));
        const permit = await permits(db, a.branch.id, day, true);
        return done(prev, { asked, free: here.free.map((x) => ({ id: x, name: names.get(x) ?? "", permit: permit(x) })) });
      }
      const r = await friendTimes(db, { branchId: a.branch.id, date: day, members: [...members, { versionId: version, staffId: null }], moving: group.map((x) => x.id) });
      // the hours nearest to the one she has now, in the order of the day
      const near = [...r.times].sort((x, y) => Math.abs(x.startsAt.getTime() - a.startsAt.getTime()) - Math.abs(y.startsAt.getTime() - a.startsAt.getTime())).slice(0, 4);
      return done(prev, { asked, free: [], other: near.sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime()).map((x) => time(x.startsAt, tz)) });
    });
  } catch (e) {
    return done(prev, { error: message(e, NO_HOURS), asked });
  }
}
export async function addFriendAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id"), patient = str(f, "patient"), version = str(f, "version"), staff = str(f, "staff");
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  const fields = { ...(UUID.test(patient) ? {} : { patient: "Pilih pasien." }), ...(UUID.test(version) ? {} : { version: "Pilih layanan." }), ...(UUID.test(staff) ? {} : { start: "Belum ada petugas yang kosong di jam ini." }) };
  if (Object.keys(fields).length) return stay(prev, { error: "Janji teman belum lengkap.", fields, values: keep(f) });
  const s = await write(prev, f, (db, key) => addFriend(db, key, { appointmentId: id, patientId: patient, versionId: version, staffId: staff }), "Janji teman tersimpan.");
  if (s.ok) redirect(`/jadwal/${id}?hasil=teman`);
  return s;
}

// "Terakhir dengan ..." beside the person: a hint, so a refusal or a failure only leaves it out.
export type LastWithState = { asked?: string; last?: LastWith; wish?: Wish };
export async function lastWithAction(_: LastWithState, f: FormData): Promise<LastWithState> {
  const patient = str(f, "patient"), branch = str(f, "branch"), version = str(f, "version");
  const rc = await requestContext();
  if (rc.kind !== "ok" || staleContext(f, rc.active.context) || ![patient, branch, version].every((x) => UUID.test(x))) return {};
  try {
    return { asked: `${patient}|${version}`, ...(await withTenantContext(await appPool(), rc.active.context, async (db) => ({ last: await lastWith(db, patient, branch, version), wish: (await aboutPatients(db, [patient])).wish[patient] }))) };
  } catch (e) {
    message(e); // logged unless it is a refusal
    return {};
  }
}

// The chosen slot: "start|staff" (a slot radio) or a plain start with an optional `staff` field.
function chosen(f: FormData): { at: Date; staff: string | null } {
  const [start, s] = str(f, "start").split("|");
  const staff = UUID.test(s ?? "") ? s : UUID.test(str(f, "staff")) ? str(f, "staff") : null;
  return { at: new Date(start), staff };
}

// "Sen, 4 Jan 2027 jam 10.00" in the zone the form showed its slots in (display only; the start itself is an instant).
function whenText(f: FormData, at: Date): string {
  const tz = zoneOf(f);
  return `${dateLabel(localDate(at, tz))} jam ${time(at, tz)}`;
}

// Each part of a chosen time: "version|start|staff" in the hidden field `part` (booking), "appointment|start|staff" (moving).
const parts = (f: FormData) => f.getAll("part").map((x) => String(x).split("|")).filter((x) => x.length === 3 && UUID.test(x[0]) && !Number.isNaN(new Date(x[1]).getTime()) && UUID.test(x[2]))
  .map(([id, start, staff]) => ({ id, startsAt: new Date(start), staffId: staff }));

// Janji Baru with more than one service: all of them or none, tied to one visit (0520).
async function createTogether(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const { version, ...all } = missing(f);
  const fields = Object.fromEntries(Object.entries(all).filter(([k]) => k !== "start")); // the hour stands in `part` here
  const list = parts(f);
  if (version || str(f, "services") === "incomplete") fields.version = "Pilih semua layanan, atau hapus baris yang kosong.";
  else if (list.length < 2) fields.start = "Pilih jam mulai.";
  if (Object.keys(fields).length) return stay(prev, { error: "Janji belum lengkap.", fields, values: keep(f) });
  if (!UUID.test(str(f, "branch"))) return stay(prev, { error: COPY.ERR_NOT_FOUND, values: keep(f) });
  const controls = f.getAll("control").filter((x): x is string => typeof x === "string" && UUID.test(x));
  let id = "";
  const s = await write(prev, f, async (db, key) => {
    id = (await bookTogether(db, key, { branchId: str(f, "branch"), patientId: str(f, "patient"), items: list.map((x) => ({ versionId: x.id, startsAt: x.startsAt, staffId: x.staffId })),
      channel: str(f, "channel") as BookingChannel, note: str(f, "note") || null, controls })).appointmentIds[0];
  }, "Janji dibuat.");
  if (s.ok && id) redirect(`/jadwal/${id}?hasil=${controls.length > 0 ? "dibuat-kontrol" : "dibuat"}`);
  return s;
}

export async function createAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  if (f.has("services")) return createTogether(prev, f);
  const fields = missing(f);
  if (Object.keys(fields).length) return stay(prev, { error: "Janji belum lengkap.", fields, values: keep(f) });
  if (!UUID.test(str(f, "branch"))) return stay(prev, { error: COPY.ERR_NOT_FOUND, values: keep(f) });
  const { at, staff } = chosen(f);
  const controls = f.getAll("control").filter((x): x is string => typeof x === "string" && UUID.test(x));
  let id = "";
  const s = await write(prev, f, async (db, key) => {
    // only a service with a DP can wait for one (0651): without it `hold` is the short hold of SET-17, which nothing here would ever settle
    const hold = f.get("dp") === "1" && (await db.query(`select 1 from catalog_versions where id = $1 and booking_dp_enabled`, [str(f, "version")])).rowCount === 1;
    id = (await book(db, key, {
      branchId: str(f, "branch"), patientId: str(f, "patient"), versionId: str(f, "version"), startsAt: at, staffId: staff,
      channel: str(f, "channel") as BookingChannel, note: str(f, "note") || null, controls, hold,
    })).appointmentId;
  }, `Janji dibuat untuk ${whenText(f, at)}.`);
  if (s.ok && id) redirect(`/jadwal/${id}?hasil=${controls.length > 0 ? "dibuat-kontrol" : "dibuat"}`);
  return s;
}

export async function confirmAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return finish(f, await write(prev, f, (db, key) => confirmAttendance(db, key, id), "Kedatangan dikonfirmasi."), id, "dikonfirmasi");
}
// Batalkan Janji (UX-5, PR-22/BILL-13; HYG-AUDIT-22): cause=pasien applies the SET-10 rule (appointment_cancel: before the cutoff the DP
// moves to balance, after it is forfeited); cause=klinik and cause=dokter never forfeit: the held DP waits for the patient's choice
// (appointment_cancel_clinic, 0262), goes to the balance when the patient has already said so (dp=saldo), or on the patient's request is refunded (deposit_refund_clinic, which names the DP and also cancels). Clinic cause: owner and
// manager only, checked in both definers (0159, review M1); the reason is required and kept on the appointment, the cause audited.
export async function cancelAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  const cause = str(f, "cause");
  const reason = str(f, "reason");
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  if (cause !== "pasien" && cause !== "klinik" && cause !== "dokter") return stay(prev, { error: COPY.cause, values: keep(f) });
  if (reason.length < 3 || reason.length > 500) return stay(prev, { error: "Janji belum dibatalkan.", fields: { reason: COPY.reason }, values: keep(f) });
  const shown = shownResult(f);
  if (!shown) return stay(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  if (cause === "pasien") {
    return finish(f, await write(prev, f, (db, key) => cancelAppointmentShown(db, key, id, reason, shown),
      "Janji dibatalkan atas permintaan pasien."), id, "dibatalkan");
  }
  const by = cause === "dokter" ? "doctor" as const : "clinic" as const;
  const deposit = str(f, "deposit");
  const dp = str(f, "dp");
  const toBalance = dp === "saldo" && shown === "waiting";
  if (toBalance && !UUID.test(deposit)) return stay(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  if (dp !== "refund") return finish(f, await write(prev, f, async (db, key) => {
    // The DP must be this appointment's, as below.
    if (toBalance && !(await db.query(`select 1 from booking_deposits where id = $1 and appointment_id = $2`, [deposit, id])).rowCount) throw new CommandError("ERR_NOT_FOUND");
    await cancelByClinicShown(db, key, id, reason, shown, by, toBalance);
    if (toBalance) await chooseDeposit(db, `${key}:b`, deposit, "balance");
  }, "Janji dibatalkan oleh klinik. DP pasien tidak hangus."), id, "dibatalkan");
  const method = str(f, "method");
  if (!UUID.test(deposit) || !["cash", "edc", "transfer"].includes(method)) return stay(prev, { error: COPY.refund, values: keep(f) });
  return finish(f, await write(prev, f, async (db, key) => {
    // The DP must be this appointment's (deposit_refund_clinic cancels the DP's own appointment); RLS hides another branch's.
    if (!(await db.query(`select 1 from booking_deposits where id = $1 and appointment_id = $2`, [deposit, id])).rowCount) throw new CommandError("ERR_NOT_FOUND");
    return refundDepositForClinic(db, key, deposit, { method: method as "cash" | "edc" | "transfer", reason, cause: by });
  },
    "Janji dibatalkan oleh klinik. DP dikembalikan ke pasien."), id, "dibatalkan");
}
// Tidak Diangkat (0385): a call before the appointment that nobody answered. A refusal because somebody else changed the row shows the row as it is now.
export async function unansweredAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id"), seen = str(f, "seen");
  if (!UUID.test(id) || !/^\d{1,4}$/.test(seen)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  const s = await write(prev, f, (db, key) => noteUnanswered(db, key, id, Number(seen)), "Dicatat tidak diangkat.", "/jadwal/daftar");
  if (s.error === COPY.call_noted) revalidatePath("/jadwal/daftar");
  return s;
}
export async function noShowAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return finish(f, await write(prev, f, (db, key) => markNoShow(db, key, id), "Ditandai tidak datang."), id, "tidak-datang");
}
export async function rescheduleAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  const { at, staff } = chosen(f);
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  const hour = str(f, "start") === "" ? "Pilih jam yang tersedia." : COPY.start;
  if (Number.isNaN(at.getTime())) return stay(prev, { error: hour, fields: { start: hour }, values: keep(f) });
  const shown = shownResult(f);
  if (!shown) return stay(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  let to = id;
  const byClinic = str(f, "cause") === "klinik", reason = str(f, "reason");
  if (byClinic && (reason.length < 3 || reason.length > 500)) return stay(prev, { error: "Jadwal belum diubah.", fields: { reason: COPY.move_reason }, values: keep(f) });
  const s = await write(prev, f, async (db, key) => {
    to = byClinic ? (await rescheduleByClinic(db, key, id, at, staff, shown, reason)).appointmentId : (await rescheduleShown(db, key, id, at, staff, shown)).appointmentId;
  }, `Jadwal diubah ke ${whenText(f, at)}.`);
  return finish(f, s, to, "diubah");
}

// The DP result shown for each tied appointment: "appointment|result".
const shownEach = (f: FormData) => f.getAll("each").map((x) => String(x).split("|")).filter((x) => UUID.test(x[0])).map(([id, r]) => ({ id, shown: DEPOSIT_RESULTS.find((d) => d === r) }));
// Ubah Jadwal and Batalkan for all services of the visit (FF-3): all or none, each with the DP result that was shown for it.
export async function moveTogetherAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id"), list = parts(f), each = shownEach(f);
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  if (list.length < 2 || list.length !== each.length) return stay(prev, { error: "Jadwal belum diubah.", fields: { start: "Pilih jam mulai." }, values: keep(f) });
  const moves = list.map((x) => ({ ...x, shown: each.find((q) => q.id === x.id)?.shown }));
  if (moves.some((m) => !m.shown)) return stay(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  const byClinic = str(f, "cause") === "klinik", reason = str(f, "reason");
  if (byClinic && (reason.length < 3 || reason.length > 500)) return stay(prev, { error: "Jadwal belum diubah.", fields: { reason: COPY.move_reason }, values: keep(f) });
  let to = id;
  const s = await write(prev, f, async (db, key) => {
    to = (await moveTogether(db, key, moves.map((m) => ({ ...m, shown: m.shown! })), byClinic ? reason : null)).to[id] ?? id;
  }, "Jadwal semua layanan diubah.");
  return finish(f, s, to, "diubah");
}
export async function cancelTogetherAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id"), cause = str(f, "cause"), reason = str(f, "reason"), each = shownEach(f);
  if (!UUID.test(id) || each.length < 2) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  if (cause !== "pasien" && cause !== "klinik" && cause !== "dokter") return stay(prev, { error: COPY.cause, values: keep(f) });
  if (reason.length < 3 || reason.length > 500) return stay(prev, { error: "Janji belum dibatalkan.", fields: { reason: COPY.reason }, values: keep(f) });
  if (each.some((x) => !x.shown)) return stay(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  return finish(f, await write(prev, f, (db, key) =>
    cancelTogether(db, key, id, each.map((x) => ({ id: x.id, shown: x.shown! })), reason, cause === "pasien" ? "patient" : cause === "dokter" ? "doctor" : "clinic"), "Semua layanan kedatangan ini dibatalkan."), id, "dibatalkan");
}

// Daftar Tunggu (PR-81, T-099): the five booking writers; the database decides the branch, the patient and the service (waitlist_actor).
const wishesOf = (f: FormData): Wishes | undefined => {
  if (!f.has("wishes")) return undefined;
  const staff = str(f, "wishStaff");
  return { days: f.getAll("day").map(Number).filter((d) => Number.isInteger(d)), parts: f.getAll("part").map(String), staffId: UUID.test(staff) ? staff : null };
};
export async function waitlistAddAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const branch = str(f, "branch"), patient = str(f, "patient"), item = str(f, "item");
  if (!UUID.test(patient)) return stay(prev, { error: "Pilih pasien.", values: keep(f) });
  if (!UUID.test(branch) || !UUID.test(item)) return stay(prev, { error: "Pasien belum masuk daftar tunggu.", fields: { item: "Pilih layanan." }, values: keep(f) });
  return write(prev, f, (db, key) => addToWaitlist(db, key, { branchId: branch, patientId: patient, itemId: item, wishes: wishesOf(f) }), "Pasien masuk daftar tunggu.", "/jadwal/tunggu");
}
export async function waitlistRemoveAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const entry = str(f, "entry");
  if (!UUID.test(entry)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, (db, key) => removeFromWaitlist(db, key, entry), "Pasien dikeluarkan dari daftar tunggu.", "/jadwal/tunggu");
}
// Ubah Keinginan and Ambil Slot Ini (FF-7).
export async function waitlistWishAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const entry = str(f, "entry"), w = wishesOf(f);
  if (!UUID.test(entry) || !w) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, (db, key) => setWishes(db, key, entry, w), "Keinginan pasien tersimpan.", "/jadwal/tunggu");
}
export async function waitlistTakeAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const entry = str(f, "entry"), offered = str(f, "offered");
  if (!UUID.test(entry) || !UUID.test(offered)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  let id = "";
  const s = await write(prev, f, async (db, key) => { id = (await takeOffer(db, key, entry, offered)).appointment_id; }, "Slot diambil. Pasien keluar dari daftar tunggu.", "/jadwal/tunggu");
  if (s.ok) redirect(`/jadwal/${id}?hasil=dibuat`); // the row is gone from the list; the appointment says what comes next, such as its DP
  return s;
}
// The offer's outcome: declined (back to waiting) or booked with the patient's own live appointment for that service at that branch.
export async function waitlistOutcomeAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const entry = str(f, "entry"), offered = str(f, "offered"), booked = str(f, "booked");
  if (!UUID.test(entry) || !UUID.test(offered)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  if (booked && !UUID.test(booked)) return stay(prev, { error: COPY.booked_appointment });
  return write(prev, f, (db, key) => recordOfferOutcome(db, key, entry, offered, booked || null),
    booked ? "Pasien setuju. Janjinya tercatat dan pasien keluar dari daftar tunggu." : "Pasien menolak slot ini dan tetap menunggu di daftar.", "/jadwal/tunggu");
}
