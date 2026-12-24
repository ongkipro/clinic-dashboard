// What a clinic may say in promotion (q-privacy-15): the list shown beside every editor of site text, campaigns and replies, and the warning
// on a WhatsApp promo text. Source: Permenkes 1787/2010 Pasal 4, 5, 8, 10; PP 28/2024 Pasal 424; UU 8/1999 Pasal 8 to 10. No server imports.
export const PROMO_DO = [
  "Nama, alamat, jam buka, dan izin klinik",
  "Nama dokter dan jadwal praktiknya sebagai informasi, bukan sebagai alasan membeli",
  "Penjelasan tindakan yang benar dan berdasar bukti",
  "Harga biasa, dengan yang termasuk di dalamnya",
  "Risiko dan siapa yang tidak cocok",
  "“Hasil setiap orang berbeda”",
  "“Konsultasikan dulu dengan dokter”",
  "Edukasi perawatan kulit",
  "Tanggal terbit pada iklan",
] as const;
export const PROMO_DONT = [
  "“Terbaik”, “nomor satu”, “satu-satunya”",
  "Membandingkan dengan klinik lain",
  "“Dijamin”, “pasti berhasil”, “permanen”, “100%”",
  "“Aman tanpa efek samping”, “tanpa risiko”",
  "Diskon, voucher, atau hadiah di iklan dan situs",
  "Testimoni, ulasan, atau pujian pasien sebagai iklan",
  "Obat resep, merek toksin botulinum, dan merek filler atau alat yang hanya dipakai tenaga medis",
  "Hitung mundur atau tekanan agar cepat membeli",
  "Tenaga kesehatan sebagai model iklan",
] as const;

// C7c: the last line of every promo message.
export const PROMO_LAST_LINE = "Balas BERHENTI bila tidak ingin menerima pesan promo.";
export const hasStopLine = (body: string) => /\b(berhenti|stop)\b/i.test(body);
export const withStopLine = (body: string) => (hasStopLine(body) ? body : `${body.trimEnd()}\n\n${PROMO_LAST_LINE}`);
