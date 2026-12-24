"use server";
// Situs Klinik actions (PR-64, PR-65, UX-50; T-123).
// Every action verifies session + active tenant context + staleContext(FormData) before touching DB.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import {
  approvePublicWebReview,
  checklist,
  publishPublicSite,
  savePublicWebField,
  saveSiteSettings,
  unpublishPublicSite,
  validSlug,
} from "../../../modules/public-site";
import { checkPublicImage, PUBLIC_MEDIA_MAX_BYTES, PublicMediaError, putSiteMedia } from "../../../modules/public-site/media";

export type SitusActionState = {
  error?: string;
  ok?: string;
  violations?: string[];
};

const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengelola situs klinik.",
  ERR_INVALID_INPUT: "Isian belum benar. Periksa lagi alamat, tautan, dan teksnya.",
  ERR_SLUG_IMMUTABLE: "Alamat situs tidak dapat diubah setelah pertama kali diterbitkan.",
  ERR_SLUG_TAKEN: "Alamat situs sudah digunakan klinik lain. Pilih alamat lain.",
  ERR_SLUG_RESERVED: "Alamat ini tidak bisa dipakai. Pilih alamat lain.",
  ERR_GATE_CLOSED: "Isi situs belum diaktifkan oleh Owner di Kepatuhan, atau masa berlakunya sudah habis.",
  ERR_NOT_FOUND: "Data situs atau layanan tidak ditemukan.",
  ERR_CONFLICT: "Teks atau layanan ini berubah setelah Anda membukanya. Muat ulang halaman, lalu periksa lagi.",
  ERR_INVALID_SNAPSHOT: "Isi situs belum lolos pemeriksaan aturan Permenkes 1787/2010, tinjauan klinis, atau harga.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
// The site definers raise "ERR_CODE: detail" (0136, 0145, 0173) and arrive as plain database errors; a refusal by the database is always
// rolled back, so it says why and never "belum pasti".
const CODE = /^(ERR_[A-Z_]+):/;

async function runAction(
  f: FormData,
  fn: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<SitusActionState>,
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
    if (code) return { error: MESSAGES[code] ?? "Belum tersimpan. Periksa isian lalu coba lagi." };
    return { error: "Belum pasti tersimpan. Muat ulang halaman untuk melihat keadaannya." };
  }
}

export async function saveSiteSettingsAction(
  _prev: SitusActionState,
  f: FormData,
): Promise<SitusActionState> {
  const slug = String(f.get("slug") ?? "").trim().toLowerCase();
  const brandName = String(f.get("brandName") ?? "").trim();
  const accentHex = String(f.get("accentHex") ?? "").trim() || null;
  const heroPhoto = String(f.get("heroPhoto") ?? "").trim() || null;
  const oneLine = String(f.get("oneLine") ?? "").trim() || null;
  const showTreatments = f.get("showTreatments") === "on";
  const showBranches = f.get("showBranches") === "on";
  const showDoctors = f.get("showDoctors") === "on";
  const tariffListAllowed = f.get("tariffListAllowed") === "on";
  const doctorTitlesAllowed = f.get("doctorTitlesAllowed") === "on";

  if (!validSlug(slug)) return { error: "Alamat situs hanya boleh huruf kecil, angka, dan tanda hubung, dan bukan nama yang dipakai sistem." };
  if (brandName.length < 2 || brandName.length > 120) return { error: "Nama klinik harus 2 sampai 120 huruf." };
  if (accentHex && !/^#[0-9a-f]{6}$/i.test(accentHex)) return { error: "Warna aksen harus tanda # diikuti 6 angka atau huruf A sampai F, contoh #007AFF." };

  const res = await runAction(f, async (db) => {
    await saveSiteSettings(db, {
      slug,
      brandName,
      accentHex,
      heroPhoto,
      oneLine,
      showTreatments,
      showBranches,
      showDoctors,
      tariffListAllowed,
      doctorTitlesAllowed,
    });
    return { ok: "Pengaturan situs klinik tersimpan." };
  });
  if (res.ok) revalidatePath("/situs");
  return res;
}

export async function saveWebFieldAction(
  _prev: SitusActionState,
  f: FormData,
): Promise<SitusActionState> {
  const itemId = String(f.get("itemId") ?? "").trim();
  const publicSlug = String(f.get("publicSlug") ?? "").trim().toLowerCase();
  const published = f.get("published") === "on";
  const publishPrice = f.get("publishPrice") === "on";
  const purpose = String(f.get("purpose") ?? "").trim();
  const performedBy = String(f.get("performedBy") ?? "").trim();
  const downtime = String(f.get("downtime") ?? "").trim() || null;
  const sessionsRaw = String(f.get("sessions") ?? "").trim();
  const intervalRaw = String(f.get("intervalDays") ?? "").trim();
  const priceNote = String(f.get("priceNote") ?? "").trim() || null;
  const heroPhoto = String(f.get("heroPhoto") ?? "").trim() || null;
  const heroAlt = String(f.get("heroAlt") ?? "").trim() || null;
  const caption = String(f.get("caption") ?? "").trim() || null;

  if (!UUID.test(itemId)) return { error: MESSAGES.ERR_NOT_FOUND };
  if (!/^[a-z0-9][a-z0-9-]{0,127}$/.test(publicSlug)) return { error: "Alamat halaman hanya boleh huruf kecil, angka, dan tanda hubung." };
  if (purpose.length < 3) return { error: "Tujuan tindakan minimal 3 huruf." };
  if (performedBy.length < 2) return { error: "Isi pelaksana tindakan." };

  const sessions = sessionsRaw ? Number.parseInt(sessionsRaw, 10) : null;
  const intervalDays = intervalRaw ? Number.parseInt(intervalRaw, 10) : null;
  if (sessions !== null && (!Number.isSafeInteger(sessions) || sessions < 1 || sessions > 50)) {
    return { error: "Jumlah sesi harus 1 sampai 50." };
  }
  if (intervalDays !== null && (!Number.isSafeInteger(intervalDays) || intervalDays < 1 || intervalDays > 365)) {
    return { error: "Jarak antar sesi harus 1 sampai 365 hari." };
  }

  const res = await runAction(f, async (db) => {
    await savePublicWebField(db, {
      itemId,
      publicSlug,
      published,
      publishPrice,
      purpose,
      performedBy,
      downtime,
      sessions,
      intervalDays,
      priceNote,
      heroPhoto,
      heroAlt,
      caption,
    });
    return { ok: "Teks perawatan tersimpan. Teks yang berubah perlu ditinjau sebelum terbit." };
  });
  if (res.ok) {
    revalidatePath("/situs");
    revalidatePath(`/situs/perawatan/${itemId}`);
  }
  return res;
}

export async function approveWebReviewAction(
  _prev: SitusActionState,
  f: FormData,
): Promise<SitusActionState> {
  const itemId = String(f.get("itemId") ?? "").trim();
  const expectedVersionRaw = String(f.get("expectedVersion") ?? "").trim();
  const expectedArtifactSha = String(f.get("expectedArtifactSha") ?? "").trim().toLowerCase();
  const expectedVersion = Number.parseInt(expectedVersionRaw, 10);

  if (!UUID.test(itemId)) return { error: MESSAGES.ERR_NOT_FOUND };
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || !SHA256.test(expectedArtifactSha)) {
    return { error: MESSAGES.ERR_CONFLICT };
  }
  const res = await runAction(f, async (db) => {
    await approvePublicWebReview(db, itemId, {
      version: expectedVersion,
      artifactSha256: expectedArtifactSha,
    });
    return { ok: "Teks perawatan disetujui." };
  });
  if (res.ok) {
    revalidatePath("/situs");
    revalidatePath(`/situs/perawatan/${itemId}`);
  }
  return res;
}

export async function publishSiteAction(
  _prev: SitusActionState,
  f: FormData,
): Promise<SitusActionState> {
  const res = await runAction(f, async (db) => {
    const out = await publishPublicSite(db);
    if (!out.ok) {
      if (out.reason === "counsel_evidence") return { error: MESSAGES.ERR_GATE_CLOSED };
      if (out.reason === "no_branch") return { error: "Minimal satu cabang harus berada dalam masa tayang di situs." };
      if (out.reason === "no_contact") return { error: "Isi nomor WhatsApp cabang dulu di Data Cabang. Kebijakan Privasi harus menyebut kontak yang bisa dihubungi." };
      if (out.reason === "slug") return { error: "Alamat situs belum benar. Pakai huruf kecil, angka, dan tanda hubung." };
      if (out.reason === "invalid_media") return { error: "Foto utama tidak dapat dipakai. Hubungi KlinikMu untuk memeriksa foto situs." };
      // F2-08 (a): group the refusal under the four checklist headings (rules.ts CHECKLIST), naming the page (the
      // treatment slug, or brand / oneLine) and the phrase. Every RuleId belongs to one heading.
      const byPage = new Map<string, typeof out.violations>();
      for (const v of out.violations) {
        const page = v.field.includes(".") ? v.field.slice(0, v.field.indexOf(".")) : v.field === "brand" ? "Nama klinik" : v.field === "oneLine" ? "Ringkasan satu baris" : v.field;
        byPage.set(page, [...(byPage.get(page) ?? []), v]);
      }
      return {
        error: "Situs belum diterbitkan, karena masih ada temuan aturan Permenkes 1787/2010 atau tinjauan klinis.",
        violations: checklist([...byPage].map(([name, violations]) => ({ name, violations })))
          .filter((c) => !c.pass)
          .map((c) => `${c.label} ✗ ${c.failing.join("; ")}`),
      };
    }
    return { ok: `Situs klinik diterbitkan (versi ${out.version}) di /${out.slug}.` };
  });
  if (res.ok) revalidatePath("/situs");
  return res;
}

export async function unpublishSiteAction(
  _prev: SitusActionState,
  f: FormData,
): Promise<SitusActionState> {
  const res = await runAction(f, async (db) => {
    await unpublishPublicSite(db);
    return { ok: "Situs klinik diturunkan. Alamatnya tetap milik klinik Anda." };
  });
  if (res.ok) revalidatePath("/situs");
  return res;
}

// HYG-AUDIT-10 (PR-64, G-29): Unggah Foto Utama / Unggah Logo. The browser has already re-encoded the image (no EXIF, ≤ 2048 px); the
// module sniffs it again, stores it (database or the configured object store) and points the site at it, audited. Content-addressed:
// sending the same image again changes nothing, so no idempotency key is needed. The image goes live with the next Terbitkan.
const MEDIA_REASON: Record<string, string> = {
  size: "Ukuran gambar maksimal 5 MB.",
  type: "Gunakan gambar JPEG, PNG, atau WebP. Logo SVG belum didukung.",
  exif: "Gambar masih membawa data kamera atau lokasi. Pilih ulang gambarnya di halaman ini.",
  storage: "Gambar ini belum bisa dipakai, karena tempat penyimpanan berkasnya sedang tidak tersedia. Hubungi KlinikMu.",
};
export async function uploadSiteMediaAction(_prev: SitusActionState, f: FormData): Promise<SitusActionState> {
  const kind = String(f.get("kind") ?? "");
  const file = f.get("file");
  if (kind !== "hero" && kind !== "logo") return { error: MESSAGES.ERR_INVALID_INPUT };
  if (!(file instanceof Blob) || file.size === 0) return { error: "Pilih gambar terlebih dahulu." };
  if (file.size > PUBLIC_MEDIA_MAX_BYTES) return { error: MEDIA_REASON.size };
  const bytes = Buffer.from(await file.arrayBuffer());
  try {
    checkPublicImage(bytes);
  } catch (e) {
    return { error: MEDIA_REASON[(e as PublicMediaError).reason ?? ""] ?? MESSAGES.ERR_INVALID_INPUT };
  }
  const res = await runAction(f, async (db) => {
    await putSiteMedia(db, kind, bytes);
    return { ok: kind === "hero" ? "Foto utama tersimpan. Tampil di situs setelah Terbitkan." : "Logo tersimpan. Tampil di situs setelah Terbitkan." };
  });
  if (res.error === MESSAGES.ERR_NOT_FOUND) return { error: "Simpan identitas situs terlebih dahulu." };
  if (res.ok) revalidatePath("/situs");
  return res;
}
