// Tutup Kasir copy (UX-15; T-085): states, payment methods and the variance in Bahasa Indonesia; money in integer rupiah.
import type { StatusTone } from "../../../../components/ui/status-badge";

// One rupiah formatter and one date format for the money pages (kasir/labels.ts).
export { rp, when } from "../labels";
import { rp } from "../labels";
export const signed = (n: number) => (n === 0 ? "Tidak ada selisih" : `Selisih ${n < 0 ? "−" : "+"}${rp(Math.abs(n))}`);
// "Rina Oktaviani (FO/Kasir Kemang)": the name, and the role and branch that go to the muted line under it.
export const nameParts = (name: string): [name: string, role: string | undefined] => {
  const m = /^(.+?)\s*\(([^)]*)\)\s*$/.exec(name);
  return m ? [m[1], m[2]] : [name, undefined];
};
export const SHIFT_STATE: Record<string, { label: string; tone: StatusTone }> = {
  open: { label: "Terbuka", tone: "warning" }, pending_approval: { label: "Menunggu persetujuan", tone: "warning" },
  recount: { label: "Hitung ulang", tone: "danger" }, closed: { label: "Selesai", tone: "success" },
};
export const TENDER: Record<string, string> = { cash: "Tunai", qris: "QRIS Online", qris_manual: "QRIS", edc: "EDC", transfer: "Transfer", va: "VA", payment_link: "Link", balance: "Saldo", paylater: "Paylater", voucher: "Voucher Platform" };
// Non-cash methods are expected, not counted (owner decision 2).
export const TENDER_NOTE: Record<string, string> = {
  cash: "Hitung uang di laci",
  edc: "Cocokkan dengan slip EDC", transfer: "Cocokkan dengan mutasi bank", qris: "Dicocokkan Keuangan", qris_manual: "Cocokkan dengan mutasi aplikasi QRIS", va: "Dicocokkan Keuangan", payment_link: "Dicocokkan Keuangan",
  balance: "Bukan uang laci", paylater: "Cocokkan dengan aplikasi penyedia", voucher: "Cocokkan dengan aplikasi platform",
};
export const ROLE: Record<string, string> = { owner: "Owner", manager: "Manajer", fo_cashier: "Kasir", finance: "Keuangan" };
export const SEGMENTS = [["", "Semua"], ["open", "Terbuka"], ["pending_approval", "Menunggu Persetujuan"], ["recount", "Hitung Ulang"], ["closed", "Selesai"]] as const;
