"use server";
// Foto & Bandingkan actions (HYG-AUDIT-43, PR-32, CLIN-015): Ambil Foto, Hapus Foto and Bandingkan. Each refuses a form rendered in another
// context first (HYG-009 B2-1) and lets the database decide role, branch and visit (media_add / media_remove / media_compare). Writes carry
// the form's idempotency key; after an unknown outcome the key stays (nAfter, kasir/retry.ts) and the panel keeps the same prepared bytes,
// so a retry replays the stored answer instead of adding the photo twice. Nothing clinical and no bytes are logged: errors carry names only.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { addMedia, compareMedia, type Comparison, type IntimateTerms, type PhotoAngle, type PhotoArea, removeMedia } from "../../../../modules/clinical/media/media";
import { sniff } from "../../../../modules/clinical/media/image";
import { MEDIA_MAX_BYTES, PHOTO_ANGLES, PHOTO_AREAS, THUMB_MAX_BYTES } from "../../../../modules/clinical/schema";
import { SESSION_LOCKED, STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { consentActive } from "../../../../modules/patients/consents/consents";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";
import { HOST_PATH, NO_CONSENT } from "./labels";

// `values`: what the refused form held, its defaults again after React's form reset.
export type MediaState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
export type CompareState = { error?: string; result?: Comparison; values?: Record<string, string> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah foto ini di cabang aktif.",
  ERR_NOT_FOUND: "Foto atau kunjungan tidak ditemukan di cabang aktif. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Kunjungan sudah selesai atau pemeriksaannya sudah ditandatangani; foto tidak dapat diubah.",
  ERR_INVALID_INPUT: "Foto tidak dapat dibaca. Ambil ulang fotonya (JPEG atau PNG, maksimal 5 MB).",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak melayani kunjungan.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const REASON_COPY: Record<string, string> = {
  reason: "Tulis alasan menghapus (3–500 huruf).",
  visit_closed: "Kunjungan sudah selesai; foto baru tidak dapat ditambahkan.",
  examination_signed: "Foto ini bagian dari pemeriksaan yang sudah ditandatangani dan tidak dapat dihapus.",
  // media_add (0164): the consent was withdrawn between the action's read and the insert, or the visit belongs to another patient.
  no_photo_consent: NO_CONSENT,
  bc_face_only: "Peran Anda hanya mengambil foto wajah. Minta dokter atau perawat untuk foto lain.",
  intimate: "Lengkapi persetujuan lisan, wajah tidak terlihat, dan pendamping sebelum menyimpan foto area pribadi.",
  intimate_doctor: "Foto area pribadi hanya atas permintaan dokter. Pemeriksaan dokter untuk kunjungan ini belum dimulai.",
  exif: "Foto masih membawa data kamera atau lokasi. Ambil ulang lewat tombol Ambil Foto di halaman ini.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const file = (f: FormData, k: string) => {
  const v = f.get(k);
  return v instanceof Blob && v.size > 0 ? v : null;
};
function message(e: unknown) {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return REASON_COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("foto: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Kirim ulang untuk memastikan; foto tidak akan tercatat dua kali.";
}
// A refusal before any command (bad input, stale page) is a known answer: the form gets a fresh key.
const refuse = (p: MediaState, error: string): MediaState => ({ error, n: (p.n ?? 0) + 1 });

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function write(p: MediaState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<string | null>): Promise<MediaState> {
  const key = str(f, "key");
  const path = str(f, "path");
  if (!UUID.test(key) || !HOST_PATH.test(path)) return refuse(p, COPY.ERR_INVALID_INPUT);
  const rc = await requestContext();
  // In place (HYG-AUDIT-120): the photo, and text typed elsewhere on the sheet, stay on the page; the key too, nothing reached the database.
  if (rc.kind === "redirect" && rc.to === "/terkunci") return { error: SESSION_LOCKED, n: p.n ?? 0 };
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return refuse(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return refuse(p, STALE_CONTEXT);
  try {
    const refusal = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
    if (refusal) return refuse(p, refusal);
  } catch (e) {
    return { error: message(e), n: nAfter(p, e) };
  }
  revalidatePath(path);
  return { ok, n: (p.n ?? 0) + 1 };
}

// Ambil Foto: the browser's re-encoded image (WebP or JPEG, no EXIF) and its thumbnail; the server sniffs both from their bytes again.
// The clinical_photo consent is read first (consent_active; the PR-4 ledger): without it nothing is stored.
export async function uploadAction(p: MediaState, f: FormData): Promise<MediaState> {
  const visit = str(f, "visit");
  const patient = str(f, "patient");
  const angle = str(f, "angle") as PhotoAngle;
  const area = str(f, "area") as PhotoArea;
  const full = file(f, "full");
  const thumb = file(f, "thumb");
  if (!UUID.test(visit) || !UUID.test(patient) || !PHOTO_ANGLES.includes(angle)) return refuse(p, COPY.ERR_NOT_FOUND);
  if (!PHOTO_AREAS.includes(area)) return refuse(p, "Pilih yang terlihat di foto.");
  const companion = str(f, "companion");
  const ready = str(f, "agreed") === "1" && str(f, "no_face") === "1" && (companion === "present" || companion === "declined");
  if (area === "intimate" && !ready) return refuse(p, REASON_COPY.intimate);
  const intimate = area === "intimate" ? ({ agreed: true, no_face: true, companion } as IntimateTerms) : undefined;
  if (!full || full.size > MEDIA_MAX_BYTES || (thumb && thumb.size > THUMB_MAX_BYTES)) return refuse(p, COPY.ERR_INVALID_INPUT);
  const bytes = Buffer.from(await full.arrayBuffer());
  const small = thumb ? Buffer.from(await thumb.arrayBuffer()) : undefined;
  const ext = ({ "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" } as Record<string, string>)[sniff(bytes)?.contentType ?? ""] ?? "bin";
  return write(p, f, area === "intimate" ? "Foto tersimpan. Hanya dokter yang menangani dan Penanggung Jawab Klinik yang dapat membukanya." : "Foto tersimpan.", async (db, key) => {
    if (!(await consentActive(db, patient, "clinical_photo"))) return NO_CONSENT;
    await addMedia(db, key, { visitId: visit, kind: "photo", angle, fileName: `foto-${angle}.${ext}`, bytes, thumb: small, area, intimate });
    return null;
  });
}

// Hapus Foto: hidden with a reason, never deleted (media_remove; history kept). The uploader or a facility head of the branch.
export async function removeAction(p: MediaState, f: FormData): Promise<MediaState> {
  const r = await remove(p, f);
  return r.error ? { ...r, values: { reason: str(f, "reason") } } : r; // after an unknown outcome the kept key needs the same reason
}
async function remove(p: MediaState, f: FormData): Promise<MediaState> {
  const media = str(f, "media");
  const reason = str(f, "reason");
  if (!UUID.test(media)) return refuse(p, COPY.ERR_NOT_FOUND);
  if (reason.length < 3 || reason.length > 500) return refuse(p, REASON_COPY.reason);
  return write(p, f, "Foto dihapus dari tampilan. Riwayatnya tetap tersimpan.", async (db, key) => {
    await removeMedia(db, key, media, reason);
    return null;
  });
}

// Bandingkan: a read (audited media_compared); no key.
export async function compareAction(_p: CompareState, f: FormData): Promise<CompareState> {
  const a = str(f, "a");
  const b = str(f, "b");
  if (!UUID.test(a) || !UUID.test(b) || a === b) return { error: "Pilih dua foto yang berbeda." };
  const rc = await requestContext();
  if (rc.kind === "redirect" && rc.to === "/terkunci") return { error: SESSION_LOCKED, values: { a, b } };
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    return { result: await withTenantContext(await appPool(), rc.active.context, (db) => compareMedia(db, a, b)) };
  } catch (e) {
    if (e instanceof CommandError) return { error: e.code === "ERR_INVALID_INPUT" ? "Hanya dua foto pasien yang sama yang dapat dibandingkan." : "Foto tidak dapat dibandingkan saat ini. Muat ulang halaman." };
    console.error("foto: compare failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Foto tidak dapat dibandingkan saat ini. Muat ulang halaman." };
  }
}
