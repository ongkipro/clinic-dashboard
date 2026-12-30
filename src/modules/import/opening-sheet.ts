// Impor Pasien from spreadsheets (owner question 20): the CSV files (Pasien, Paket, Saldo, Piutang, DP Booking, and since PF-3 Riwayat Perawatan and Janji) become the batch that
// dryRunValidateImport checks. Pure and free of server code: the client view builds its templates from it.
// Issues carry the row number of the person's own file, and codes only (never a cell's value), like the rest of the import.
import type { ImportBatchInput, ImportEntityKind } from "./parser";
import { csvOf, isIsoDate, parseRupiah, parseSheet, parseWholeId } from "./sheet";

export type OpeningIssue = { entity: ImportEntityKind; rowNo: number; code: string; column?: number; detail?: { name?: string; from?: string; to?: string } | null }; // detail: a staff name and leave dates, for a clash of Janji only
export type OpeningRows = Pick<ImportBatchInput, "patients" | "packages" | "balances" | "receivables" | "bookingDps"> & Required<Pick<ImportBatchInput, "treatments" | "appointments">>;
export type OpeningSheet = {
  entity: ImportEntityKind; field: string; label: string; file: string; columns: readonly string[]; required: readonly string[]; example: readonly string[]; note: string;
};

const MONEY = ["kode", "kode_pasien", "kode_cabang", "jumlah"] as const;
export const OPENING_SHEETS: readonly OpeningSheet[] = [
  {
    entity: "patients", field: "sheet_patients", label: "Pasien", file: "templat-pasien.csv",
    columns: ["kode_pasien", "nama", "tanggal_lahir", "jenis_kelamin", "nik", "no_hp", "kode_cabang", "kunjungan_terakhir", "jumlah_kunjungan", "alergi", "catatan"],
    required: ["kode_pasien", "nama", "tanggal_lahir", "jenis_kelamin", "kode_cabang"],
    example: ["PAS-001", "Contoh Pasien", "1990-05-17", "perempuan", "3171010101900009", "081200000001", "CAB01", "2026-09-12", "8", "Lidokain; Udang", "Suka jadwal sore"],
    note: "Kode pasien adalah nomor pasien di sistem lama. NIK, nomor HP, kunjungan terakhir, jumlah kunjungan, alergi, dan catatan boleh kosong. Pisahkan beberapa alergi dengan titik koma. Tanpa berkas ini, berkas lain hanya dapat menyebut pasien yang sudah pernah diimpor.",
  },
  {
    entity: "packages", field: "sheet_packages", label: "Sisa Paket", file: "templat-sisa-paket.csv",
    columns: ["kode", "kode_pasien", "kode_cabang", "kode_layanan", "total_sesi", "sesi_terpakai", "nilai_paket", "sudah_dibayar", "sudah_terpakai", "berlaku_sampai"],
    required: ["kode", "kode_pasien", "kode_cabang", "kode_layanan", "total_sesi", "sesi_terpakai", "nilai_paket", "sudah_dibayar", "sudah_terpakai"],
    example: ["PKT-001", "PAS-001", "CAB01", "FCL-01", "10", "4", "3.500.000", "3.500.000", "1.400.000", "2027-06-30"],
    note: "Sudah terpakai adalah nilai rupiah sesi yang sudah dijalani. Paket berisi beberapa layanan: satu baris per layanan dengan kode yang sama. Isi rupiahnya sekali di baris pertama (dibagi rata ke semua sesi tersisa), atau di setiap baris untuk bagiannya masing-masing.",
  },
  { entity: "balances", field: "sheet_balances", label: "Saldo Pasien", file: "templat-saldo.csv", columns: MONEY, required: MONEY, example: ["SLD-001", "PAS-001", "CAB01", "250.000"], note: "Uang pasien yang masih disimpan klinik." },
  {
    entity: "receivables", field: "sheet_receivables", label: "Piutang", file: "templat-piutang.csv", columns: [...MONEY, "jatuh_tempo"], required: [...MONEY, "jatuh_tempo"],
    example: ["PTG-001", "PAS-001", "CAB01", "500.000", "2026-12-31"], note: "Tagihan yang belum dibayar pasien.",
  },
  { entity: "booking_dps", field: "sheet_booking_dps", label: "DP Booking", file: "templat-dp-booking.csv", columns: MONEY, required: MONEY, example: ["DP-001", "PAS-001", "CAB01", "100.000"], note: "DP untuk janji yang belum terjadi." },
  {
    entity: "treatments", field: "sheet_treatments", label: "Riwayat Perawatan", file: "templat-riwayat-perawatan.csv",
    columns: ["kode_pasien", "kode_cabang", "tanggal", "tindakan", "pelaksana"], required: ["kode_pasien", "kode_cabang", "tanggal", "tindakan"],
    example: ["PAS-001", "CAB01", "2026-09-12", "Facial Brightening", "dr. Contoh"], note: "Tampil di profil dan pemeriksaan sebagai \"Dari sistem lama\", hanya untuk dibaca. Pelaksana boleh kosong.",
  },
  {
    entity: "appointments", field: "sheet_appointments", label: "Janji", file: "templat-janji.csv",
    columns: ["kode_pasien", "kode_cabang", "tanggal", "jam", "kode_layanan", "pelaksana", "kode_dp"], required: ["kode_pasien", "kode_cabang", "tanggal", "jam", "kode_layanan"],
    example: ["PAS-001", "CAB01", "2027-01-15", "10.30", "FCL-01", "", "DP-001"],
    note: "Janji yang masih akan datang. Pelaksana ditulis seperti di Data Staf; kosongkan agar dipilihkan yang luang. Kode DP dari berkas DP Booking, boleh kosong. Pasien tidak menerima pesan.",
  },
];
// `branch`: a branch code of this clinic, so the example row passes the check as it stands.
export const templateOf = (s: OpeningSheet, branch = "CAB01") => csvOf([[...s.columns], s.example.map((x) => (x === "CAB01" ? branch : x))]);

// The date rule of the stock import: 2026-12-31 or 31/12/2026 (day first). Anything else stays invalid for the checker.
const date = (s: string) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  const iso = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : s;
  return isIsoDate(iso) ? iso : "x";
};
// 10.30, 10:30 or 9.00 on the clock; anything else stays invalid for the checker.
const time = (s: string) => /^\d{1,2}[.:]\d{2}$/.test(s) ? s.replace(".", ":").padStart(5, "0") : "x";
const money = (s: string) => String(parseRupiah(s) ?? "x");
const part = (s: string) => (s === "" ? "" : money(s)); // empty on the further rows of one package
const count = (s: string) => parseWholeId(s, 1_000_000) ?? Number.NaN;
const SEX: Record<string, string> = { perempuan: "female", wanita: "female", p: "female", female: "female", "laki-laki": "male", pria: "male", l: "male", male: "male" };
// 08…, 8… (a spreadsheet drops the leading zero), 62… and +62… become the stored form; another country keeps its "+".
const phone = (cell: string) => {
  // A spreadsheet exponent or extension is not part of a phone number. Never join its digits to the patient's. The apostrophe that keeps a
  // number as text in a spreadsheet, and a long dash between the groups, are no digits and no other number.
  const s = cell.replace(/^'/, "").trim();
  if (!/^\+?[\d\s().\u2010-\u2015-]*$/.test(s)) return "x";
  const d = s.replace(/\D/g, "");
  return !s ? null : s.startsWith("+") ? `+${d}` : d.startsWith("0") ? `+62${d.slice(1)}` : d.startsWith("62") ? `+${d}` : d.startsWith("8") ? `+62${d}` : "x";
};

// `text` gives the posted text of one sheet ("" = not chosen). rowNoOf turns a row of the checked batch back into the row of its file.
export function readOpeningSheets(text: (field: string) => string):
  { ok: true; rows: OpeningRows; rowNoOf: (entity: ImportEntityKind, n: number) => number } | { ok: false; issues: OpeningIssue[] } {
  const rows: OpeningRows = { patients: [], packages: [], balances: [], receivables: [], bookingDps: [], treatments: [], appointments: [] };
  const at = new Map<ImportEntityKind, number[]>();
  const issues: OpeningIssue[] = [];
  for (const s of OPENING_SHEETS) {
    const raw = text(s.field);
    if (!raw.trim()) continue;
    const r = parseSheet(raw, s.required, s.columns);
    if (!r.ok) {
      issues.push(...r.issues.map((i) => ({ entity: s.entity, ...i })));
      continue;
    }
    at.set(s.entity, r.rows.map((x) => x.rowNo));
    for (const { cells: c } of r.rows) {
      const link = { externalId: c.kode ?? "", patientExternalId: c.kode_pasien, branchCode: c.kode_cabang };
      if (s.entity === "patients") {
        rows.patients.push({
          externalId: c.kode_pasien, fullName: c.nama, birthDate: date(c.tanggal_lahir), sex: SEX[c.jenis_kelamin.toLowerCase()] ?? "x",
          nik: c.nik || null, phone: phone(c.no_hp ?? ""), branchCode: c.kode_cabang,
          lastVisit: c.kunjungan_terakhir ? date(c.kunjungan_terakhir) : null, visits: c.jumlah_kunjungan ? count(c.jumlah_kunjungan) : null, allergy: c.alergi || null, note: c.catatan || null,
        });
      } else if (s.entity === "packages") {
        rows.packages.push({
          ...link, catalogCode: c.kode_layanan, totalSessions: count(c.total_sesi), historicalUsedCount: count(c.sesi_terpakai),
          contractValueIdr: part(c.nilai_paket), paidValueIdr: part(c.sudah_dibayar), usedValueIdr: part(c.sudah_terpakai), expiresOn: c.berlaku_sampai ? date(c.berlaku_sampai) : null,
        });
      } else if (s.entity === "balances") rows.balances.push({ ...link, amountIdr: money(c.jumlah) });
      else if (s.entity === "receivables") rows.receivables.push({ ...link, amountIdr: money(c.jumlah), dueOn: date(c.jatuh_tempo) });
      else if (s.entity === "booking_dps") rows.bookingDps.push({ ...link, amountIdr: money(c.jumlah) });
      else if (s.entity === "treatments") rows.treatments.push({ patientExternalId: c.kode_pasien, branchCode: c.kode_cabang, treatedOn: date(c.tanggal), treatment: c.tindakan, performer: c.pelaksana || null });
      else rows.appointments.push({ patientExternalId: c.kode_pasien, branchCode: c.kode_cabang, date: date(c.tanggal), time: time(c.jam), catalogCode: c.kode_layanan, performer: c.pelaksana || null, depositExternalId: c.kode_dp || null });
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, rows, rowNoOf: (entity, n) => at.get(entity)?.[n - 1] ?? 0 };
}
