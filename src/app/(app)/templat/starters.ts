// Starting texts of Templat Dokumen (N12). Provisional: written from the rules named here and not yet read by a doctor or a lawyer, so a letter
// carries the draft line until someone removes it. What changes per patient is a field; what only the doctor knows is "[isi: ...]".
// The PDF of a letter prints its title above the body and the signature under it (letterPdf), so neither stands here.
import { asDraft } from "../../../lib/draft-text";

const HEAD = "{{klinik.nama}}\n{{cabang.nama}}\n{{cabang.alamat}}\n\nTanggal: {{tanggal}}\n\n";
const PATIENT = "Nama: {{pasien.nama}}\nNo. rekam medis: {{pasien.no_rm}}\nTanggal lahir: {{pasien.tanggal_lahir}}\nJenis kelamin: {{pasien.jenis_kelamin}}\n";
const DOCTOR = "Dokter: {{dokter.nama}}\nSIP: {{dokter.sip}}";

export const LETTER_STARTER: Record<string, string> = {
  // No diagnosis by itself: a record is confidential and opened only as far as needed (Permenkes 24/2022 Pasal 32 and 33(3)).
  surat_keterangan: asDraft(`${HEAD}Dengan ini saya menerangkan bahwa pasien berikut telah saya periksa pada tanggal {{kunjungan.tanggal}}.\n\n${PATIENT}\n`
    + `Keterangan: [isi: keterangan dokter, misalnya lama istirahat]\nKeperluan: [isi: surat ini diminta untuk apa]\n\n`
    + `Diagnosis tidak ditulis untuk menjaga kerahasiaan data pasien.\n\n${DOCTOR}`),
  // Permenkes 16/2024 Pasal 17(1): patient, receiving facility, its unit, the record, the reason.
  rujukan: asDraft(`${HEAD}Kepada Yth.\nDokter di [isi: nama rumah sakit atau klinik tujuan]\nPoli atau unit: [isi: poli atau unit tujuan]\n\nMohon pemeriksaan dan penanganan lebih lanjut untuk pasien berikut.\n\n${PATIENT}\n`
    + `Diperiksa pada: {{kunjungan.tanggal}}\nKeluhan: {{pemeriksaan.keluhan}}\nHasil pemeriksaan: {{pemeriksaan.objektif}}\nDiagnosis: {{pemeriksaan.asesmen}}\nKode ICD-10: {{pemeriksaan.icd10}}\n`
    + `Tindakan dan obat yang sudah diberikan: [isi: tindakan dan obat, atau tulis tidak ada]\nAlergi: [isi: alergi pasien, atau tulis tidak ada]\n\nAlasan rujukan: [isi: alasan rujukan]\n\n${DOCTOR}`),
  // Permenkes 24/2022 Pasal 26(6): patient, physical and supporting findings, diagnosis, treatment and follow-up plan, name and signature.
  resume: asDraft(`${HEAD}${PATIENT}\nTanggal kunjungan: {{kunjungan.tanggal}}\n\nKeluhan: {{pemeriksaan.keluhan}}\nHasil pemeriksaan fisik: {{pemeriksaan.objektif}}\n`
    + `Hasil pemeriksaan penunjang: [isi: hasil pemeriksaan penunjang, atau tulis tidak ada]\nDiagnosis: {{pemeriksaan.asesmen}}\nKode ICD-10: {{pemeriksaan.icd10}}\n`
    + `Pengobatan dan tindakan: [isi: obat dan tindakan yang diberikan]\nRencana tindak lanjut: {{pemeriksaan.rencana}}\n\n${DOCTOR}`),
};
// The lines of the standard receipt (kasir_receipt_body, 0215), for a clinic that wants to add its own; "Sudah dibayar sebelumnya" and "Sisa
// tagihan" are added by the cashier function when a bill is paid in parts. No draft line: a receipt prints at once, and it holds no medical text.
export const RECEIPT_STARTER = "{{klinik.nama}}\n{{cabang.nama}} · {{cabang.alamat}}\nNPWP {{klinik.npwp}}\n{{klinik.alamat_pajak}}\n\nStruk {{struk.nomor}}\n{{tanggal}}\nPasien {{pasien.nama}} · {{pasien.no_rm}}\nKasir {{kasir.nama}}\n\n"
  + "{{struk.baris}}\n\nSubtotal {{struk.subtotal}}\nDiskon {{struk.diskon}}\nTotal tagihan {{struk.total_tagihan}}\n{{struk.ppn}}\n\nTotal dibayar {{struk.total}}\n{{struk.metode_bayar}}";

export const starterOf = (kind: string, letterType: string): string | null => (kind === "receipt" ? RECEIPT_STARTER : kind === "letter" ? LETTER_STARTER[letterType] ?? null : null);
const ALL = [RECEIPT_STARTER, ...Object.values(LETTER_STARTER)];
/** Nothing of the user's own is in the text yet, so another starting text may take its place. */
export const untouched = (body: string) => !body.trim() || ALL.includes(body);
