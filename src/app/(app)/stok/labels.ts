// Stok labels (UX-11; T-060). Copy in Bahasa Indonesia; clinic glossary (never store words).
import { ROLE_LABEL as ALL_ROLES } from "../../../components/shell/nav";
import type { StatusTone } from "../../../components/ui/status-badge";
import type { OnOrder } from "../../../modules/inventory/alerts/alerts";
import type { PatientUse } from "../../../modules/inventory/stock";
import { formatQtyId } from "../../../modules/import/sheet";

export const READERS = new Set(["owner", "admin_pusat", "finance", "purchasing", "auditor", "manager", "pharmacist"]);
// Everyone who reads Kartu Stok, without the auditor (reads without export, as in Keuangan).
export const CARD_EXPORTERS = new Set(["owner", "admin_pusat", "finance", "purchasing", "manager", "pharmacist"]);
// /stok lands on the role's first useful segment (plan P3-1).
export const HOME: Record<string, string> = {
  admin_pusat: "/stok/item", owner: "/stok/item", finance: "/stok/item", pharmacist: "/stok/item", purchasing: "/stok/item", auditor: "/stok/kartu",
  manager: "/stok/opname",
};
export const SEGMENTS = (active: string, q = "") => [
  { label: "Master Item", href: `/stok/item${q}`, active: active === "item" },
  { label: "Kartu Stok", href: `/stok/kartu${q}`, active: active === "kartu" },
  { label: "Batch & Kedaluwarsa", href: `/stok/batch${q}`, active: active === "batch" },
  { label: "Hitung Stok", href: `/stok/opname${q}`, active: active === "opname" },
];
export const KIND_LABEL: Record<string, string> = { material: "Bahan (BHP)", product: "Produk" };
export const STORAGE_LABEL: Record<string, string> = { ruang: "Suhu ruang", sejuk: "Sejuk (8–15 °C)", dingin: "Dingin (2–8 °C)" };
export const MOVE_LABEL: Record<string, string> = {
  receive: "Terima", adjust: "Penyesuaian", issue: "Keluar ke ruang", consume: "Dipakai", return: "Kembali", waste: "Terbuang",
  transfer_out: "Transfer keluar", transfer_in: "Transfer masuk", supplier_return: "Retur pemasok", dispense: "Diserahkan",
};
// Goods given to a room are two lines: out of the store and into the room's depot. The second one is not "Keluar".
export const moveName = (m: { kind: string; quantity: number }) => (m.kind === "issue" && Number(m.quantity) > 0 ? "Masuk ke ruang" : MOVE_LABEL[m.kind] ?? "Lainnya");
export const REASON_LABEL: Record<string, string> = { stok_awal: "Stok awal", penerimaan: "Penerimaan" };
export const UNFIT_LABEL: Record<string, string> = {
  expired: "Kedaluwarsa", recalled: "Ditarik", quarantined: "Karantina", temperature_excursion: "Suhu menyimpang", vial_lapsed: "Lewat batas pakai", vial_unwanted: "Sisa vial tidak dipakai",
};
export const BATCH_STATE: Record<string, { label: string; tone: StatusTone }> = {
  active: { label: "Aktif", tone: "success" }, quarantined: { label: "Karantina", tone: "warning" },
  temperature_excursion: { label: "Suhu menyimpang", tone: "warning" }, recalled: { label: "Ditarik", tone: "danger" },
};
// SET-43 decides in Persetujuan: a stock count by one of these; the pharmacist only asks.
export const COUNT_APPROVERS = new Set(["owner", "manager"]);
export const COUNT_STATE: Record<string, { label: string; tone: StatusTone }> = {
  draft: { label: "Sedang dihitung", tone: "draft" }, pending_approval: { label: "Menunggu persetujuan", tone: "warning" },
  applied: { label: "Diterapkan", tone: "success" }, rejected: { label: "Ditolak", tone: "danger" }, cancelled: { label: "Dibatalkan", tone: "locked" },
};
export const ROLE_LABEL: Record<string, string> = ALL_ROLES; // a nurse, a doctor or a cashier moves stock too
export const CLASS_LABEL: Record<string, string> = { bulk: "Dibagi per kemasan", standard: "Per tindakan", precise: "Diukur" };
const num = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 });
/** A taken-off quantity has the minus of the amounts beside it (WORDS.md section 5), not a hyphen. */
export const qty = (n: number | null | undefined, unit?: string) => (n === null || n === undefined ? "belum ada" : `${num.format(n).replace("-", "\u2212")}${unit ? ` ${unit}` : ""}`);
export const date = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
/** The clinic's day of a moment (date() above takes a calendar date). */
export const dayOf = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));
export const when = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))}\u00a0WIB`;
/** Who may write a purchase order (po_save). */
export const ORDERERS = new Set(["purchasing", "admin_pusat", "owner", "manager"]);
/** What is on order already, so nobody orders it twice: "Sudah dipesan 40 pcs (PO-1)". A draft was not ordered yet. */
export const orderedText = (rows: OnOrder[], unit: string) => rows.map((r) => `${r.state === "draft" ? "Ada draf PO" : "Sudah dipesan"} ${qty(r.open, unit)} (${r.number})`).join(", ");
// The other side of a transfer on Kartu Stok (N08): "ke Depot Laser", "dari Cabang Barat".
export const otherSide = (m: { kind: string; other: string | null; returned: boolean }) =>
  m.returned ? "kembali, transfer dibatalkan" : m.other ? `${m.kind === "transfer_out" ? "ke" : "dari"} ${m.other}` : null;
// Why a count waits for a decision (0217, STOCK-12, STOCK-13).
export const WAIT_LABEL: Record<string, string> = {
  found: "ada barang temuan yang tidak tercatat di sistem", line: "ada batch yang selisihnya melebihi batas", month: "jumlah selisih sebuah item dalam sebulan melebihi batas",
  toxin: "ada toksin yang kurang", high_value: "ada barang bernilai tinggi yang kurang", room: "hitungan ruang oleh perawat berbeda dengan sistem",
};
export const DUE_LABEL = {
  why: { toxin: "Toksin", open_vial: "Vial terbuka", high_value: "Nilai tinggi", other: "Lainnya" }, every: { harian: "Setiap hari", mingguan: "Setiap minggu", bulanan: "Setiap bulan" },
} as const;
// Who may share an opened pack (0217, STOCK-07).
export const PATIENT_USE_LABEL: Record<PatientUse, string> = {
  one: "Satu pasien per kemasan", many: "Boleh beberapa pasien", tool: "Alat, tidak pernah dipakai bersama",
};
// A move or a transfer of several rows that the stock refuses names the rows (depots.ts refusedLines).
export const STOCK_REFUSED = new Set(["ERR_STOCK_INSUFFICIENT", "ERR_STOCK_UNFIT"]);
export function refusedText(rows: { name: string; batchNo: string; unit: string; available: number; unfit: boolean }[]): string | null {
  if (rows.length === 0) return null;
  return `${rows.map((r) => `${r.name}, batch ${r.batchNo}: ${r.unfit ? "tidak layak dipakai (kedaluwarsa, ditarik, dikarantina, suhunya menyimpang, atau lewat batas pakai)" : `tersisa ${formatQtyId(r.available)} ${r.unit} di depot asal`}`).join("; ")}. Belum ada yang dipindahkan.`;
}

/** The colour of a date that comes near: red is for goods that may no longer be used, the last three months are amber, further away is no warning. */
export const nearTone = (days: number): StatusTone => (days <= 0 ? "danger" : days <= 90 ? "warning" : "neutral");
