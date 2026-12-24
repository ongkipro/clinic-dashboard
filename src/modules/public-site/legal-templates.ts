// Safe plain-text legal template renderer for public policy pages (T-123 + T-129 Finding #9).
// Strict allowlist of placeholders ONLY; rejects ANY malformed/unmatched braces or unknown tokens.
// Output is plain text rendered escaped by React (never raw HTML / dangerouslySetInnerHTML).
import { createHash } from "node:crypto";

export const TEMPLATE_KINDS = ["kebijakan-privasi", "syarat-ketentuan", "kebijakan-pembatalan"] as const;
export type LegalTemplateKind = (typeof TEMPLATE_KINDS)[number];

export const ALLOWED_TOKENS = [
  "klinik.nama",
  "klinik.alamat",
  "klinik.kontak",
  "klinik.email",
  "klinik.masa_kontak",
  "vendor.nama",
] as const;
export type AllowedTemplateToken = (typeof ALLOWED_TOKENS)[number];

const ALLOWED_SET = new Set<string>(ALLOWED_TOKENS);

// klinik.masa_kontak: how long data of people who never became a patient is kept. The clinic's own clearing rule fills it (0334); without a rule in
// force the page promises only what the app does.
export type TemplateVars = Record<Exclude<AllowedTemplateToken, "klinik.masa_kontak">, string> & { "klinik.masa_kontak"?: string };
export const KEEP_ON_REQUEST = "sampai Anda meminta kami menghapusnya";

export type TemplateValidation =
  | { ok: true; sha256: string }
  | { ok: false; error: string };

export function validateLegalTemplate(body: string): TemplateValidation {
  if (!body || body.trim().length < 20 || body.length > 50_000) {
    return { ok: false, error: "template_length_invalid" };
  }
  if (/[<>]/.test(body)) {
    return { ok: false, error: "html_angle_brackets_forbidden" };
  }
  // Scan character by character so ANY lone `{`, `}`, nested brace, or malformed token is rejected.
  let i = 0;
  while (i < body.length) {
    if (body[i] === "{") {
      if (body[i + 1] !== "{") return { ok: false, error: "malformed_open_brace" };
      const end = body.indexOf("}}", i + 2);
      if (end < 0) return { ok: false, error: "unclosed_token" };
      const token = body.slice(i + 2, end);
      if (token.includes("{") || token.includes("}") || !ALLOWED_SET.has(token)) {
        return { ok: false, error: `unknown_token:${token.slice(0, 32)}` };
      }
      i = end + 2;
      continue;
    }
    if (body[i] === "}") {
      return { ok: false, error: "unmatched_close_brace" };
    }
    i++;
  }
  const sha256 = createHash("sha256").update(body, "utf8").digest("hex");
  return { ok: true, sha256 };
}

export function renderLegalTemplate(body: string, vars: TemplateVars): string {
  const check = validateLegalTemplate(body);
  if (!check.ok) throw new Error(`ERR_INVALID_INPUT: ${check.error}`);
  return body.replace(/\{\{([a-z._]+)\}\}/g, (_m, tok: string) => vars[tok as AllowedTemplateToken] || (tok === "klinik.masa_kontak" ? KEEP_ON_REQUEST : "")); // the database sends "" while no rule is in force
}

// A privacy text without an electronic contact is not published (ACCESS-30). The database repeats this check and holds the same three texts
// (_site_canonical_legal_pages, 0386); klinik.kontak is the WhatsApp number of the first branch on the site.
export const hasContact = (vars: TemplateVars) => /[0-9]{6}/.test(vars["klinik.kontak"] ?? "");

// The version printed on the page with the date the site was published. A new text is a new number here and in the database (0386).
export const DEFAULT_LEGAL_VERSION = 3;

export const DEFAULT_LEGAL_TEMPLATES: Record<LegalTemplateKind, string> = {
  "kebijakan-privasi": `Kebijakan Privasi {{klinik.nama}}

Kebijakan ini menjelaskan data pribadi apa yang dikumpulkan {{klinik.nama}}, untuk apa, siapa yang menerimanya, berapa lama disimpan, dan apa hak Anda.

1. Siapa yang bertanggung jawab
{{klinik.nama}}, {{klinik.alamat}}, adalah pengendali data pribadi Anda. Untuk pertanyaan atau permintaan tentang data, hubungi Petugas Pelindungan Data kami lewat WhatsApp {{klinik.kontak}} atau surat ke alamat tersebut.

2. Data yang kami kumpulkan
- Data diri: nama, tanggal lahir, jenis kelamin, alamat, nomor WhatsApp, dan nomor identitas bila diperlukan.
- Data kesehatan: keluhan, riwayat kesehatan, alergi, hasil pemeriksaan, tindakan, obat, dan foto area yang dirawat. Data ini hanya kami minta untuk melayani Anda.
- Data kunjungan dan pembayaran: jadwal, layanan yang dipilih, tagihan, cara bayar, paket, dan saldo.
- Dari mana Anda mengenal klinik ini dan siapa yang mengajak Anda, bila Anda mau menyebutkannya.
- Pesan yang Anda kirim kepada kami, termasuk lewat WhatsApp atau formulir iklan.
- Data orang tua atau wali, bila pasien belum berusia 18 tahun.

Data diri dan kesehatan yang ditandai wajib diperlukan agar kami dapat melayani Anda dengan aman. Data lain boleh tidak Anda isi.

3. Untuk apa data dipakai dan dasarnya
- Booking, pemeriksaan, tindakan, dan kontrol: untuk memenuhi permintaan Anda dan kewajiban kami sebagai fasilitas kesehatan.
- Rekam medis dan laporan yang diwajibkan pemerintah: karena diwajibkan peraturan.
- Pembayaran dan pembukuan: untuk memenuhi transaksi dengan Anda dan kewajiban pajak.
- Pengingat jadwal dan pesan perawatan: untuk layanan yang Anda pesan.
- Dari mana Anda mengenal klinik ini: untuk menghitung cara klinik dikenal. Boleh tidak Anda jawab.
- Pesan promo dan foto untuk publikasi: hanya bila Anda memberi izin. Setiap izin terpisah. Menolaknya tidak mengurangi layanan yang Anda terima.

4. Siapa yang menerima data
- Staf kami, sebatas yang diperlukan untuk tugasnya.
- {{vendor.nama}}, yang menyediakan dan merawat sistem klinik atas perintah kami.
- WhatsApp, saat Anda berkirim pesan dengan kami. Saat diproses, pesan dapat berada di server di luar Indonesia. Kami tidak mengirim isi rekam medis lewat WhatsApp.
- Penyedia pembayaran, sebatas data pembayaran.
- Kementerian Kesehatan dan instansi lain, bila diwajibkan peraturan.
- Fasilitas kesehatan lain, bila Anda dirujuk atau memintanya.
Kami tidak menjual data Anda.

5. Berapa lama data disimpan
- Rekam medis: paling singkat 25 tahun sejak kunjungan terakhir Anda, sesuai Permenkes 24 Tahun 2022.
- Data pembayaran dan pembukuan: 10 tahun.
- Pesan dan data orang yang belum pernah menjadi pasien: {{klinik.masa_kontak}}.
Data dapat disimpan lebih lama bila masih ada pembayaran, keluhan, atau sengketa yang belum selesai.

6. Hak Anda
Anda berhak:
- mengetahui dan melihat data Anda, serta meminta salinannya;
- memperbaiki data yang salah atau belum lengkap;
- menarik izin yang pernah Anda berikan;
- membatasi atau menunda pemakaian data tertentu;
- meminta data dihapus, sepanjang tidak wajib kami simpan;
- mengajukan keberatan, pengaduan, dan tuntutan ganti rugi sesuai peraturan.
Kami menjawab permintaan Anda paling lambat 3 x 24 jam sejak diterima. Kami perlu memastikan identitas Anda terlebih dahulu. Catatan medis tidak dihapus dari rekam medis; bila ada yang salah, perbaikannya dicatat bersama catatan lama.

7. Berhenti menerima promo
Balas BERHENTI atau STOP pada pesan promo kami, atau beri tahu staf kami. Pengingat jadwal yang Anda pesan tetap dikirim.

8. Keamanan
Data hanya dapat dibuka oleh staf yang berwenang, dan pembukaan rekam medis tercatat. Bila terjadi kebocoran yang mengenai data Anda, kami memberi tahu Anda secara tertulis paling lambat 3 x 24 jam sejak kami mengetahuinya.

9. Perubahan kebijakan
Bila kebijakan ini berubah, versi barunya kami umumkan di halaman ini sebelum berlaku. Perubahan penting juga kami sampaikan kepada pasien. Pemakaian data untuk tujuan baru yang memerlukan izin kami mintakan izinnya lebih dulu.

10. Pengaduan
Sampaikan lebih dulu kepada kami lewat WhatsApp {{klinik.kontak}}. Anda juga dapat mengadu kepada instansi pemerintah yang mengawasi pelindungan data pribadi.`,
  "syarat-ketentuan": `Syarat dan Ketentuan {{klinik.nama}}

1. Tentang situs ini
Situs ini memuat informasi layanan {{klinik.nama}}, {{klinik.alamat}}. Informasi di sini bersifat umum dan tidak menggantikan pemeriksaan dokter.

2. Booking
Isi booking dengan data yang benar dan nomor WhatsApp yang aktif. Booking berlaku setelah Anda menerima konfirmasi. Yang berlaku adalah aturan yang ditampilkan saat Anda memesan.

3. Harga
Harga yang tampil adalah harga saat Anda membuka halaman. Harga akhir bergantung pada tindakan, jumlah, dan produk yang disetujui bersama dokter. Kami memberi tahu perkiraan biayanya sebelum tindakan dimulai.

4. Pemeriksaan dokter
Dokter menentukan apakah suatu tindakan sesuai untuk Anda. Dokter dapat menyarankan tindakan lain, menunda, atau tidak melakukan tindakan demi keselamatan Anda. Anda boleh bertanya, meminta waktu, dan menolak.

5. Hasil
Hasil setiap orang berbeda dan tidak dapat dijanjikan. Risiko dan pilihan lain dijelaskan sebelum Anda menyetujui tindakan.

6. Usia
Pasien yang belum berusia 18 tahun datang bersama orang tua atau wali, yang menandatangani persetujuan.

7. Kesehatan Anda
Beri tahu kami tentang alergi, kehamilan, menyusui, penyakit, obat yang diminum, dan tindakan sebelumnya. Informasi ini diperlukan untuk keselamatan Anda.

8. Pembayaran, paket, dan produk
Anda menerima tagihan untuk setiap pembayaran. Syarat paket, termasuk cara menghitung sesi yang belum dipakai, disampaikan sebelum Anda membeli. Bila produk yang Anda terima salah, rusak, atau kedaluwarsa, hubungi kami untuk penukaran atau pengembalian uang.

9. Perubahan dan pembatalan
Aturannya ada di halaman Kebijakan Pembatalan.

10. Keluhan
Sampaikan keluhan lewat WhatsApp {{klinik.kontak}} atau langsung di klinik. Kami mencatatnya dan memberi tahu langkah berikutnya. Bila tidak selesai, Anda dapat menempuh jalur penyelesaian sengketa konsumen atau jalur lain sesuai peraturan.

11. Tanggung jawab
Tidak ada bagian dari syarat ini yang mengurangi hak Anda menurut peraturan atau menghapus tanggung jawab klinik atas kesalahannya.

12. Keadaan darurat
WhatsApp dan situs ini bukan layanan darurat. Bila Anda sesak napas, penglihatan terganggu, nyeri hebat, atau kulit berubah pucat atau kebiruan setelah tindakan, segera ke instalasi gawat darurat terdekat dan hubungi kami.`,
  "kebijakan-pembatalan": `Kebijakan Pembatalan dan Perubahan Jadwal {{klinik.nama}}

1. Mengubah atau membatalkan
Hubungi kami lewat WhatsApp {{klinik.kontak}} secepatnya, agar jam itu dapat dipakai pasien lain. Mengubah atau membatalkan jadwal tidak dikenai biaya tambahan. Untuk DP, lihat nomor 3.

2. Datang terlambat
Beri tahu kami bila Anda terlambat. Kami usahakan tetap melayani. Bila waktunya tidak cukup, kami tawarkan jam atau hari lain.

3. Uang muka (DP)
Sebagian layanan memakai DP. Jumlahnya ditampilkan sebelum Anda memesan. DP adalah bagian dari harga layanan, bukan biaya tambahan. Aturan DP yang berlaku untuk Anda adalah yang ditampilkan saat Anda memesan.

4. Bila klinik mengubah jadwal
Bila kami membatalkan atau memindahkan jadwal, bila dokter menunda tindakan, atau bila Anda tidak jadi setelah penjelasan dokter, Anda memilih: memakai DP untuk tanggal lain, atau menerima uangnya kembali paling lama 7 hari sejak Anda memintanya.

5. Tindakan yang sudah dibayar tetapi belum dilakukan
Tindakan yang belum dilakukan dapat dijadwalkan ulang, dipindahkan ke saldo, atau diminta kembali uangnya. Sesi paket yang belum dipakai dihitung menurut syarat paket yang Anda terima saat membeli.

6. Cara menerima uang kembali
Hubungi WhatsApp {{klinik.kontak}} atau datang ke {{klinik.alamat}}. Kami memeriksa pembayaran dan identitas Anda, lalu memberi tahu jumlah dan tanggal pengembaliannya.`,
};
