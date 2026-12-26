// Starting texts for "Terbitkan Versi Baru" on Privasi (d-start; words of q-privacy C7a, C9a, C11a, C11b): a new clinic has none. The words were
// researched for this app; no lawyer has read them. The clinic's own data officer reads one, fills in what is missing and publishes it under their name.
// Each opens as a draft; draftRefusal (catalog/service/consent-starters) stops publishing until every "[isi: ...]" is written and the draft line is gone.
// Sources: UU 27/2022 Pasal 20 to 22; PP 33/2026 Pasal 30 to 35; PP 28/2024 Pasal 783; Permenkes 24/2022 Pasal 26, 32 to 35; Permenkes 1787/2010 Pasal 5.
import { asDraft } from "../../lib/draft-text";

export type TextFacts = { clinic?: string | null; contact?: string | null; vendor?: string | null };
const TEXTS: Record<string, (klinik: string, kontak: string, vendor: string) => string> = {
  care_notice: (klinik, kontak) => `${klinik} memakai data diri dan data kesehatan saya untuk pendaftaran, pemeriksaan, tindakan, pembayaran, dan kontrol. Data disimpan di rekam medis paling singkat 25 tahun sejak kunjungan terakhir saya, sesuai peraturan.

Data hanya dibuka oleh staf yang melayani saya atau bertugas mengurusnya, dan oleh penyedia sistem klinik atas perintah klinik. Klinik mengirim data yang diwajibkan kepada Kementerian Kesehatan. Untuk pihak lain, klinik meminta izin saya, kecuali peraturan mewajibkannya.

Saya memberi keterangan yang benar tentang kesehatan, alergi, obat, dan kehamilan saya.

Saya berhak melihat data, meminta salinan dan perbaikan, serta bertanya ke ${kontak}. Penjelasan lengkap ada di Kebijakan Privasi klinik.

Foto, pesan promo, dan publikasi dimintakan izin terpisah. Saya boleh menolaknya dan tetap dilayani.

Saya sudah membaca atau dibacakan penjelasan ini, dan menyetujui pemeriksaan serta pelayanan umum di klinik ini. Tindakan tertentu dimintakan persetujuan tersendiri.`,
  clinical_photo: (klinik, kontak) => `Saya mengizinkan ${klinik} mengambil foto area yang dirawat sebelum, selama, dan sesudah perawatan.

Foto dipakai untuk menilai dan mencatat perawatan saya, disimpan di rekam medis, dan hanya dibuka oleh staf yang berwenang. Foto diambil dengan perangkat klinik, bukan ponsel pribadi staf. Foto tidak dipakai untuk pelatihan, publikasi, atau promosi tanpa izin terpisah.

Saya boleh menolak dan tetap dilayani. Bila dokter memerlukan foto demi keselamatan tindakan tertentu, dokter menjelaskannya kepada saya. Saya boleh menarik izin ini kapan saja; foto yang sudah menjadi bagian rekam medis tetap disimpan sesuai peraturan. Pertanyaan: ${kontak}.`,
  marketing_wa: (klinik, kontak, vendor) => `Saya mau menerima pesan promo dari ${klinik} lewat WhatsApp ke nomor yang saya daftarkan di klinik ini.

Isinya: informasi layanan, jadwal dokter, acara, dan penawaran klinik.

Pesan dikirim lewat WhatsApp dan sistem klinik yang disediakan ${vendor}. Nomor saya tidak diberikan kepada pihak lain untuk promosi mereka.

Saya boleh menolak, dan layanan yang saya terima tidak berubah. Saya boleh berhenti kapan saja dengan membalas BERHENTI atau memberi tahu staf. Bila pesan promo masih datang setelah itu, saya dapat melapor ke ${kontak}.`,
  // CF-11 (0563): one text for every patient; which picture, where and until when is recorded for each picture (Gambar Hasil), so nothing is left to fill in here.
  publication: (klinik, kontak) => `Saya mengizinkan ${klinik} menunjukkan gambar sebelum dan sesudah perawatan saya kepada pasien lain di klinik, sebagai contoh hasil perawatan.

Untuk setiap gambar, klinik memperlihatkannya kepada saya lebih dulu, lalu mencatat tempat lain yang saya izinkan (media sosial, website, atau cetakan klinik) dan tanggal izinnya berakhir. Gambar yang belum saya setujui tidak dipakai.

Nama saya tidak ditulis. Mata saya ditutup di gambar bila saya memintanya.

Foto tidak diedit untuk mengubah kesan hasil. Saya tidak menerima atau dijanjikan imbalan. Saya berusia 18 tahun atau lebih.

Saya boleh menolak, dan layanan serta harga saya tidak berubah. Saya boleh menarik izin ini, atau izin satu gambar, kapan saja. Klinik menghapus foto dari akun miliknya paling lambat 3 x 24 jam setelah permintaan saya diterima. Saya memahami bahwa foto yang sudah disalin orang lain mungkin tidak dapat ditarik seluruhnya. Pertanyaan: ${kontak}.`,
};

export const consentTextStarter = (purpose: string, f: TextFacts = {}): string | null =>
  Object.hasOwn(TEXTS, purpose) ? asDraft(TEXTS[purpose](f.clinic || "[isi: nama klinik]", f.contact || "[isi: nomor WhatsApp klinik]", f.vendor || "[isi: penyedia sistem klinik]")) : null;
