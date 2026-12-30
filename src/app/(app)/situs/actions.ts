"use server";
// Situs Klinik actions (PR-64, PR-65, UX-50; T-123).
// Every action verifies session + active tenant context + staleContext(FormData) before touching DB.
import { revalidatePath } from "next/cache";
import { wholeOf } from "../../../lib/form";
import {
  approvePublicWebReview,
  checklist,
  getSiteAdminView,
  publishPublicSite,
  savePublicWebField,
  saveSiteSettings,
  unpublishPublicSite,
  validSlug,
} from "../../../modules/public-site";
import { wordsRefused } from "../../../modules/public-site/rules/rules";
import { checkPublicImage, PUBLIC_MEDIA_MAX_BYTES, PublicMediaError, putSiteMedia, removeSiteMedia } from "../../../modules/public-site/media";
import { MEDIA_REASON, MESSAGES, runAction, type SitusActionState } from "./run";

export type { SitusActionState };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
export async function saveSiteSettingsAction(
  _prev: SitusActionState,
  f: FormData,
): Promise<SitusActionState> {
  const slug = String(f.get("slug") ?? "").trim().toLowerCase();
  const brandName = String(f.get("brandName") ?? "").trim();
  const oneLine = String(f.get("oneLine") ?? "").trim() || null;
  const showTreatments = f.get("showTreatments") === "on";
  const showBranches = f.get("showBranches") === "on";
  const showDoctors = f.get("showDoctors") === "on";
  const tariffListAllowed = f.get("tariffListAllowed") === "on";
  const doctorTitlesAllowed = f.get("doctorTitlesAllowed") === "on";

  if (!validSlug(slug)) return { error: "Alamat situs hanya boleh huruf kecil, angka, dan tanda hubung, dan bukan nama yang dipakai sistem." };
  if (brandName.length < 2 || brandName.length > 120) return { error: "Nama klinik harus 2 sampai 120 huruf." };

  const res = await runAction(f, async (db) => {
    // Once saved, the name changes only in Alamat Situs: a form left open must not put the old one back.
    const stored = (await getSiteAdminView(db)).site;
    await saveSiteSettings(db, {
      slug: stored?.slug ?? slug,
      brandName,
      accentHex: stored?.accentHex ?? null, // chosen in Tampilan (tampilan/actions.ts)
      heroPhoto: null,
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
  // A new picture comes prepared by the browser (1120 px, no camera data). Without one the stored photo stays, unless "Hapus foto" is ticked.
  const file = f.get("file");
  const picture = file instanceof Blob && file.size > 0 ? file : null;
  const remove = !picture && f.get("removePhoto") === "on";
  const stored = String(f.get("heroPhoto") ?? "").trim();
  const shown = Boolean(picture || (stored && !remove));
  const heroAlt = shown ? String(f.get("heroAlt") ?? "").trim() : "";
  const caption = shown ? String(f.get("caption") ?? "").trim() : "";

  if (!UUID.test(itemId)) return { error: MESSAGES.ERR_NOT_FOUND };
  if (!/^[a-z0-9][a-z0-9-]{0,127}$/.test(publicSlug)) return { error: "Alamat halaman hanya boleh huruf kecil, angka, dan tanda hubung." };
  if (purpose.length < 3) return { error: "Tujuan tindakan minimal 3 huruf." };
  if (performedBy.length < 2) return { error: "Isi pelaksana tindakan." };

  const sessions = sessionsRaw ? wholeOf(sessionsRaw) : null;
  const intervalDays = intervalRaw ? wholeOf(intervalRaw) : null;
  if (sessions !== null && (!Number.isSafeInteger(sessions) || sessions < 1 || sessions > 50)) {
    return { error: "Jumlah sesi harus 1 sampai 50." };
  }
  if (intervalDays !== null && (!Number.isSafeInteger(intervalDays) || intervalDays < 1 || intervalDays > 365)) {
    return { error: "Jarak antar sesi harus 1 sampai 365 hari." };
  }
  if (shown && heroAlt.length < 3) return { error: "Tulis apa yang terlihat di foto. Pembaca layar membacakannya." };
  const violations = wordsRefused({ name: "", purpose, performedBy, downtime, contraindications: null, preparation: null, heroAlt, caption, priceNote, publishPrice });
  if (violations.length > 0) return { error: "Belum tersimpan. Kata ini tidak boleh ada di situs klinik:", violations };
  if (picture && picture.size > PUBLIC_MEDIA_MAX_BYTES) return { error: MEDIA_REASON.size };
  const bytes = picture ? Buffer.from(await picture.arrayBuffer()) : null;

  const res = await runAction(f, async (db) => {
    const heroPhoto = bytes ? (await putSiteMedia(db, "treatment", bytes)).ref : remove ? "" : stored || null;
    await savePublicWebField(db, {
      itemId,
      publicSlug,
      published,
      publishPrice,
      purpose,
      performedBy,
      downtime,
      sessions,
      intervalDays: intervalDays ?? 0,
      priceNote,
      heroPhoto,
      heroAlt,
      caption,
    });
    return { ok: "Teks perawatan tersimpan. Teks atau foto yang berubah perlu ditinjau sebelum terbit." };
  });
  if (bytes && res.error === MESSAGES.ERR_NOT_FOUND) return { error: "Simpan identitas situs terlebih dahulu, baru unggah foto." };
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
  const res = await runAction(f, async (db): Promise<SitusActionState> => {
    const s = (await getSiteAdminView(db)).services.find((x) => x.itemId === itemId);
    const violations = s?.webField ? wordsRefused({ ...s.webField, name: s.name, contraindications: s.contraindications, preparation: s.preparation ?? null }) : [];
    if (violations.length > 0) return { error: "Teks ini belum bisa disetujui. Kata ini tidak boleh ada di situs klinik:", violations };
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
    return { ok: `Situs klinik diterbitkan (versi ${out.version}).` };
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
export async function uploadSiteMediaAction(_prev: SitusActionState, f: FormData): Promise<SitusActionState> {
  const kind = String(f.get("kind") ?? "");
  const file = f.get("file");
  if (kind !== "hero" && kind !== "logo") return { error: MESSAGES.ERR_INVALID_INPUT };
  if (!(file instanceof Blob) || file.size === 0) return { error: "Pilih gambar terlebih dahulu." };
  if (file.size > PUBLIC_MEDIA_MAX_BYTES) return { error: MEDIA_REASON.size };
  const bytes = Buffer.from(await file.arrayBuffer());
  // The copy for phones comes with the photo from the same form; without it phones load the photo itself.
  const copy = f.get("small");
  const small = kind === "hero" && copy instanceof Blob && copy.size > 0 && copy.size <= PUBLIC_MEDIA_MAX_BYTES ? Buffer.from(await copy.arrayBuffer()) : null;
  try {
    checkPublicImage(bytes);
    if (small) checkPublicImage(small);
  } catch (e) {
    return { error: MEDIA_REASON[(e as PublicMediaError).reason ?? ""] ?? MESSAGES.ERR_INVALID_INPUT };
  }
  const res = await runAction(f, async (db) => {
    await putSiteMedia(db, kind, bytes);
    if (small) await putSiteMedia(db, "hero_small", small);
    return { ok: kind === "hero" ? "Foto utama tersimpan. Tampil di situs setelah Terbitkan." : "Logo tersimpan. Tampil di situs setelah Terbitkan." };
  });
  if (res.error === MESSAGES.ERR_NOT_FOUND) return { error: "Simpan identitas situs terlebih dahulu." };
  if (res.ok) revalidatePath("/situs");
  return res;
}

export async function removeSiteMediaAction(_prev: SitusActionState, f: FormData): Promise<SitusActionState> {
  const kind = String(f.get("kind") ?? "");
  if (kind !== "hero" && kind !== "logo") return { error: MESSAGES.ERR_INVALID_INPUT };
  const seen = String(f.get("seen") ?? "").trim() || null;
  const res = await runAction(f, async (db) => {
    await removeSiteMedia(db, kind, seen);
    return {
      ok: kind === "hero"
        ? "Foto utama dihapus. Situs berubah setelah diterbitkan lagi."
        : "Logo dihapus. Situs berubah setelah diterbitkan lagi.",
    };
  }, { ERR_CONFLICT: "Gambar ini sudah diganti. Muat ulang halaman, lalu periksa lagi." });
  if (res.ok) revalidatePath("/situs");
  return res;
}
