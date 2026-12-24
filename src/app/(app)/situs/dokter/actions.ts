"use server";
// Persetujuan Dokter actions (PR-66, DEC-130): Simpan Persetujuan and Tarik Persetujuan. Each refuses a form rendered in another context,
// carries the form's idempotency key (rotated after a known answer, kept after an unknown one) and lets the database decide authority:
// a doctor for themselves, the Owner for the clinic, the facility head for a doctor of their active branch, the last two with the evidence
// of the doctor's own consent.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { DoctorListingError, endDoctorConsent, MAX_DOCTOR_PHOTO_BYTES, recordDoctorConsent, RULE_LABEL, validateDoctorPublicCopy } from "../../../../modules/public-site";
import { checkPublicImage } from "../../../../modules/public-site/media";
import { nAfter } from "../../kasir/retry";
import { DOCTOR_CONSENT_WRITERS } from "./data";

export type DoctorConsentState = { error?: string; violations?: string[]; n?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak dapat mencatat persetujuan untuk dokter ini.",
  ERR_NOT_FOUND: "Dokter atau persetujuannya tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_CONFLICT: "Alamat halaman ini sudah dipakai dokter lain. Pilih alamat lain.",
  ERR_VERSION_CONFLICT: "Persetujuan dokter ini sudah berubah. Muat ulang halaman lalu periksa lagi.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const REASON: Record<string, string> = {
  invalid_public_slug: "Alamat halaman harus 2–60 huruf kecil, angka, atau tanda hubung, dan bukan kata sistem.",
  invalid_display_name: "Nama di situs harus 2–120 karakter.",
  invalid_title: "Gelar tambahan paling banyak 120 karakter.",
  invalid_schedule_summary: "Jadwal praktik harus 2–240 karakter.",
  too_many_focus_areas: "Fokus layanan paling banyak 12 baris.",
  invalid_focus_area: "Setiap fokus layanan harus 2–100 karakter.",
  invalid_photo_asset: "Foto tidak dapat dipakai. Pilih gambar JPEG, PNG, atau WebP lain.",
  public_site_required_for_photo: "Foto baru bisa disimpan setelah Situs Klinik diatur. Simpan dulu tanpa foto.",
  acknowledgement: "Tulis bukti persetujuan dokter (3–120 karakter).",
  forbidden_promotional_copy: "Teks tidak boleh berisi promosi, harga, testimoni, atau kata superlatif (Permenkes 1787/2010).",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
type Write = (db: Db, key: string) => Promise<unknown>;
// Session, context and role come first; `prepare` then reads the form and answers the write, or the refusal to show.
async function run(p: DoctorConsentState, f: FormData, prepare: (staffId: string, asDoctor: boolean) => Write | DoctorConsentState | Promise<Write | DoctorConsentState>, done: string): Promise<DoctorConsentState> {
  const stay = (error: string): DoctorConsentState => ({ error, n: p.n });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(COPY.ERR_FORBIDDEN);
  const c = rc.active.context;
  if (staleContext(f, c)) return stay(STALE_CONTEXT);
  const staffId = str(f, "staffId");
  const key = str(f, "key");
  const asDoctor = c.actingRole === "doctor";
  if (!DOCTOR_CONSENT_WRITERS.includes(c.actingRole) || (asDoctor && c.staffId !== staffId)) return stay(COPY.ERR_FORBIDDEN);
  if (!UUID.test(key) || !UUID.test(staffId)) return stay(COPY.ERR_INVALID_INPUT);
  const write = await prepare(staffId, asDoctor);
  if (typeof write !== "function") return { ...write, n: p.n };
  try {
    await withTenantContext(await appPool(), c, (db) => write(db, key));
  } catch (e) {
    const n = nAfter(p, e);
    if (e instanceof CommandError) return { error: REASON[(e instanceof DoctorListingError && e.reason) || ""] ?? COPY[e.code] ?? COPY.ERR_INVALID_INPUT, n };
    console.error("situs/dokter: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Belum pasti tersimpan. Muat ulang halaman untuk memeriksa status.", n };
  }
  revalidatePath("/situs/dokter", "layout");
  redirect(`/situs/dokter/${staffId}?ok=${done}`);
}

async function prepareConsent(f: FormData, staffId: string, asDoctor: boolean): Promise<Write | DoctorConsentState> {
  const replaces = str(f, "replaces") || null;
  if (replaces && !UUID.test(replaces)) return { error: COPY.ERR_INVALID_INPUT };
  if (str(f, "agree") !== "on") return { error: "Centang pernyataan persetujuan lebih dulu." };
  const acknowledgementRef = asDoctor ? null : str(f, "acknowledgementRef");
  if (acknowledgementRef !== null && (acknowledgementRef.length < 3 || acknowledgementRef.length > 120)) return { error: REASON.acknowledgement };
  const showPhoto = str(f, "showPhoto") === "on";
  const file = f.get("photo");
  let photoBytes: Buffer | null = null;
  let photoMediaType: "image/jpeg" | "image/png" | "image/webp" | null = null;
  if (showPhoto) {
    if (!(file instanceof Blob) || file.size === 0) return { error: "Pilih foto dokter, atau matikan Tampilkan foto." };
    if (file.size > MAX_DOCTOR_PHOTO_BYTES) return { error: "Ukuran foto maksimal 512 KB." };
    photoBytes = Buffer.from(await file.arrayBuffer());
    try {
      photoMediaType = checkPublicImage(photoBytes).contentType;
    } catch {
      return { error: REASON.invalid_photo_asset };
    }
  }
  const input = {
    staffId,
    publicSlug: str(f, "publicSlug").toLowerCase(),
    displayName: str(f, "displayName"),
    title: str(f, "title") || null,
    scheduleSummary: str(f, "scheduleSummary") || null,
    focusAreas: str(f, "focusAreas").split(/\r?\n/).map((x) => x.trim()).filter(Boolean),
    showPhoto,
    photoBytes,
    photoMediaType,
    showTitleAndSip: str(f, "showTitleAndSip") === "on",
    acknowledgementRef,
  };
  const check = validateDoctorPublicCopy(input);
  if (!check.ok) {
    return { error: REASON[check.code] ?? COPY.ERR_INVALID_INPUT, violations: check.violations.length ? check.violations.map((v) => `${RULE_LABEL[v.rule]}: “${v.match}”`) : undefined };
  }
  return (db, key) => recordDoctorConsent(db, key, input, replaces);
}

export async function saveDoctorConsentAction(p: DoctorConsentState, f: FormData): Promise<DoctorConsentState> {
  return run(p, f, (staffId, asDoctor) => prepareConsent(f, staffId, asDoctor), "disetujui");
}

export async function withdrawDoctorConsentAction(p: DoctorConsentState, f: FormData): Promise<DoctorConsentState> {
  return run(p, f, (staffId, asDoctor) => (db, key) => endDoctorConsent(db, key, staffId, asDoctor ? "doctor" : "clinic"), "ditarik");
}
