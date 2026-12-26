// The codes of a support session's rows in words (VW-5). A code without a word here is shown as it stands.
import { CATEGORY, NUMBER_STATE, TEMPLATE_STATUS, WABA_STATE } from "../../../(app)/pesan/labels";
import type { Cell } from "../../../../modules/vendor/support/view";

const DAY = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const first = (x: Record<string, [string, unknown]>) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v[0]]));
const WORDS: Record<string, Record<string, string>> = {
  jenis: { service: "Layanan", product: "Produk", package: "Paket", ...CATEGORY },
  // `active` and `revoked` mean the same for an account, a number and a price
  status: { ...first(NUMBER_STATE), ...first(TEMPLATE_STATUS), ...WABA_STATE, scheduled: "Terjadwal", cancelled: "Dibatalkan", superseded: "Sudah diganti", rejected: "Ditolak" },
  verifikasi: { unverified: "Belum diverifikasi", pending: "Sedang diverifikasi", verified: "Terverifikasi" },
  mutu: { green: "Baik", yellow: "Sedang", red: "Rendah", unknown: "Belum dinilai" },
  tinjauan: { none: "Belum diajukan", pending_review: "Ditinjau Meta", approved: "Disetujui", declined: "Ditolak" },
  pembatasan: { start: "Tidak bisa memulai percakapan", all: "Tidak bisa mengirim" },
  hasil: { received: "Diterima", applied: "Dicatat", duplicate: "Kiriman ulang", flagged: "Perlu dicek", rejected_signature: "Ditolak: tanda tangan salah", rejected_window: "Ditolak: terlalu lama",
    rejected_amount: "Ditolak: jumlah berbeda", dropped_tenant_mismatch: "Dibuang: klinik lain", dropped_unknown_charge: "Dibuang: tagihan tidak dikenal" },
};
const rupiah = new Intl.NumberFormat("id-ID");
export function cellText(column: string, v: Cell | undefined): string {
  if (v === null || v === undefined || v === "") return "Tidak diisi";
  if (typeof v === "boolean") return v ? "Ya" : "Tidak";
  if (column === "hari") return DAY[Number(v)] ?? String(v);
  if (column === "harga") return `Rp${rupiah.format(Number(v))}`;
  return WORDS[column]?.[String(v)] ?? String(v);
}
