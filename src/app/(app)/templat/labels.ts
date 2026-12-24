// Templat Dokumen and Surat labels (UX-54, 19:92, PR-74; T-058): shared by the pages, the actions and the forms.
import { ZONE } from "../hari-ini/labels";

export const KIND_LABEL: Record<string, string> = { receipt: "Struk", consent: "Persetujuan Tindakan", letter: "Surat", legal: "Halaman Legal" };
export const LETTER_TYPE_LABEL: Record<string, string> = { surat_keterangan: "Surat Keterangan", rujukan: "Surat Rujukan", resume: "Resume Medis" };
export const PAPER_LABEL: Record<string, string> = { a4: "A4", "80mm": "Struk 80 mm", "58mm": "Struk 58 mm" };
export const TEMPLATE_WRITERS = new Set(["owner", "admin_pusat", "facility_head"]);
export const CLINICAL_KINDS = new Set(["consent", "letter"]);
export const LETTER_READERS = new Set(["doctor", "facility_head", "records_officer"]);
// The kinds that are used somewhere, and so may be made (N12): receipts by the cashier, letters by the doctor. The consent text stands on each
// service and the legal pages have their own store, so a template of those two kinds would do nothing: one made earlier can be read and retired.
export const OFFERED = new Set(["receipt", "letter"]);
// The kinds a role makes on UX-54 (DEC-067): owner and admin pusat both, the facility head letters.
export const kindsFor = (role: string): string[] =>
  role === "owner" || role === "admin_pusat" ? ["receipt", "letter"] : role === "facility_head" ? ["letter"] : [];
// What a template of a kind is for. Only receipts (kasir_receipt_body) and letters read the store (DEC-067): the other two say where their text is.
export const KIND_PURPOSE: Record<string, string> = {
  receipt: "Susunan struk pasien di Kasir. Bila ada beberapa templat aktif, yang terakhir disimpan yang dipakai. Tanpa templat, struk memakai susunan standar.",
  consent: "Templat ini tidak dipakai. Lembar persetujuan pasien memakai penjelasan yang ditulis pada tiap layanan di Master Layanan.",
  letter: "Kerangka surat untuk dokter. Data pasien dan dokter terisi sendiri. Dokter masih dapat mengubah isinya sebelum menandatangani.",
  legal: "Templat ini tidak dipakai. Halaman legal di situs klinik memakai teks dari penyedia sistem.",
};
// The fields of each kind, as template_placeholders (0075, 0210) has them; tests/documents compares the two. The database stays the judge.
export type Fields = { required: string[]; allowed: string[] };
const fields = (required: string[], more: string[]): Fields => ({ required, allowed: [...required, ...more] });
export const FIELDS: Record<string, Fields> = {
  letter: fields(["klinik.nama", "tanggal", "pasien.nama", "pasien.no_rm", "dokter.nama", "dokter.sip"],
    ["cabang.nama", "cabang.alamat", "pasien.tanggal_lahir", "pasien.jenis_kelamin", "kunjungan.tanggal", "pemeriksaan.keluhan", "pemeriksaan.objektif",
      "pemeriksaan.asesmen", "pemeriksaan.rencana", "pemeriksaan.icd10"]),
  receipt: fields(["klinik.nama", "cabang.alamat", "klinik.npwp", "struk.nomor", "tanggal", "struk.baris", "struk.total"],
    ["cabang.nama", "pasien.nama", "pasien.no_rm", "kasir.nama", "struk.subtotal", "struk.diskon", "struk.total_tagihan", "struk.ppn", "struk.metode_bayar", "struk.dibayar_sebelumnya", "struk.sisa_tagihan", "klinik.alamat_pajak", "vendor.nama"]),
  consent: fields(["klinik.nama", "pasien.nama", "pasien.no_rm", "tindakan.daftar", "tindakan.risiko", "tanggal", "tanda_tangan"],
    ["cabang.nama", "dokter.nama", "dokter.sip"]),
  legal: fields(["klinik.nama", "vendor.nama", "tanggal"],
    ["klinik.npwp", "cabang.alamat", "vendor.nib", "vendor.pse", "vendor.npwp", "vendor.situs", "vendor.url_privasi", "vendor.email_dukungan", "vendor.telepon_dukungan"]),
};
export const hasField = (body: string, field: string) => body.includes(`{{${field}}}`);
/** What to put in place of the selection for a field: a space first when it would stick to the word before it. */
export const fieldText = (before: string, field: string) => `${/[^\s(]$/.test(before) ? " " : ""}{{${field}}}`;
/** "12 Des 2026, 14.05 WIB" in the branch's own time; a template belongs to the whole clinic and reads in WIB. */
export const when = (iso: string, tz = "Asia/Jakarta") =>
  `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: tz }).format(new Date(iso))} ${ZONE[tz] ?? tz}`;
export const PLACEHOLDER_HINT: Record<string, string> = {
  "klinik.nama": "Nama badan usaha klinik", "klinik.npwp": "NPWP klinik", "klinik.alamat_pajak": "Alamat terdaftar PT (hanya dicetak klinik PKP)", tanggal: "Tanggal dokumen", "cabang.nama": "Nama cabang", "cabang.alamat": "Alamat cabang",
  "pasien.nama": "Nama pasien", "pasien.no_rm": "Nomor rekam medis", "pasien.tanggal_lahir": "Tanggal lahir", "pasien.jenis_kelamin": "Jenis kelamin",
  "kunjungan.tanggal": "Tanggal kunjungan", "dokter.nama": "Nama dokter", "dokter.sip": "Nomor SIP dokter di cabang",
  "pemeriksaan.keluhan": "Keluhan (subjektif)", "pemeriksaan.objektif": "Temuan (objektif)", "pemeriksaan.asesmen": "Asesmen",
  "pemeriksaan.rencana": "Rencana", "pemeriksaan.icd10": "Kode ICD-10", "struk.nomor": "Nomor struk", "struk.baris": "Baris tagihan",
  "struk.total": "Total dibayar", "struk.metode_bayar": "Metode bayar", "struk.dibayar_sebelumnya": "Sudah dibayar sebelumnya", "struk.sisa_tagihan": "Sisa tagihan", "kasir.nama": "Nama kasir",
  "struk.subtotal": "Subtotal", "struk.diskon": "Diskon", "struk.total_tagihan": "Total tagihan", "struk.ppn": "PPN dalam harga (hanya dicetak bila ada)", "tindakan.daftar": "Daftar tindakan", "tindakan.risiko": "Risiko tindakan",
  tanda_tangan: "Tempat tanda tangan", "vendor.nama": "Nama KlinikMu", "vendor.nib": "NIB KlinikMu", "vendor.pse": "Nomor PSE KlinikMu",
  "vendor.npwp": "NPWP KlinikMu", "vendor.situs": "Situs KlinikMu", "vendor.url_privasi": "Tautan privasi KlinikMu",
  "vendor.email_dukungan": "Email dukungan", "vendor.telepon_dukungan": "Telepon dukungan",
};
