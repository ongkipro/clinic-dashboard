// Persetujuan Dokter copy (PR-66).
import type { DoctorConsents, DoctorRow } from "./data";
import type { NoProposal } from "../../../../modules/public-site";

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const when = (iso: string) => `${fmt.format(new Date(iso))} WIB`;

// What keeps every consented doctor off the public site, or null (a doctor cannot read the settings). Mirrors public_doctors_by_slug (0138).
export function siteNote(site: DoctorConsents["site"]): string | null {
  if (!site) return "Data tampil setelah klinik menerbitkan situs dan menyalakan bagian Dokter.";
  if (!site.published) return "Situs belum terbit, jadi belum ada dokter yang tampil. Persetujuan tetap bisa dicatat dari sekarang.";
  if (!site.showDoctors) return "Bagian Dokter di Situs Klinik masih mati, jadi belum ada dokter yang tampil. Nyalakan di tab Identitas: Tampilkan halaman Dokter.";
  if (site.counsel === "none") return "Isi situs belum diaktifkan Owner atau masanya habis, jadi belum ada dokter yang tampil. Aktifkan di Kepatuhan, lalu terbitkan versi baru.";
  if (site.counsel === "renewed") return "Isi situs sudah diaktifkan ulang. Terbitkan versi baru di Situs Klinik supaya dokter tampil lagi.";
  return null;
}

// What keeps this one doctor off the site although they consented, or null.
export function doctorNote(x: DoctorRow): string | null {
  if (!x.isDoctor) return "Sudah bukan dokter aktif, jadi tidak tampil di situs.";
  if (!x.branchLive) return "Cabang praktiknya belum dalam masa tayang di situs, jadi belum tampil.";
  return null;
}

// "dr. Nadia Santoso, Sp.DVE" → "dr-nadia-santoso-sp-dve": a first suggestion for the page address.
export const suggestSlug = (name: string) =>
  name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 60).replace(/-+$/, "");

/** Under "Jadwal praktik" when the roster gives no text to fill in. "empty" also stands for somebody who is away all four weeks, so it does not say why. */
export const NO_PROPOSAL: Record<NoProposal, string> = {
  unreadable: "Jadwal Praktik dokter ini tidak bisa dibaca dengan peran Anda.",
  elsewhere: "Dokter ini juga praktik di cabang lain. Jadwal lengkapnya hanya bisa dibaca Owner, Admin Pusat, atau dokter itu sendiri.",
  empty: "Tidak ada jadwal praktik 4 minggu ke depan di cabang yang tampil di situs.",
  irregular: "Jadwal Praktik 4 minggu ke depan belum berpola tetap setiap minggu. Tulis jadwalnya sendiri.",
  long: "Jadwal Praktik terlalu panjang untuk kolom ini. Tulis ringkasannya, paling banyak 240 huruf.",
};
