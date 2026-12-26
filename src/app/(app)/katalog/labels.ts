// Katalog labels (UX-25). No server imports: used by server pages and the client form.
export const KIND_LABEL: Record<string, string> = { service: "Layanan", product: "Produk", package: "Paket", material: "Bahan (BHP)" };
export const TAX_LABEL: Record<string, string> = {
  exempt_medical: "Jasa medis (bebas PPN)",
  taxable_service: "Jasa kena pajak",
  taxable_goods: "Barang kena pajak",
  non_object: "Bukan objek pajak",
};
export const SCOPE_LABEL: Record<string, string> = { guiding_bc: "BC Pembimbing", closing_bc: "BC Closing", new_patient: "Pendaftar pasien baru", performer: "Pelaksana" };
export const STATE_LABEL: Record<string, string> = {
  active: "Aktif",
  superseded: "Versi lama",
  pending_review: "Menunggu review",
  rejected: "Ditolak",
  cancelled: "Ditarik",
};
export const rupiah = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
// The consent field is printed verbatim into the consent the patient signs (consent_text_of, drizzle/0073_consent.sql);
// an empty field falls back to the standard paragraph below (copied from there; keep both in step).
export const CONSENT_LABEL = "Penjelasan tindakan untuk lembar persetujuan pasien";
export const CONSENT_HINT = "Dicetak apa adanya di lembar persetujuan yang ditandatangani pasien. Kosongkan untuk memakai teks standar.";
export const CONSENT_STANDARD = "Saya telah mendapat penjelasan tentang tujuan, cara, manfaat, dan kemungkinan efek samping tindakan ini, serta pilihan lain yang tersedia.";
