// Starting texts for "Terbitkan Versi Baru" on Privasi (d-start): a new clinic has none, and its owner is no lawyer. PROVISIONAL, a suggestion:
// no lawyer has read them. Each opens as a draft; draftRefusal (catalog/service/consent-starters) stops publishing until every "[isi: ...]" is
// written and the draft line is gone. What they name: who holds the data, what, for what, who receives it, how to withdraw (UU 27/2022 Pasal 21).
import { asDraft } from "../../lib/draft-text";

const CONTACT = "Pertanyaan atau permintaan tentang data saya dapat saya sampaikan ke [isi: nomor WhatsApp atau email klinik].";
const TEXTS: Record<string, string> = {
  care_notice: `Saya memberikan data diri dan data kesehatan saya kepada [isi: nama klinik] untuk pendaftaran, pemeriksaan, tindakan, pembayaran, dan kontrol.

Klinik menyimpan data saya di rekam medis selama masa simpan yang diwajibkan. Data hanya dibuka oleh staf yang melayani saya dan pihak yang membantu klinik menyimpan data. Klinik juga mengirim data yang diwajibkan pemerintah.

Saya berhak melihat dan meminta perbaikan data saya. ${CONTACT}`,
  clinical_photo: `Saya mengizinkan [isi: nama klinik] mengambil foto bagian tubuh yang dirawat, sebelum dan sesudah tindakan.

Foto hanya dipakai untuk perawatan saya dan disimpan di rekam medis. Foto tidak dipakai untuk promosi.

Saya boleh menolak dan tetap dilayani. Saya boleh menarik izin ini kapan saja; foto yang sudah menjadi bagian rekam medis tetap disimpan. ${CONTACT}`,
  marketing_wa: `Saya mau menerima pesan promo dan informasi perawatan dari [isi: nama klinik] lewat WhatsApp.

Izin ini tidak memengaruhi layanan yang saya terima. Saya boleh berhenti kapan saja dengan membalas pesan atau memberi tahu klinik.`,
  publication: `Saya mengizinkan [isi: nama klinik] menampilkan [isi: foto, video, atau testimoni yang mana] di [isi: tempat ditampilkan, misalnya Instagram klinik] sampai [isi: tanggal atau lamanya].

Saya tidak wajib mengizinkannya, dan layanan yang saya terima tidak berubah. Saya boleh menarik izin ini kapan saja; klinik lalu menghapus tayangan di akun miliknya. ${CONTACT}`,
};

export const consentTextStarter = (purpose: string): string | null => (Object.hasOwn(TEXTS, purpose) ? asDraft(TEXTS[purpose]) : null);
