"use server";
// Antrean actions (UX-6 ▸ Antrean, PR-71, T-048): search a patient (POST only, minimal projection),
// Daftarkan Kunjungan (walk-in), Panggil, Lewati, Pasangkan Layar TV, Cabut. Each refuses a form rendered in
// another context first (HYG-009 B2-1); the database decides authority and the active branch. Every write
// carries the form's per-mount idempotency key. The search query is never logged.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { BRANCH_CLOSED, CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { callTicket, type Found, pairDisplay, queueBoard, revokeDisplay, searchPatients, seenCall, skipTicket, walkIn } from "../../../modules/visits/queue/queue";
import { setDelay } from "../../../modules/visits/waiting/waiting";
import { type Places, walkInBooked, walkInPlaces } from "../../../modules/visits/walk-in/walk-in";
import { arrivalFactsOrNull, setPurpose, today, type VisitFacts } from "../../../modules/visits/visits";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { READERS as PACKAGE_READERS } from "../kasir/paket-saldo/data";
import { calledMeanwhile } from "./call-again-text";
import { PURPOSE, time, ZONE } from "./labels";
import { nAfter } from "../kasir/retry";

// `booking`: on has_appointment, the patient's booking of today, so the form can offer Pasien Datang for it, or (separate=1) another visit.
export type Booking = { patient: string; appointment: string; time: string; service: string; from: string; open: boolean };
// `arrived`: after a walk-in, what to do while the patient still stands at the desk (0229).
export type Arrived = { patient: string; missing: string[]; complaint?: string | null; pack: VisitFacts["package"]; openPack: boolean };
// `asked`: the service and the count of answers the places were read for, so a late answer for another service is never shown.
export type PlacesState = { asked?: string; places?: Places; error?: string };
// `given`: the last answer (`n`) of a walk-in that gave a number; it stays through later refusals (purposeNow, labels.ts).
export type QueueState = { arrived?: Arrived; given?: number; error?: string; ok?: string; n?: number; number?: string; starts?: string; link?: string; booking?: Booking; again?: string }; // `again`: the room of the question after called_meanwhile
export type FindState = { error?: string; matches?: Found[]; more?: boolean; q?: string; n?: number };

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk ini. Minta front office atau manajer cabang.",
  ERR_NOT_FOUND: "Pasien, nomor, ruang atau layar tidak ditemukan di cabang ini. Muat ulang halaman.",
  branch_closed: BRANCH_CLOSED,
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  already_open: "Pasien ini sudah tercatat datang dan kunjungannya belum ditutup. Lihat di Hari Ini.",
  has_appointment: "Pasien ini punya janji hari ini. Buka Hari Ini lalu tekan Pasien Datang pada janjinya.",
  already_started: "Pasien ini sudah dilayani, jadi keperluannya tidak bisa diubah di sini lagi.",
  booked_visit: "Pasien ini datang untuk janji, jadi keperluannya mengikuti layanan janjinya.",
  already_closed: "Kunjungan ini sudah ditutup. Muat ulang halaman.",
  already_skipped: "Nomor ini sudah dilewati.",
  called_meanwhile: "Nomor ini baru saja dipanggil orang lain. Muat ulang halaman sebelum memanggil lagi.",
  ticket_done: "Kunjungan nomor ini sudah selesai.",
  already_revoked: "Layar ini sudah dicabut.",
  slot_taken: "Tempat itu baru saja terisi. Pilih waktu lain di daftar yang baru.",
  patient_overlap: "Pasien sudah punya janji di jam yang sama.",
  start: "Waktu itu sudah lewat. Pilih waktu lain di daftar yang baru.",
  too_early: "Waktu itu lebih dari dua jam lagi. Buat janji lewat Janji Baru.",
  query: "Ketik minimal 2 huruf nama, No. RM atau nomor HP.",
  label: "Beri nama layar, 2 sampai 60 huruf.",
  purpose: "Pilih keperluan dari daftar, atau kosongkan.",
};
const done = <S extends { n?: number }>(prev: S, s: S): S => ({ ...s, n: (prev.n ?? 0) + 1 });
// A refusal before the database call keeps n, so the form keeps its key: unused, or the one to keep after an unknown outcome (HYG-AUDIT-95). Only a malformed key rotates.
const stay = <S extends { n?: number }>(prev: S, s: S): S => ({ ...s, n: prev.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("antrean", e);
};
async function ctxOr<S extends { n?: number; error?: string }>(prev: S, f: FormData) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { stop: stay(prev, { error: COPY.ERR_FORBIDDEN } as S) };
  if (staleContext(f, rc.active.context)) return { stop: stay(prev, { error: STALE_CONTEXT } as S) };
  return { ctx: rc.active.context };
}
// The branch posted by Owner/Admin Pusat on "Semua Cabang"; the database refuses it for the others.
const branchOf = (f: FormData) => (UUID.test(str(f, "branch")) ? str(f, "branch") : null);

async function write(prev: QueueState, f: FormData, work: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0], key: string, role: string) => Promise<Partial<QueueState> | void>, ok: string) {
  const c = await ctxOr(prev, f);
  if ("stop" in c) return c.stop!;
  const key = str(f, "key");
  if (!UUID.test(key)) return done(prev, { error: COPY.ERR_VERSION_CONFLICT });
  let extra: Partial<QueueState> | void;
  try {
    extra = await withTenantContext(await appPool(), c.ctx, (db) => work(db, key, c.ctx!.actingRole));
  } catch (e) {
    return { error: message(e), n: nAfter(prev, e) }; // an unknown outcome keeps the key: a second press replays, it opens no second visit
  }
  revalidatePath("/antrean");
  return done(prev, { ok, ...(extra ?? {}) });
}

export async function findPatientAction(prev: FindState, f: FormData): Promise<FindState> {
  const c = await ctxOr(prev, f);
  if ("stop" in c) return c.stop!;
  const q = str(f, "q");
  if (q.length < 2) return done(prev, { error: COPY.query, q });
  try {
    const found = await withTenantContext(await appPool(), c.ctx, (db) => searchPatients(db, q));
    return done(prev, { matches: found.slice(0, 20), more: found.length > 20, q });
  } catch (e) {
    return done(prev, { error: message(e), q });
  }
}
export async function walkInAction(prev: QueueState, f: FormData): Promise<QueueState> {
  const s = await openWalkIn(prev, f);
  return { ...s, given: s.number ? s.n : prev.given };
}
async function openWalkIn(prev: QueueState, f: FormData): Promise<QueueState> {
  const patient = str(f, "patient");
  if (!UUID.test(patient)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  const purpose = str(f, "purpose") || null;
  if (purpose && !Object.hasOwn(PURPOSE, purpose)) return stay(prev, { error: COPY.purpose });
  // FF-4: a service with its place: "<start>|<staff>"
  const version = str(f, "version"), [start, staff] = str(f, "place").split("|");
  const startsAt = new Date(start);
  if (version && (!UUID.test(version) || !UUID.test(staff ?? "") || Number.isNaN(startsAt.getTime()))) return stay(prev, { error: "Pilih waktu mulai dulu." });
  let refused = false;
  const s = await write(prev, f, async (db, key, role) => {
    try {
      const separate = str(f, "separate") === "1";
      const w = version ? await walkInBooked(db, key, { patientId: patient, branchId: str(f, "at"), versionId: version, startsAt, staffId: staff, separate })
        : await walkIn(db, key, patient, branchOf(f), separate, purpose);
      const facts = await arrivalFactsOrNull(db, branchOf(f));
      const v = facts?.visits[w.visitId];
      const starts = version && Object.hasOwn(ZONE, str(f, "tz")) ? `Mulai ${time(startsAt, str(f, "tz"))} ${str(f, "with")}`.trim().slice(0, 200) : undefined;
      return { number: w.number, ...(starts ? { starts } : {}), ...(v ? { arrived: { patient: v.patientId, missing: facts!.missing[v.patientId] ?? [], complaint: facts!.complaints[v.patientId], pack: v.package, openPack: PACKAGE_READERS.has(role) } } : {}) };
    } catch (e) {
      refused = (e as { reason?: string }).reason === "has_appointment";
      throw e;
    }
  }, "Kunjungan dibuka.");
  if (!refused) return s;
  // HYG-AUDIT-117: name the booking. A second, read-only transaction (the refused one rolled back); a failed read keeps the plain message.
  const booking = await bookingToday(f, patient).catch(() => null);
  if (!booking) return s;
  return { ...s, booking, error: `Pasien ini punya janji hari ini jam ${booking.time} (${booking.service}). ${booking.open
    ? "Buka Hari Ini lalu tekan Pasien Datang pada janjinya."
    : `Pasien Datang untuk janji ini baru bisa mulai jam ${booking.from}.`}` };
}
// The places a walk-in can have now for one service (FF-4). A read; nothing is reserved until the arrival is saved.
export async function placesAction(_: PlacesState, f: FormData): Promise<PlacesState> {
  const c = await ctxOr<PlacesState & { n?: number }>({}, f);
  const branch = str(f, "at"), version = str(f, "version"), tz = str(f, "tz"), asked = str(f, "asked");
  if ("stop" in c) return { asked, error: c.stop!.error };
  if (!UUID.test(branch) || !UUID.test(version) || !Object.hasOwn(ZONE, tz)) return { asked, error: COPY.ERR_INVALID_INPUT };
  try {
    return { asked, places: await withTenantContext(await appPool(), c.ctx, (db) => walkInPlaces(db, branch, version, tz)) };
  } catch (e) {
    return { asked, error: message(e) };
  }
}
async function bookingToday(f: FormData, patient: string): Promise<Booking | null> {
  const rc = await requestContext();
  const branch = rc.kind === "ok" ? branchOf(f) ?? rc.active.context.activeBranchId : null;
  if (rc.kind !== "ok" || !branch) return null;
  const board = await withTenantContext(await appPool(), rc.active.context, (db) => today(db, branch));
  const a = board.arrivals.find((x) => x.patientId === patient);
  if (!a) return null;
  const clock = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: board.timezone });
  return { patient, appointment: a.id, time: clock.format(a.startsAt), service: a.serviceName, from: clock.format(a.checkInFrom), open: board.now >= a.checkInFrom };
}
export async function callAction(prev: QueueState, f: FormData): Promise<QueueState> {
  const ticket = str(f, "ticket");
  const room = str(f, "room");
  if (!UUID.test(ticket) || !UUID.test(room)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  let meanwhile = false;
  const s: QueueState = await write(prev, f, async (db, key) => {
    try {
      await callTicket(db, key, ticket, room, seenCall(str(f, "seen_at"), str(f, "seen_room")), str(f, "again") === "on");
    } catch (e) {
      meanwhile = (e as { reason?: string }).reason === "called_meanwhile";
      throw e;
    }
  }, "Dipanggil.");
  if (!meanwhile) return s;
  // Who called it, where to and when: read after the refusal, in a transaction of its own. A failed read keeps the plain sentence.
  const c = await ctxOr(prev, f);
  const board = "stop" in c ? null : await withTenantContext(await appPool(), c.ctx, (db) => queueBoard(db, branchOf(f))).catch(() => null);
  const t = board?.tickets.find((x) => x.id === ticket);
  return { ...s, ...calledMeanwhile(t && { number: t.number, room: t.roomName, by: t.calledBy ?? null, at: t.calledAt && time(t.calledAt, board!.timezone) }, board?.rooms.find((r) => r.id === room)) };
}
export async function skipAction(prev: QueueState, f: FormData): Promise<QueueState> {
  const ticket = str(f, "ticket");
  if (!UUID.test(ticket)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, async (db, key) => { await skipTicket(db, key, ticket); }, "Dilewati.");
}
// Keperluan of a walk-in after the number was given (0574); empty takes it away.
export async function purposeAction(prev: QueueState, f: FormData): Promise<QueueState> {
  const visit = str(f, "visit"), purpose = str(f, "purpose") || null;
  if (!UUID.test(visit)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  if (purpose && !Object.hasOwn(PURPOSE, purpose)) return stay(prev, { error: COPY.purpose });
  const s = await write(prev, f, async (db, key) => { await setPurpose(db, key, visit, purpose); }, "Keperluan disimpan.");
  if (s.ok) revalidatePath("/hari-ini");
  return s;
}
// FF-5: somebody runs late today; minutes 0 takes it back.
export async function delayAction(prev: QueueState, f: FormData): Promise<QueueState> {
  const branch = str(f, "at"), staff = str(f, "staff"), minutes = Number(str(f, "minutes"));
  if (!UUID.test(branch)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(staff)) return stay(prev, { error: "Pilih petugasnya dulu." });
  if (str(f, "minutes") === "" || !Number.isInteger(minutes) || minutes < 0 || minutes > 240) return stay(prev, { error: "Pilih berapa lama." });
  const s = await write(prev, f, async (db, key) => { await setDelay(db, key, branch, staff, minutes); }, minutes > 0 ? "Keterlambatan dicatat. Perkiraan tunggu sudah mengikuti." : "Keterlambatan dihapus.");
  if (s.ok) for (const p of ["/hari-ini", "/jadwal/dokter", "/jadwal/daftar"]) revalidatePath(p);
  return s;
}
export async function pairAction(prev: QueueState, f: FormData): Promise<QueueState> {
  const label = str(f, "label");
  if (label.length < 2 || label.length > 60) return stay(prev, { error: COPY.label });
  // The token is returned once to this answer only (never stored, never in the idempotency record).
  return write(prev, f, async (db, key) => {
    const r = await pairDisplay(db, key, branchOf(f), label);
    // a second sending of the same press: the screen is paired, its link went out with the first answer
    return r.token ? { link: `${process.env.APP_URL ?? ""}/layar-antrean/${r.token}` } : { ok: "Layar sudah dipasangkan, tetapi tautannya hanya tampil sekali. Cabut layar ini di daftar, lalu pasangkan lagi." };
  }, "Layar dipasangkan. Buka tautan ini di TV sekarang, karena hanya tampil sekali.");
}
export async function revokeAction(prev: QueueState, f: FormData): Promise<QueueState> {
  const display = str(f, "display");
  if (!UUID.test(display)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, async (db, key) => { await revokeDisplay(db, key, display); }, "Layar dicabut.");
}
