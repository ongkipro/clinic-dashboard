// Impor Pasien from spreadsheets (owner question 20): five CSV files (Pasien, Paket, Saldo, Piutang, DP Booking) become the batch that
// dryRunValidateImport checks. Pure and free of server code: the client view builds its templates from it.
// Issues carry the row number of the person's own file, and codes only (never a cell's value), like the rest of the import.
import type { ImportBatchInput, ImportEntityKind } from "./parser";
import { csvOf, isIsoDate, parseRupiah, parseSheet, parseWholeId } from "./sheet";

export type OpeningIssue = { entity: ImportEntityKind; rowNo: number; code: string };
export type OpeningRows = Pick<ImportBatchInput, "patients" | "packages" | "balances" | "receivables" | "bookingDps">;
export type OpeningSheet = {
  entity: ImportEntityKind; field: string; label: string; file: string; columns: readonly string[]; required: readonly string[]; example: readonly string[]; note: string;
};

const MONEY = ["kode", "kode_pasien", "kode_cabang", "jumlah"] as const;
export const OPENING_SHEETS: readonly OpeningSheet[] = [
  {
    entity: "patients", field: "sheet_patients", label: "Pasien", file: "templat-pasien.csv",
    columns: ["kode_pasien", "nama", "tanggal_lahir", "jenis_kelamin", "nik", "no_hp", "kode_cabang"],
    required: ["kode_pasien", "nama", "tanggal_lahir", "jenis_kelamin", "kode_cabang"],
    example: ["PAS-001", "Contoh Pasien", "1990-05-17", "perempuan", "3171010101900009", "081200000001", "CAB01"],
    note: "Kode pasien adalah nomor pasien di sistem lama. NIK dan nomor HP boleh kosong.",
  },
  {
    entity: "packages", field: "sheet_packages", label: "Sisa Paket", file: "templat-sisa-paket.csv",
    columns: ["kode", "kode_pasien", "kode_cabang", "kode_layanan", "total_sesi", "sesi_terpakai", "nilai_paket", "sudah_dibayar", "sudah_terpakai", "berlaku_sampai"],
    required: ["kode", "kode_pasien", "kode_cabang", "kode_layanan", "total_sesi", "sesi_terpakai", "nilai_paket", "sudah_dibayar", "sudah_terpakai"],
    example: ["PKT-001", "PAS-001", "CAB01", "FCL-01", "10", "4", "3.500.000", "3.500.000", "1.400.000", "2027-06-30"],
    note: "Sudah terpakai adalah nilai rupiah sesi yang sudah dijalani.",
  },
  { entity: "balances", field: "sheet_balances", label: "Saldo Pasien", file: "templat-saldo.csv", columns: MONEY, required: MONEY, example: ["SLD-001", "PAS-001", "CAB01", "250.000"], note: "Uang pasien yang masih disimpan klinik." },
  {
    entity: "receivables", field: "sheet_receivables", label: "Piutang", file: "templat-piutang.csv", columns: [...MONEY, "jatuh_tempo"], required: [...MONEY, "jatuh_tempo"],
    example: ["PTG-001", "PAS-001", "CAB01", "500.000", "2026-12-31"], note: "Tagihan yang belum dibayar pasien.",
  },
  { entity: "booking_dps", field: "sheet_booking_dps", label: "DP Booking", file: "templat-dp-booking.csv", columns: MONEY, required: MONEY, example: ["DP-001", "PAS-001", "CAB01", "100.000"], note: "DP untuk janji yang belum terjadi." },
];
// `branch`: a branch code of this clinic, so the example row passes the check as it stands.
export const templateOf = (s: OpeningSheet, branch = "CAB01") => csvOf([[...s.columns], s.example.map((x) => (x === "CAB01" ? branch : x))]);

// The date rule of the stock import: 2026-12-31 or 31/12/2026 (day first). Anything else stays invalid for the checker.
const date = (s: string) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  const iso = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : s;
  return isIsoDate(iso) ? iso : "x";
};
const money = (s: string) => String(parseRupiah(s) ?? "x");
const count = (s: string) => parseWholeId(s, 1_000_000) ?? Number.NaN;
const SEX: Record<string, string> = { perempuan: "female", wanita: "female", p: "female", female: "female", "laki-laki": "male", pria: "male", l: "male", male: "male" };
// 08…, 8… (a spreadsheet drops the leading zero), 62… and +62… become the stored form; another country keeps its "+".
const phone = (s: string) => {
  const d = s.replace(/\D/g, "");
  return !s ? null : s.startsWith("+") ? `+${d}` : d.startsWith("0") ? `+62${d.slice(1)}` : d.startsWith("62") ? `+${d}` : d.startsWith("8") ? `+62${d}` : "x";
};

// `text` gives the posted text of one sheet ("" = not chosen). rowNoOf turns a row of the checked batch back into the row of its file.
export function readOpeningSheets(text: (field: string) => string):
  { ok: true; rows: OpeningRows; rowNoOf: (entity: ImportEntityKind, n: number) => number } | { ok: false; issues: OpeningIssue[] } {
  const rows: OpeningRows = { patients: [], packages: [], balances: [], receivables: [], bookingDps: [] };
  const at = new Map<ImportEntityKind, number[]>();
  const issues: OpeningIssue[] = [];
  for (const s of OPENING_SHEETS) {
    const raw = text(s.field);
    if (!raw.trim()) continue;
    const r = parseSheet(raw, s.required);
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
        });
      } else if (s.entity === "packages") {
        rows.packages.push({
          ...link, catalogCode: c.kode_layanan, totalSessions: count(c.total_sesi), historicalUsedCount: count(c.sesi_terpakai),
          contractValueIdr: money(c.nilai_paket), paidValueIdr: money(c.sudah_dibayar), usedValueIdr: money(c.sudah_terpakai), expiresOn: c.berlaku_sampai ? date(c.berlaku_sampai) : null,
        });
      } else if (s.entity === "balances") rows.balances.push({ ...link, amountIdr: money(c.jumlah) });
      else if (s.entity === "receivables") rows.receivables.push({ ...link, amountIdr: money(c.jumlah), dueOn: date(c.jatuh_tempo) });
      else rows.bookingDps.push({ ...link, amountIdr: money(c.jumlah) });
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, rows, rowNoOf: (entity, n) => at.get(entity)?.[n - 1] ?? 0 };
}
