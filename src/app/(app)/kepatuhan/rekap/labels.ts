// Words of Rekap untuk Dinas, shared by the page, the printed sheet and the CSV file, so the three always say the same.
import { CATEGORY_LABEL } from "../../../../modules/catalog/service/labels";
import type { Activity, Count, WasteRow } from "../../../../modules/safety/recap";
import { weighed } from "../../../../modules/safety/recap";
import { CLASS_LABEL } from "../../keluhan/insiden/labels";
import { READERS as LOGBOOK_READERS, WASTE } from "../../logbook/labels";
import { ICD10 } from "../../pemeriksaan/labels";
import { monthName } from "../periods";

export const READERS: ReadonlySet<string> = new Set(["facility_head", "records_officer", "manager", "owner", "admin_pusat", "auditor"]);
export const HIDDEN = "Disamarkan";
export const MASKED_NOTE = "Angka kecil disamarkan untuk peran ini, supaya tidak menunjuk ke satu pasien. Penanggung Jawab Klinik dan Perekam Medis melihat semuanya.";
export const count = (n: number | null) => (n === null ? HIDDEN : new Intl.NumberFormat("id-ID").format(n));
const ICD = new Map<string, string>(ICD10.map(([code, name]) => [code, name]));
const years = (k: string) => (k === "70-150" ? "70 tahun ke atas" : `${k.replace("-", " sampai ")} tahun`);
const named = (l: Count[], name: (k: string) => string) => l.map((x) => ({ name: name(x.key), n: x.n }));
export type Part = { id: string; title: string; note?: string; empty: string; rows: { name: string; n: number | null }[] };
/** The parts of one month in the order of the page. */
export function activityParts(a: Activity): Part[] {
  return [
    { id: "kunjungan", title: "Kunjungan", note: "Baru: pertama kali datang ke cabang ini. Kedatangan yang hanya mengambil produk tidak ikut.", empty: "", rows: [{ name: "Semua kunjungan", n: a.visits }, ...named(a.arrival, (k) => (k === "new" ? "Kunjungan baru" : "Kunjungan lama"))] },
    { id: "kelamin", title: "Jenis kelamin", note: "Dihitung per kunjungan.", empty: "", rows: named(a.sex, (k) => (k === "female" ? "Perempuan" : "Laki-laki")) },
    { id: "umur", title: "Umur saat datang", empty: "", rows: named(a.age, years) },
    { id: "tindakan", title: "Tindakan per kategori", note: "Tindakan yang selesai di bulan ini.", empty: "Belum ada tindakan yang selesai di bulan ini.", rows: named(a.treatments, (k) => (k === "none" ? "Tanpa kategori" : CATEGORY_LABEL[k] ?? k)) },
    { id: "diagnosis", title: "Sepuluh diagnosis terbanyak", note: "Kode ICD-10 dari pemeriksaan yang sudah ditandatangani. Kunjungan tanpa pemeriksaan bertanda tangan tidak ikut.", empty: "Belum ada pemeriksaan dengan kode diagnosis di bulan ini.", rows: named(a.diagnoses, (k) => (ICD.has(k) ? `${k} ${ICD.get(k)}` : k)) },
    { id: "rujukan", title: "Rujukan dan insiden", note: "Surat rujukan yang ditandatangani, dan insiden menurut hari kejadiannya.", empty: "", rows: [{ name: "Rujukan ke fasilitas lain", n: a.referrals }, ...named(a.incidents, (k) => CLASS_LABEL[k]?.long ?? k)] },
  ];
}
export const kg = (g: number) => `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 }).format(g / 1000)} kg`;
export const wasteName = (c: string) => WASTE[c] ?? c;
export const logbookHref = (role: string, branchId: string | null): string | null =>
  LOGBOOK_READERS.has(role) ? `/logbook?tab=b3_waste${branchId ? `&cabang=${branchId}` : ""}` : null;
const plain = (g: number) => String(g / 1000); // a spreadsheet reads a point; the head says kg
export const WASTE_HEAD = ["Bulan", "Jenis limbah", "Sisa awal (kg)", "Masuk (kg)", "Diserahkan (kg)", "Selisih timbang (kg)", "Sisa akhir (kg)"];
export const activityLines = (a: Activity) => [["Bagian", "Rincian", "Jumlah"], ...activityParts(a).flatMap((p) => p.rows.map((r) => [p.title, r.name, r.n === null ? HIDDEN : String(r.n)]))];
export const wasteLines = (rows: WasteRow[]) => [WASTE_HEAD, ...rows.map((r) => [monthName(r.month), wasteName(r.category), plain(r.opening), plain(r.in), plain(r.out), plain(weighed(r)), plain(r.closing)])];
