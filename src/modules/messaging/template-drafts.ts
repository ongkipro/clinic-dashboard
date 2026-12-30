// The texts the automation needs (AU-growth-vendor-12) and the bill of Kasir (0652): name, category and fields as
// automation_scan_tenant and outbound_params want them, so a clinic does not type them. No treatment, product
// or medicine is named (W-10); a promo text gets its last line with BERHENTI when it is saved. The invitation for a review is not here: it needs the clinic's own link.
export type TemplateDraft = { name: string; category: "utility" | "marketing"; label: string; body: string };
/** What a template is called where a person chooses or reads it; the name itself (promo_bulan_ini) is Meta's and stands only on /pesan/templat. */
export function templateTitle(name: string): string {
  const words = name.replace(/_+/g, " ").trim();
  return TEMPLATE_DRAFTS.find((t) => t.name === name)?.label ?? words.charAt(0).toUpperCase() + words.slice(1);
}
export const TEMPLATE_DRAFTS: readonly TemplateDraft[] = [
  { name: "konfirmasi_janji", category: "utility", label: "Konfirmasi janji baru", body: "Halo {{1}}, janji Anda sudah kami catat di {{2}}. Balas UBAH JADWAL bila waktunya perlu diganti." },
  { name: "pengingat_janji", category: "utility", label: "Pengingat janji", body: "Halo {{1}}, kami mengingatkan janji Anda di {{2}}. Balas KONFIRMASI untuk hadir atau UBAH JADWAL untuk mengganti waktu." },
  { name: "tindak_lanjut_perawatan", category: "utility", label: "Aftercare", body: "Halo {{1}}, terima kasih sudah datang ke {{2}} pada {{3}}. Bagaimana keadaan Anda sekarang? Bila ada yang terasa tidak nyaman, balas pesan ini atau telepon klinik." },
  { name: "survei_kunjungan", category: "utility", label: "Survei kunjungan", body: "Halo {{1}}, terima kasih sudah datang ke {{2}} pada {{3}}. Berapa nilai Anda untuk pelayanan kami, dari 1 sampai 5? Balas dengan angkanya." },
  { name: "kontrol_dokter", category: "utility", label: "Kontrol yang diminta dokter", body: "Halo {{1}}, dokter meminta Anda datang kontrol setelah kunjungan ke {{2}} pada {{3}}. Balas pesan ini untuk memilih jadwalnya." },
  { name: "rencana_perawatan", category: "marketing", label: "Rencana perawatan yang belum dipilih", body: "Halo {{1}}, rencana perawatan Anda di {{2}} masih tersimpan. Ada yang ingin ditanyakan? Kami siap menjawab, tidak perlu terburu-buru." },
  { name: "isi_ulang_produk", category: "marketing", label: "Isi ulang kosmetik", body: "Halo {{1}}, persediaan produk Anda di rumah mungkin hampir habis. Balas pesan ini bila ingin kami siapkan lagi di {{2}}." },
  { name: "sapaan_ulang_tahun", category: "marketing", label: "Ucapan ulang tahun", body: "Selamat ulang tahun, {{1}}! Semoga Anda sehat dan bahagia selalu. Salam dari kami di {{2}}." },
  { name: "tagihan_kunjungan", category: "utility", label: "Tagihan kunjungan", body: "Halo {{1}}, tagihan {{2}} sebesar {{3}} dapat dibayar di {{4}}. Balas pesan ini bila ada yang ingin ditanyakan." },
  { name: "perawatan_anda", category: "utility", label: "Tautan panduan perawatan", body: "Halo {{1}}, terima kasih telah berkunjung ke {{2}}. Petunjuk perawatan setelah tindakan Anda tersedia di tautan berikut (berlaku 7 hari, perlu kode OTP): https://<BOOKING_HOST>{{3}}" },
];

const BOOKING_HOST_TOKEN = "https://<BOOKING_HOST>";
/** Fills the clinic's configured booking origin into template drafts that point to Halaman Pasien, so staff never type the host by hand. */
export function withBookingOrigin(draft: TemplateDraft, origin: string | null): TemplateDraft {
  if (!origin || !draft.body.includes(BOOKING_HOST_TOKEN)) return draft;
  return { ...draft, body: draft.body.replace(BOOKING_HOST_TOKEN, origin) };
}
