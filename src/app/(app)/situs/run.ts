// One action of Situs Klinik inside the clinic of the session: context, transaction and the refusals in words. Shared by actions.ts and tampilan/actions.ts.
import "server-only";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { CLINIC_CLOSED } from "../../../lib/refusal-text";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { PublicMediaError } from "../../../modules/public-site/media";

export type SitusActionState = {
  error?: string;
  ok?: string;
  violations?: string[];
};

export const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengelola situs klinik.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_INVALID_INPUT: "Isian belum benar. Periksa lagi alamat, tautan, dan teksnya.",
  ERR_SLUG_IMMUTABLE: "Alamat situs tidak dapat diubah setelah pertama kali diterbitkan.",
  ERR_SLUG_INVALID: "Alamat situs berisi 3 sampai 63 huruf kecil, angka, atau tanda hubung.",
  ERR_SLUG_TAKEN: "Alamat situs sudah digunakan klinik lain. Pilih alamat lain.",
  ERR_SLUG_RESERVED: "Alamat ini tidak bisa dipakai. Pilih alamat lain.",
  ERR_GATE_CLOSED: "Isi situs belum diaktifkan oleh Owner di Kepatuhan, atau masa berlakunya sudah habis.",
  ERR_NOT_FOUND: "Data situs atau layanan tidak ditemukan.",
  ERR_CONFLICT: "Teks atau layanan ini berubah setelah Anda membukanya. Muat ulang halaman, lalu periksa lagi.",
  ERR_INVALID_SNAPSHOT: "Isi situs belum lolos pemeriksaan aturan Permenkes 1787/2010, tinjauan klinis, atau harga.",
};

export const MEDIA_REASON: Record<string, string> = {
  size: "Ukuran gambar maksimal 5 MB.",
  type: "Gunakan gambar JPEG, PNG, atau WebP. Logo SVG belum didukung.",
  broken: "Gambar ini rusak atau tidak lengkap. Pilih gambar lain.",
  exif: "Gambar masih membawa data kamera atau lokasi. Pilih ulang gambarnya di halaman ini.",
  storage: "Gambar ini belum bisa dipakai, karena tempat penyimpanan berkasnya sedang tidak tersedia. Hubungi KlinikMu.",
};

// The site definers raise "ERR_CODE: detail" (0136, 0145, 0173) and arrive as plain database errors; a refusal by the database is always
// rolled back, so it says why and never "belum pasti".
const CODE = /^(ERR_[A-Z_]+):/;

export async function runAction(
  f: FormData,
  fn: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<SitusActionState>,
  words: Record<string, string> = {},
): Promise<SitusActionState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: MESSAGES.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    return await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    if (e instanceof PublicMediaError && e.reason && MEDIA_REASON[e.reason]) return { error: MEDIA_REASON[e.reason] };
    const db = e as { message?: string; code?: string; constraint?: string };
    if (db.constraint === "public_web_fields_tenant_slug_key") return { error: "Alamat halaman ini sudah dipakai perawatan lain. Pilih alamat lain." };
    const code = e instanceof CommandError ? e.code : CODE.exec(db.message ?? "")?.[1] ?? (db.code === "23514" ? "ERR_INVALID_INPUT" : undefined);
    if (code === "ERR_FORBIDDEN" && /tenant lifecycle blocks capability/.test(db.message ?? "")) return { error: CLINIC_CLOSED }; // _site_actor (0136)
    if (code) return { error: words[code] ?? MESSAGES[code] ?? "Belum tersimpan. Periksa isian lalu coba lagi." };
    return { error: "Belum pasti tersimpan. Muat ulang halaman untuk melihat keadaannya." };
  }
}
