"use server";
// Hari Ini actions (UX-6, PR-7, T-047): Pasien Datang and Tutup Kunjungan. Each refuses a form rendered
// in another context first (HYG-009 B2-1); the database decides authority, the check-in window and the
// close blockers. Every write carries the form's per-mount idempotency key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { checkIn, type ClosingOpen, closeVisit, closingOpen, joinVisit } from "../../../modules/visits/visits";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { nAfter } from "../kasir/retry";

export type VisitState = { error?: string; ok?: string; n?: number };

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk ini. Minta front office atau manajer cabang.",
  ERR_NOT_FOUND: "Janji atau kunjungan tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka atau sedang ditangguhkan. Hubungi Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Formulir ini sudah dikirim dengan isi lain. Muat ulang halaman, lalu periksa hasilnya.",
  not_scheduled: "Janji ini sudah dicatat datang, dipindah, atau dibatalkan di layar lain. Muat ulang halaman.",
  not_today: "Hanya janji hari ini yang dapat dicatat datang.",
  too_early: "Belum bisa dicatat datang: paling cepat 2 jam sebelum jam janji.",
  already_open: "Pasien ini sudah di klinik dengan kunjungan yang masih berjalan. Pilih Gabungkan supaya janji ini ikut kunjungan itu.",
  other_visit: "Kunjungan pasien ini sudah berubah. Muat ulang halaman.",
  already_closed: "Kunjungan ini sudah ditutup.",
  unbilled_addition: "Belum bisa ditutup: tindakan tambahan belum ditagih.",
  unbilled_treatment: "Belum bisa ditutup: tindakan yang sudah dikerjakan belum ditagih. Buat tagihannya di Kasir.",
  unbilled_product: "Belum bisa ditutup: produk yang sudah diserahkan belum ditagih. Buat tagihannya di Kasir.",
  unpaid_bill: "Belum bisa ditutup: tagihan belum lunas.",
  consultation_fee_due: "Belum bisa ditutup: biaya konsultasi belum ditagih di Kasir.",
  pending_dispensing: "Belum bisa ditutup: obat belum diserahkan.",
  pending_treatment: "Belum bisa ditutup: tindakan belum selesai.",
};
const done = (prev: VisitState, s: VisitState): VisitState => ({ ...s, n: (prev.n ?? 0) + 1 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("hari-ini", e);
};

async function write(prev: VisitState, f: FormData, work: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0], key: string, id: string) => Promise<unknown>, ok: string) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done(prev, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return done(prev, { error: STALE_CONTEXT });
  const key = str(f, "key");
  const id = str(f, "id");
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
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
export async function closeVisitAction(prev: VisitState, f: FormData): Promise<VisitState> {
  return write(prev, f, (db, key, id) => closeVisit(db, key, id), "Kunjungan ditutup.");
}
export async function joinVisitAction(prev: VisitState, f: FormData): Promise<VisitState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return done(prev, { error: COPY.ERR_NOT_FOUND });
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
    if (!(e instanceof CommandError)) console.error("hari-ini: closing read failed", { error: e instanceof Error ? e.name : "unknown" });
    return null;
  }
}
