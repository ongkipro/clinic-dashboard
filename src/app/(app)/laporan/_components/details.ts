// The rows behind a report that the figures cannot say (P29): Laporan Perawatan per treatment (owner question 21), Laporan Staf how the
// treatments of each performer ended (rulebook 61), Laporan Operasional the appointments the clinic cancelled with who declared it (rulebook
// 20), Laporan Stok shortages and surpluses apart (rulebook 84, in load.ts). Read by definers of migration 0236 with the page's own period and
// branch; a role a reader refuses gets the report without that table, never an empty or zero one.
import type pg from "pg";
import { count, money } from "../../../../modules/reporting/reports/metrics";
import type { ReportId } from "../../../../modules/reporting/reports/dictionary";
import { CANCEL_CAUSE_LABEL, clinicCancellations, type ClinicCancelRow, type StopRow, type TreatmentRow, treatmentReport, treatmentStops } from "../../../../modules/reporting/review/review";
import { part } from "../../ringkasan/part";
import type { ReportTableData } from "./report-view";

const add = <R>(rows: R[], f: (r: R) => number) => rows.reduce((s, r) => s + f(r), 0);
const INCOMPLETE = "Belum lengkap";

export function treatmentTable(rows: TreatmentRow[]): ReportTableData[] {
  if (rows.length === 0) return [];
  // a material movement without a known cost makes the cost and what remains unknown, for its row and for the sum; it is never read as Rp0
  const known = (r: Pick<TreatmentRow, "uncosted">) => r.uncosted === 0;
  const cells = (r: Omit<TreatmentRow, "item_id" | "name">) => ({
    jumlah: count(r.done), nilai: money(r.value), bahan: known(r) ? money(-r.material) : INCOMPLETE, komisi: money(-r.commission),
    sisa: known(r) ? money(r.value + r.material + r.commission) : INCOMPLETE,
  });
  const all = { done: add(rows, (r) => r.done), value: add(rows, (r) => r.value), material: add(rows, (r) => r.material), commission: add(rows, (r) => r.commission),
    uncosted: add(rows, (r) => r.uncosted), estimated: add(rows, (r) => r.estimated) };
  return [{
    caption: "Per tindakan", columns: [{ id: "tindakan", label: "Tindakan" }, { id: "jumlah", label: "Dilakukan", numeric: true }, { id: "nilai", label: "Nilai", numeric: true },
      { id: "bahan", label: "Biaya bahan", numeric: true }, { id: "komisi", label: "Komisi pelaksana dan asisten", numeric: true }, { id: "sisa", label: "Sisa", numeric: true }],
    rows: rows.map((r) => ({ tindakan: `${r.item_id === null ? "Biaya tanpa tindakan" : r.name ?? "Tindakan"}${r.estimated > 0 ? " (bahan sebagian estimasi)" : ""}`, ...cells(r) })),
    total: cells(all),
    note: "Hanya tindakan yang sudah selesai, termasuk konsultasi yang dicatat sebagai tindakan. Penjualan produk dan biaya konsultasi yang ditagih terpisah tidak ada di sini, jadi jumlahnya bisa berbeda dari angka Kontribusi di atas.",
  }];
}

export const stopTable = (rows: StopRow[]): ReportTableData[] => rows.length === 0 ? [] : [{
  caption: "Tindakan per pelaksana", columns: [{ id: "staf", label: "Staf" }, { id: "selesai", label: "Tindakan", numeric: true },
    { id: "pasien", label: "Dihentikan pasien", numeric: true }, { id: "lain", label: "Dihentikan karena alasan medis atau klinik", numeric: true }],
  rows: rows.map((r) => ({ staf: r.name, selesai: count(r.finished), pasien: count(r.patient_stop), lain: count(r.other_stop) })),
  total: { selesai: count(add(rows, (r) => r.finished)), pasien: count(add(rows, (r) => r.patient_stop)), lain: count(add(rows, (r) => r.other_stop)) },
}];

export const cancelTable = (rows: ClinicCancelRow[], branch: (id: string) => string): ReportTableData[] => rows.length === 0 ? [] : [{
  caption: "Janji yang dibatalkan klinik", columns: [{ id: "cabang", label: "Cabang" }, { id: "sebab", label: "Sebab" }, { id: "staf", label: "Dinyatakan oleh" }, { id: "jumlah", label: "Janji", numeric: true }],
  rows: rows.map((r) => ({ cabang: branch(r.branch_id), sebab: CANCEL_CAUSE_LABEL[r.cause], staf: r.name ?? "Staf", jumlah: count(r.n) })),
  total: { jumlah: count(add(rows, (r) => r.n)) },
}];

export async function details(db: pg.ClientBase, report: ReportId, w: { from: string; to: string; branchId: string | null }, branch: (id: string) => string): Promise<ReportTableData[]> {
  if (report === "perawatan") return treatmentTable((await part(db, () => treatmentReport(db, w))) ?? []);
  if (report === "staf") return stopTable((await part(db, () => treatmentStops(db, w))) ?? []);
  if (report === "operasional") return cancelTable((await part(db, () => clinicCancellations(db, w))) ?? [], branch);
  return [];
}
