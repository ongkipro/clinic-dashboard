"use server";
// Hari Ini actions (UX-6, PR-7, T-047): Pasien Datang and Tutup Kunjungan. Each refuses a form rendered
// in another context first (HYG-009 B2-1); the database decides authority, the check-in window and the
// close blockers. Every write carries the form's per-mount idempotency key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { cancelArrival, type CancelReason, checkIn, checkInFriends, type ClosingOpen, closeVisit, closingOpen, joinVisit, leaveVisit, type LeftReason } from "../../../modules/visits/visits";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { nAfter } from "../kasir/retry";
import { logFailure } from "../../../lib/log";

export type VisitState = { error?: string; ok?: string; n?: number };

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk ini. Minta front office atau manajer cabang.",
  ERR_NOT_FOUND: "Janji atau kunjungan tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  not_scheduled: "Janji ini sudah dicatat datang, dipindah, atau dibatalkan di layar lain. Muat ulang halaman.",
  not_today: "Hanya janji hari ini yang dapat dicatat datang.",
  too_early: "Belum bisa dicatat datang: paling cepat 2 jam sebelum jam janji.",
  already_open: "Pasien ini sudah di klinik dengan kunjungan yang masih berjalan. Pilih Gabungkan supaya janji ini ikut kunjungan itu.",
  other_visit: "Kunjungan pasien ini sudah berubah. Muat ulang halaman.",
  already_started: "Pelayanan pasien ini sudah dimulai, jadi tidak bisa dicatat pulang sebelum dilayani. Muat ulang halaman, lalu tutup seperti biasa.",
  left_reason: "Pilih alasan kunjungan ini ditutup.",
  already_closed: "Kunjungan ini sudah ditutup.",
  unbilled_addition: "Belum bisa ditutup: tindakan tambahan belum ditagih.",
  unbilled_treatment: "Belum bisa ditutup: tindakan yang sudah dikerjakan belum ditagih. Buat tagihannya di Kasir.",
  unbilled_product: "Belum bisa ditutup: produk yang sudah diserahkan belum ditagih. Buat tagihannya di Kasir.",
  unpaid_bill: "Belum bisa ditutup: tagihan belum lunas.",
  consultation_fee_due: "Belum bisa ditutup: biaya konsultasi belum ditagih di Kasir.",
  pending_dispensing: "Belum bisa ditutup: obat belum diserahkan.",
  friend_open: "Salah satu dari mereka sudah di klinik dengan kunjungan yang masih berjalan, jadi belum ada yang dicatat. Tekan Pasien Datang satu per satu.",
  pending_treatment: "Belum bisa ditutup: tindakan belum selesai.",
  arrival_reason: "Pilih alasan kedatangan ini dibatalkan.",
  arrival_cancelled: "Kedatangan ini sudah dibatalkan. Muat ulang halaman.",
  arrival_day: "Hanya kedatangan hari ini yang bisa dibatalkan. Untuk kunjungan hari sebelumnya, pilih Tutup Kunjungan di Hari Ini.",
  arrival_joined: "Kunjungan ini memuat beberapa janji yang digabung, jadi kedatangannya tidak bisa dibatalkan. Pilih Tutup Kunjungan di Hari Ini, lalu buat janji baru bila perlu.",
  arrival_used: "Sudah ada catatan di kunjungan ini, misalnya pelayanan, tagihan, atau alergi, jadi kedatangannya tidak bisa dibatalkan. Pilih Tutup Kunjungan di Hari Ini.",
};
const done = (prev: VisitState, s: VisitState): VisitState => ({ ...s, n: (prev.n ?? 0) + 1 });
// A refusal before the database keeps n, so the form keeps its key: it may be the one of an unknown outcome (HYG-AUDIT-96). Only a malformed key rotates.
const stay = (prev: VisitState, s: VisitState): VisitState => ({ ...s, n: prev.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("hari-ini", e);
};

async function write(prev: VisitState, f: FormData, work: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0], key: string, id: string) => Promise<unknown>, ok: string) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(prev, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(prev, { error: STALE_CONTEXT });
  const key = str(f, "key");
  const id = str(f, "id");
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(key)) return done(prev, { error: COPY.ERR_VERSION_CONFLICT });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => work(db, key, id));
  } catch (e) {
    return { error: message(e), n: nAfter(prev, e) };
  }
  revalidatePath("/hari-ini");
  revalidatePath("/kasir", "layout"); // the cashier pages close a visit too (kasir/visit-next-card.tsx)
  return done(prev, { ok });
}

export async function checkInAction(prev: VisitState, f: FormData): Promise<VisitState> {
  return write(prev, f, (db, key, id) => checkIn(db, key, id), "Pasien dicatat datang.");
}
export async function checkInFriendsAction(prev: VisitState, f: FormData): Promise<VisitState> {
  return write(prev, f, (db, key, id) => checkInFriends(db, key, id).catch((e: unknown) => {
    // the answer stands at one row but may be about another of them
    if ((e as { reason?: string })?.reason === "already_open") (e as { reason?: string }).reason = "friend_open";
    throw e;
  }), "Semua dicatat datang.");
}
// `untouched`: the question was drawn for a visit nobody started, so why it is closed has to be said (0574); "served" is the usual closing.
const LEFT: readonly string[] = ["long_wait", "changed_mind", "other"] satisfies LeftReason[];
export async function closeVisitAction(prev: VisitState, f: FormData): Promise<VisitState> {
  const reason = str(f, "reason");
  if (LEFT.includes(reason)) return write(prev, f, (db, key, id) => leaveVisit(db, key, id, reason as LeftReason), "Dicatat pulang sebelum dilayani.");
  if (reason !== "served" && (reason !== "" || str(f, "untouched") === "1")) return stay(prev, { error: COPY.left_reason });
  return write(prev, f, (db, key, id) => closeVisit(db, key, id), "Kunjungan ditutup.");
}
const CANCEL: readonly string[] = ["wrong_patient", "not_here", "other"] satisfies CancelReason[];
export async function cancelArrivalAction(prev: VisitState, f: FormData): Promise<VisitState> {
  const reason = str(f, "reason");
  if (!CANCEL.includes(reason)) return stay(prev, { error: COPY.arrival_reason });
  const s = await write(prev, f, (db, key, id) => cancelArrival(db, key, id, reason as CancelReason), "Kedatangan dibatalkan.");
  if (s.ok) {
    revalidatePath("/antrean");
    revalidatePath("/jadwal", "layout");
  }
  return s;
}
export async function joinVisitAction(prev: VisitState, f: FormData): Promise<VisitState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  const s = await write(prev, f, (db, key, id) => joinVisit(db, key, visit, id), "Janji digabung ke kunjungan ini.");
  if (s.ok) revalidatePath("/jadwal", "layout");
  return s;
}
// The question of Tutup Kunjungan reads it when it opens (rule 111, CLINICAL-04): the doctor who has not signed and what was paid and not done.
// A warning only: the visit can close with either, so a failed read is said and never holds the closing back.
export async function closingOpenAction(id: string): Promise<ClosingOpen | null> {
  const rc = await requestContext();
  if (rc.kind !== "ok" || typeof id !== "string" || !UUID.test(id)) return null;
  try {
    return await withTenantContext(await appPool(), rc.active.context, (db) => closingOpen(db, id));
  } catch (e) {
    if (!(e instanceof CommandError)) logFailure("hari-ini: closing read failed", e);
    return null;
  }
}
