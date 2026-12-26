// What KlinikMu does next with a clinic's domain, in one or two sentences. The database says which step it is (site_domain_step, 0426).
import type { SiteDomainAdapter } from "../../../modules/public-site/hosts";
import type { ConsoleDomain } from "../../../modules/public-site/domains/db";

/** 20 widgets of 10 names on the free plan of Turnstile, less the two names of KlinikMu. */
export const SLOTS = { max: 198, warn: 150 };

export function nextStep(d: ConsoleDomain, mode: SiteDomainAdapter): string {
  const widget = d.slot === null ? "Turnstile" : `widget Turnstile nomor ${d.slot}`;
  const refused = d.provider_error?.startsWith("refused");
  switch (d.step) {
    case "record":
      return mode === "cloudflare" ? (refused ? `Cloudflare menolak permintaan (${d.provider_error}). Periksa token dan kuota, lalu periksa ulang.` : `Tambahkan ${d.domain} ke ${widget}.`)
        : `Buat custom hostname ${d.name} di Cloudflare, tunggu sertifikatnya aktif, lalu tambahkan ${d.domain} ke ${widget}.`;
    case "confirm": return d.mine ? "Menunggu orang lain di tim memastikannya." : "Lihat sendiri di Cloudflare, lalu pastikan.";
    case "clean": return `Hapus ${d.name} dari Custom Hostnames dan ${d.domain} dari ${widget}, bila tidak dipakai lagi.`;
    case "look": return d.state === "checking" && d.slot === null ? "Semua widget Turnstile penuh. Bersihkan domain yang sudah dilepas; domain ini lalu mendapat tempat sendiri."
      : d.reason === "name_taken" ? "Dua klinik mengaku memiliki domain ini. Hubungi keduanya." : d.reason === "blocked" ? "Cloudflare menahan nama ini. Minta klinik melepas zone hold, lalu periksa ulang."
      : refused ? `Cloudflare menolak permintaan (${d.provider_error}). Periksa token dan kuota.` : "Situs sudah kembali ke subdomain. Kabari klinik apa yang harus diperbaiki.";
    default: return d.state === "waiting" ? "Klinik memasang data TXT. Datanya tampil di Situs Klinik, Alamat Situs, milik klinik itu." : d.state === "checking" ? (d.reason === "certificate" ? "Cloudflare membuat sertifikat." : "Klinik memperbaiki DNS, sistem memeriksa sendiri.")
      : d.state === "failed" ? "Klinik memperbaiki DNS, lalu memeriksa lagi." : d.state === "removed" ? (d.stop_note ? `Alasan: ${d.stop_note}` : "Tidak ada.") : "Tidak ada.";
  }
}
