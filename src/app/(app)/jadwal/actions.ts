"use server";
// Jadwal actions (UX-5, PR-83, T-045): find a patient (FO/CS, POST only, minimal projection), Buat Janji,
// load slots for Ubah Jadwal / Buat Janji (with the performer, and the next free dates when a day is full), the row
// actions and the Daftar Tunggu (PR-81, T-099): add, remove, record an offer's outcome. Each refuses a form rendered in
// another context first (HYG-009 B2-1); the database decides authority and validation. Every write carries the form's
// per-mount idempotency key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { cancelAppointmentByClinic, refundDepositForClinic } from "../../../modules/cashier/deposits/deposits";
import { findMatches, type Match } from "../../../modules/patients/patients";
import { calendar, cancelAppointment, confirmAttendance, markNoShow, reschedule } from "../../../modules/scheduling/appointments/appointments";
import { book, type BookingChannel, slots } from "../../../modules/scheduling/booking/booking";
import { addToWaitlist, recordOfferOutcome, removeFromWaitlist } from "../../../modules/scheduling/waitlist/waitlist";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";

export type JadwalState = { error?: string; ok?: string; values?: Record<string, string>; n?: number };
export type FindState = { error?: string; matches?: Match[]; q?: string; n?: number };
export type Slot = { value: string; start: string; label: string; staffId: string; staff: string };
export type SlotState = { error?: string; slots?: Slot[]; date?: string; next?: { date: string; label: string }[]; n?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah janji ini.",
  ERR_NOT_FOUND: "Janji, pasien atau layanan tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak menerima perubahan ini.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  slot_taken: "Slot itu baru saja terisi. Pilih slot lain.",
  patient_overlap: "Pasien sudah punya janji di jam yang sama.",
  before_no_show_time: "Belum bisa ditandai tidak datang: tunggu sampai lewat jam janji.",
  not_scheduled: "Janji ini sudah tidak terjadwal.",
  not_booked: "Janji ini sudah dikonfirmasi atau tidak terjadwal.",
  reason: "Tulis alasan pembatalan (minimal 3 huruf).",
  start: "Pilih slot yang valid.",
  channel: "Pilih saluran pemesanan.",
  // waitlist (0114)
  already_waiting: "Pasien ini sudah ada di daftar tunggu layanan ini.",
  waitlist_closed: "Entri daftar tunggu ini sudah ditutup. Muat ulang halaman.",
  not_offered: "Slot untuk entri ini sudah tidak ditawarkan. Muat ulang halaman.",
  offer_changed: "Tawaran slot sudah berganti. Muat ulang halaman.",
  booked_appointment: "Buat janji untuk layanan ini di cabang ini dulu, lalu catat setuju.",
  // HYG-AUDIT-22 clinic-caused cancel (BILL-13)
  cause: "Pilih siapa yang membatalkan: pasien atau klinik.",
  clinic_cause: "Pembatalan karena kendala klinik hanya oleh manajer cabang atau owner. Pilih Permintaan pasien, atau minta manajer.",
  refund: "Pilih cara refund DP dan tulis alasan.",
  deposit_decided: "DP ini sudah diputuskan (dipakai, dipindah, hangus, atau dikembalikan). Muat ulang halaman.",
  "deposit not found": "DP tidak ditemukan di cabang ini. Muat ulang halaman.",
  method_disabled: "Metode ini dimatikan di Pengaturan › Uang & Kasir.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$") && k !== "key")) as Record<string, string>;
const done = <S extends { n?: number }>(prev: S, s: S): S => ({ ...s, n: (prev.n ?? 0) + 1 });
const message = (e: unknown) => {
  // Production before the vendor go-live gate is clear (ARCH-10): a known refusal, not an unknown failure.
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("jadwal: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};

async function ctxOr<S extends { n?: number; error?: string }>(prev: S, f: FormData) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { stop: done(prev, { error: COPY.ERR_FORBIDDEN } as S) };
  if (staleContext(f, rc.active.context)) return { stop: done(prev, { error: STALE_CONTEXT } as S) };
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
    if (!(e instanceof CommandError || e instanceof GoLiveBlockedError)) return { ...prev, error: message(e), ok: undefined, values: keep(f), n: prev.n ?? 0 };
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
    return done(prev, { matches: m.slice(0, 20), q: "" });
  } catch (e) {
    return done(prev, { error: message(e), q: "" });
  }
}

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
// Valid slots of a service (Buat Janji) or of an appointment's service (Ubah Jadwal) on a date, each with its performer; the radio value
// carries "start|staff" so the save books the performer the slot offered (never a re-pick). A full day offers the next three dates that
// have a free slot within seven days (19:63 "tampilkan 3 slot alternatif").
export async function slotsAction(prev: SlotState, f: FormData): Promise<SlotState> {
  const c = await ctxOr(prev, f);
  if ("stop" in c) return c.stop!;
  const branch = str(f, "branch"), version = str(f, "version"), date = str(f, "date"), staff = str(f, "staff");
  if (!UUID.test(branch) || !UUID.test(version) || !DATE.test(date) || (staff && !UUID.test(staff))) return done(prev, { error: "Pilih layanan dan tanggal." });
  const tz = str(f, "tz") || "Asia/Jakarta";
  const clock = new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
  const dayFmt = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  try {
    return await withTenantContext(await appPool(), c.ctx, async (db) => {
      const ask = (d: string) => slots(db, { branchId: branch, versionId: version, date: d, staffId: staff || null });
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
      const next: { date: string; label: string }[] = [];
      for (let i = 1; s.length === 0 && i <= 7 && next.length < 3; i++) {
        const d = addDays(date, i);
        if ((await ask(d)).length > 0) next.push({ date: d, label: dayFmt.format(new Date(`${d}T00:00:00Z`)) });
      }
      return done(prev, {
        date, next,
        slots: s.map((x) => ({ value: `${x.startsAt.toISOString()}|${x.staffId}`, start: x.startsAt.toISOString(), label: clock.format(x.startsAt), staffId: x.staffId, staff: names.get(x.staffId) ?? "" })),
      });
    });
  } catch (e) {
    return done(prev, { error: message(e) });
  }
}

// The chosen slot: "start|staff" (a slot radio) or a plain start with an optional `staff` field.
function chosen(f: FormData): { at: Date; staff: string | null } {
  const [start, s] = str(f, "start").split("|");
  const staff = UUID.test(s ?? "") ? s : UUID.test(str(f, "staff")) ? str(f, "staff") : null;
  return { at: new Date(start), staff };
}

export async function createAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const branch = str(f, "branch"), patient = str(f, "patient"), version = str(f, "version");
  if (!UUID.test(patient)) return done(prev, { error: "Pilih pasien.", values: keep(f) });
  if (!UUID.test(branch) || !UUID.test(version)) return done(prev, { error: "Pilih layanan.", values: keep(f) });
  const { at, staff } = chosen(f);
  if (Number.isNaN(at.getTime())) return done(prev, { error: COPY.start, values: keep(f) });
  return write(prev, f, (db, key) => book(db, key, {
    branchId: branch, patientId: patient, versionId: version, startsAt: at, staffId: staff,
    channel: str(f, "channel") as BookingChannel, note: str(f, "note") || null,
  }), "Janji tersimpan.");
}

export async function confirmAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, (db, key) => confirmAttendance(db, key, id), "Kedatangan dikonfirmasi.");
}
// Batalkan Janji (UX-5, PR-22/BILL-13; HYG-AUDIT-22): cause=pasien applies the SET-10 rule (appointment_cancel: before the cutoff the DP
// moves to balance, after it is forfeited); cause=klinik never forfeits — the held DP moves to the patient's balance
// (appointment_cancel_clinic), or on the patient's request is refunded (deposit_refund_clinic, which also cancels). Clinic cause: owner and
// manager only, checked in both definers (0159, review M1); the reason is required and kept on the appointment, the cause audited.
export async function cancelAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  const cause = str(f, "cause");
  const reason = str(f, "reason");
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (cause !== "pasien" && cause !== "klinik") return done(prev, { error: COPY.cause, values: keep(f) });
  if (cause === "pasien") return write(prev, f, (db, key) => cancelAppointment(db, key, id, reason), "Janji dibatalkan atas permintaan pasien.");
  if (reason.length < 3 || reason.length > 500) return done(prev, { error: COPY.reason, values: keep(f) });
  const deposit = str(f, "deposit");
  const dp = str(f, "dp");
  if (dp !== "refund") return write(prev, f, (db, key) => cancelAppointmentByClinic(db, key, id, reason), "Janji dibatalkan oleh klinik. DP yang ditahan (bila ada) masuk saldo pasien.");
  const method = str(f, "method");
  if (!UUID.test(deposit) || !["cash", "edc", "transfer"].includes(method)) return done(prev, { error: COPY.refund, values: keep(f) });
  return write(prev, f, async (db, key) => {
    // The DP must be this appointment's (deposit_refund_clinic cancels the DP's own appointment); RLS hides another branch's.
    if (!(await db.query(`select 1 from booking_deposits where id = $1 and appointment_id = $2`, [deposit, id])).rowCount) throw new CommandError("ERR_NOT_FOUND");
    return refundDepositForClinic(db, key, deposit, { method: method as "cash" | "edc" | "transfer", reason });
  },
    "Janji dibatalkan oleh klinik. DP dikembalikan ke pasien.");
}
export async function noShowAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, (db, key) => markNoShow(db, key, id), "Ditandai tidak datang.");
}
export async function rescheduleAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  const { at, staff } = chosen(f);
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (Number.isNaN(at.getTime())) return done(prev, { error: COPY.start, values: keep(f) });
  return write(prev, f, (db, key) => reschedule(db, key, id, at, staff), "Jadwal diubah.");
}

// Daftar Tunggu (PR-81, T-099): the five booking writers; the database decides the branch, the patient and the service (waitlist_actor).
export async function waitlistAddAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const branch = str(f, "branch"), patient = str(f, "patient"), item = str(f, "item");
  if (!UUID.test(patient)) return done(prev, { error: "Pilih pasien.", values: keep(f) });
  if (!UUID.test(branch) || !UUID.test(item)) return done(prev, { error: "Pilih layanan.", values: keep(f) });
  return write(prev, f, (db, key) => addToWaitlist(db, key, { branchId: branch, patientId: patient, itemId: item }), "Pasien masuk daftar tunggu.", "/jadwal/tunggu");
}
export async function waitlistRemoveAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const entry = str(f, "entry");
  if (!UUID.test(entry)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, (db, key) => removeFromWaitlist(db, key, entry), "Pasien dikeluarkan dari daftar tunggu.", "/jadwal/tunggu");
}
// The offer's outcome: declined (back to waiting) or booked with the patient's own live appointment for that service at that branch.
export async function waitlistOutcomeAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const entry = str(f, "entry"), offered = str(f, "offered"), booked = str(f, "booked");
  if (!UUID.test(entry) || !UUID.test(offered)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (booked && !UUID.test(booked)) return done(prev, { error: COPY.booked_appointment });
  return write(prev, f, (db, key) => recordOfferOutcome(db, key, entry, offered, booked || null),
    booked ? "Pasien setuju; entri ditutup dengan janjinya." : "Pasien menolak; entri kembali menunggu.", "/jadwal/tunggu");
}
