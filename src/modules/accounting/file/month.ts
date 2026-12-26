// Berkas Akuntan (MF-9): everything the bookkeeper needs of one month in one ZIP, each file as its own download gives it, and a list of contents with the number of
// rows and the sum of every file. The database checks role and gate of every part again and writes each into the audit log; the whole file is one export (0562).
// lazy: built while the browser waits, in memory; hand it to the export worker when a month passes MAX_TOTAL_BYTES.
import type pg from "pg";
import { assertPilotCeilings, zipStore } from "../../export/export";
import { record } from "../../audit/audit";
import { type TreatmentRow, treatmentReport } from "../../reporting/review/review";
import { exportJournal } from "../ledger/ledger";
import { EXPORT_KINDS, type ExportKind, exportRows, toCsv } from "../subledgers/subledgers";
import { accountNumbers, type AccountNumber } from "./numbers";

type Rows = (string | null)[][];
export type Part = { path: string; what: string; rows: number; total: number | null; note: string };
const JOURNAL_REFUSED = { posting_map_unsigned: "Tidak ada: pemetaan akun belum disetujui", ledger_not_activated: "Tidak ada: buku resmi belum dimulai pada bulan ini", posting_incomplete: "Tidak ada: jurnal impor masih diproses, unduh lagi nanti" } as const;
const CLASS: Record<AccountNumber["class"], string> = { asset: "Harta", liability: "Kewajiban", equity: "Modal", revenue: "Pendapatan", expense: "Beban" };

/** The sum of the column named "jumlah"; rows a file adds as its own total are left out, and stock counts pieces, so it has no sum in rupiah. */
export function sumOf(kind: ExportKind, rows: Rows): number | null {
  const at = rows[0]?.indexOf("jumlah") ?? -1;
  return kind === "stock" || at < 0 ? null : rows.slice(1).filter((r) => r[0] !== "total").reduce((n, r) => n + Number(r[at] ?? 0), 0);
}
export const treatmentRows = (rows: TreatmentRow[]): Rows => [["tindakan", "dikerjakan", "nilai", "bahan", "komisi", "sisa_setelah_bahan_dan_komisi", "bahan_tanpa_harga"],
  ...rows.map((r) => [r.name ?? "Biaya tanpa tindakan", ...[r.done, r.value, r.material, r.commission, r.value + r.material + r.commission, r.uncosted].map(String)])];
export const monthDays = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
};

export async function accountantFile(db: pg.ClientBase, month: string, label: (k: ExportKind) => string, at = new Date()): Promise<{ zip: Uint8Array; parts: Part[] }> {
  const { from, to } = monthDays(month);
  const files: { path: string; bytes: Uint8Array }[] = [], parts: Part[] = [];
  const put = (name: string, csv: string, p: Omit<Part, "path">) => {
    const path = `${name}-${month}.csv`;
    files.push({ path, bytes: new TextEncoder().encode(csv.startsWith("\uFEFF") ? csv : `\uFEFF${csv}`) });
    parts.push({ path, ...p });
  };
  const numbers = await accountNumbers(db, from, to);
  const j = await exportJournal(db, { from, to });
  if (j.ok) put("jurnal", j.csv, { what: "Jurnal", rows: j.rows, total: j.debit, note: "Jumlah debit; kredit sama" });
  else parts.push({ path: "", what: "Jurnal", rows: 0, total: null, note: JOURNAL_REFUSED[j.refused] });
  put("nomor-akun", toCsv([["akun", "nama", "kelompok", "nomor_akun", "dipakai_bulan_ini"], ...numbers.map((n) => [n.key, n.label, CLASS[n.class], n.number ?? "", n.used ? "ya" : "tidak"])]),
    { what: "Daftar akun dengan nomor dari akuntan", rows: numbers.length, total: null, note: numbers.some((n) => n.used && !n.number) ? "Ada akun yang belum punya nomor" : "" });
  const t = await treatmentReport(db, { from, to });
  put("hasil-tindakan", toCsv(treatmentRows(t)), { what: "Hasil per tindakan, semua cabang", rows: t.length, total: t.reduce((n, r) => n + r.value, 0), note: "Jumlah nilai tindakan, sebelum bahan dan komisi" });
  await record(db, { action: "export", objectKind: "report", objectId: undefined, reasonCode: "accountant_file_exported" });
  for (const kind of EXPORT_KINDS) {
    const rows = await exportRows(db, { kind, from, to });
    put(kind.replaceAll("_", "-"), toCsv(rows), { what: label(kind), rows: rows.length - 1, total: sumOf(kind, rows), note: kind === "stock" ? "Jumlah barang, bukan rupiah" : "" });
  }
  const list = toCsv([["berkas", "isi", "baris", "jumlah_rupiah", "catatan"], ...parts.map((p) => [p.path, p.what, String(p.rows), p.total === null ? "" : String(p.total), p.note])]);
  files.unshift({ path: `daftar-isi-${month}.csv`, bytes: new TextEncoder().encode(`\uFEFF${list}`) });
  assertPilotCeilings(files);
  return { zip: zipStore(files, at), parts };
}
