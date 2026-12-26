// The rows behind a report that the figures cannot say (P29): Laporan Perawatan per treatment, performer, room or device, with its products and what a device has paid back (owner question 21, PF-5), Laporan Staf how the
// treatments of each performer ended (rulebook 61), Laporan Operasional the appointments the clinic cancelled with who declared it (rulebook
// 20), Laporan Stok shortages and surpluses apart (rulebook 84, in load.ts). Read by definers of migration 0236 with the page's own period and
// branch; a role a reader refuses gets the report without that table, never an empty or zero one.
import type pg from "pg";
import { count, money, ratio, roundHalfAway } from "../../../../modules/reporting/reports/metrics";
import type { ReportId } from "../../../../modules/reporting/reports/dictionary";
import { CANCEL_CAUSE_LABEL, clinicCancellations, type ClinicCancelRow, LEFT_LABEL, type LeftRow, leftUnserved, devicePayback, type PaybackRow, type ProductRow, productResults, type ResultRow, type ResultsBy, type StopRow, treatmentResults, treatmentStops } from "../../../../modules/reporting/review/review";
import { part } from "../../ringkasan/part";
import type { Cell, ReportTableData } from "./report-view";

const add = <R>(rows: R[], f: (r: R) => number) => rows.reduce((s, r) => s + f(r), 0);
const INCOMPLETE = "Belum lengkap";

/** The cuts of Laporan Perawatan, by their word in the address (?menurut=); the first is the page without it. */
export const CUTS: { by: ResultsBy; q: string; label: string; none: string }[] = [
  { by: "service", q: "", label: "Tindakan", none: "Biaya tanpa tindakan" }, { by: "performer", q: "pelaksana", label: "Pelaksana", none: "Belum dicatat" },
  { by: "room", q: "ruang", label: "Ruang", none: "Belum dicatat" }, { by: "device", q: "alat", label: "Alat", none: "Tanpa alat atau belum dicatat" }];
export const cutOf = (q: string | undefined) => CUTS.find((c) => c.q === q) ?? CUTS[0];
// Less than an hour in all says nothing about an hour (one minute recorded would show millions).
const perHour = (rest: number, minutes: number): Cell => (minutes >= 60 ? money(roundHalfAway((rest * 60) / minutes)) : "-");

export function treatmentTable(rows: ResultRow[], cut = CUTS[0]): ReportTableData[] {
  if (rows.length === 0) return [];
  // a material movement without a known cost makes the cost and what remains unknown, for its row and for the sum; it is never read as Rp0
  const cells = (r: Omit<ResultRow, "key" | "name" | "branch">): Record<string, Cell> => {
    const known = r.uncosted === 0, rest = r.value + r.material + r.commission;
    return { jumlah: count(r.done), nilai: money(r.value), bahan: known ? money(-r.material) : INCOMPLETE, komisi: money(-r.commission), sisa: known ? money(rest) : INCOMPLETE,
      persen: !known ? INCOMPLETE : r.value > 0 ? ratio(rest, r.value) : "-", jam: !known ? INCOMPLETE : perHour(rest, r.minutes), satuan: !known ? INCOMPLETE : r.done > 0 ? money(roundHalfAway(-r.material / r.done)) : "-" };
  };
  const all = { done: add(rows, (r) => r.done), minutes: add(rows, (r) => r.minutes), value: add(rows, (r) => r.value), material: add(rows, (r) => r.material), commission: add(rows, (r) => r.commission),
    uncosted: add(rows, (r) => r.uncosted), estimated: add(rows, (r) => r.estimated) };
  const id = cut.by === "performer" ? "name" : "tindakan";
  return [{
    caption: `Per ${cut.label.toLowerCase()}`, columns: [{ id, label: cut.label }, { id: "jumlah", label: "Dilakukan", numeric: true }, { id: "nilai", label: "Nilai", numeric: true },
      { id: "bahan", label: "Biaya bahan", numeric: true }, { id: "komisi", label: "Komisi", numeric: true }, { id: "sisa", label: "Sisa", numeric: true }, { id: "persen", label: "Sisa %", numeric: true },
      { id: "jam", label: "Sisa per jam", numeric: true, at: "t5" }, { id: "satuan", label: "Bahan per tindakan", numeric: true, at: "t5" }],
    rows: rows.map((r) => ({ [id]: `${r.key === null ? cut.none : r.name ?? cut.label}${r.branch ? `, ${r.branch}` : ""}${r.estimated > 0 ? " (bahan sebagian estimasi)" : ""}`, ...cells(r) })),
    total: cells(all),
    note: `Hanya tindakan yang sudah selesai, termasuk konsultasi yang dicatat sebagai tindakan. Komisi memuat bagian pelaksana dan asisten. Jam dihitung dari Mulai sampai Selesai, paling lama 4 jam per tindakan.${cut.by === "device" ? " Tindakan dengan dua alat punya baris sendiri, jadi tidak dihitung dua kali." : ""} Biaya konsultasi yang ditagih terpisah tidak ada di sini, jadi jumlahnya bisa berbeda dari angka Kontribusi di atas.`,
  }];
}

const qty = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
export function productTable(rows: ProductRow[]): ReportTableData[] {
  if (rows.length === 0) return [];
  const cells = (r: Pick<ProductRow, "value" | "discount" | "cost" | "uncosted">): Record<string, Cell> => {
    const known = r.uncosted === 0, rest = r.value - r.cost;
    return { nilai: money(r.value), diskon: money(r.discount), modal: known ? money(r.cost) : INCOMPLETE, sisa: known ? money(rest) : INCOMPLETE, persen: !known ? INCOMPLETE : r.value > 0 ? ratio(rest, r.value) : "-" };
  };
  return [{
    caption: "Produk", columns: [{ id: "produk", label: "Produk" }, { id: "terjual", label: "Diserahkan", numeric: true }, { id: "nilai", label: "Nilai", numeric: true }, { id: "diskon", label: "Diskon", numeric: true },
      { id: "modal", label: "Harga beli", numeric: true }, { id: "sisa", label: "Sisa", numeric: true }, { id: "persen", label: "Sisa %", numeric: true }],
    rows: rows.map((r) => ({ produk: r.name ?? "Produk", terjual: `${qty.format(Number(r.sold))} ${r.unit}`, ...cells(r) })),
    total: cells({ value: add(rows, (r) => r.value), discount: add(rows, (r) => r.discount), cost: add(rows, (r) => r.cost), uncosted: add(rows, (r) => r.uncosted) }),
    note: "Produk yang sudah diserahkan ke pasien. Nilai tanpa PPN dan setelah diskon. Komisi penjualan dan barang yang dikembalikan sesudahnya belum dikurangi.",
  }];
}

export const paybackTable = (rows: PaybackRow[]): ReportTableData[] => rows.length === 0 ? [] : [{
  caption: "Balik modal alat", columns: [{ id: "alat", label: "Alat" }, { id: "harga", label: "Harga beli", numeric: true }, { id: "jumlah", label: "Tindakan", numeric: true }, { id: "sisa", label: "Sisa tindakannya", numeric: true }, { id: "kembali", label: "Sudah kembali", numeric: true }],
  rows: rows.map((r) => ({ alat: `${r.label}, ${r.branch}`, harga: money(r.price), jumlah: count(r.done), sisa: r.uncosted === 0 ? money(r.rest) : INCOMPLETE, kembali: r.uncosted > 0 ? INCOMPLETE : r.done === 0 ? "Belum ada tindakan" : ratio(r.rest, r.price) })),
  note: "Sejak alat pertama dicatat dipakai, bukan hanya periode di atas. Sisa adalah nilai tindakan dikurangi bahan dan komisi, sebelum gaji, sewa, dan servis alat. Tindakan dengan dua alat dibagi rata.",
}];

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

export const leftTable = (rows: LeftRow[], branch: (id: string) => string): ReportTableData[] => rows.length === 0 ? [] : [{
  caption: "Pulang sebelum dilayani", columns: [{ id: "cabang", label: "Cabang" }, { id: "sebab", label: "Alasan" }, { id: "jumlah", label: "Pasien", numeric: true }],
  rows: rows.map((r) => ({ cabang: branch(r.branch_id), sebab: LEFT_LABEL[r.reason], jumlah: count(r.n) })),
  total: { jumlah: count(add(rows, (r) => r.n)) },
  note: "Pasien yang sudah dicatat datang, lalu pulang sebelum ada yang melayani. Dicatat front office saat kunjungannya ditutup.",
}];

export async function details(db: pg.ClientBase, report: ReportId, w: { from: string; to: string; branchId: string | null }, branch: (id: string) => string, menurut?: string): Promise<ReportTableData[]> {
  if (report === "perawatan") {
    const cut = cutOf(menurut);
    return [...treatmentTable((await part(db, () => treatmentResults(db, w, cut.by))) ?? [], cut), ...(cut.by === "device" ? paybackTable((await part(db, () => devicePayback(db, w.branchId))) ?? []) : []),
      ...(cut.by === "service" ? productTable((await part(db, () => productResults(db, w))) ?? []) : [])];
  }
  if (report === "staf") return stopTable((await part(db, () => treatmentStops(db, w))) ?? []);
  if (report === "operasional") return [...cancelTable((await part(db, () => clinicCancellations(db, w))) ?? [], branch), ...leftTable((await part(db, () => leftUnserved(db, w))) ?? [], branch)];
  return [];
}
